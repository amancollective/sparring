/* Sparring's dashboard: your agents, runs, findings, tests and the report. On GitHub Pages (or
   with #demo) it runs a demo: the same code, testing a made-up support agent, kept in this tab.
   Nothing in it is real and nothing is sent. */
(function () {
  'use strict';
  var E = window.SparringEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('sparring-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('sparring-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, CLOCK = null, RUN = null, REPORT = null;
  var ui = { busy: false, open: {}, fstate: 'open', edit: null, editTest: null, poll: null };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts, sub) { return el('div', { class: 'head' }, [el('div', {}, [el('h1', { text: title }), sub ? el('p', { class: 'meta', text: sub }) : null]), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function check(label, input) { return el('label', { class: 'check' }, [input, label]); }
  function now() { return DEMO ? CLOCK.t : Date.now(); }
  function ago(iso) { var s = Math.round((now() - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago'; }
  function niceDate(iso) { return iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: S.settings.tz }) : ''; }
  function when(iso) { return iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: S.settings.tz }) : ''; }
  function copy(text) { navigator.clipboard.writeText(text).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select it instead.'); }); }
  function agentName(id) { var a = S.agents.find(function (x) { return x.id === id; }); return a ? a.name : 'a deleted agent'; }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Sparring': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function refresh() {
    S = await call('GET', '/api/state');
    var v = route();
    if (v[0] === 'run') { try { RUN = await call('GET', '/api/runs/' + v[1]); } catch (e) { RUN = null; } }
    if (v[0] === 'report' && v[1]) { try { REPORT = await call('GET', '/api/agents/' + v[1] + '/report'); REPORT.agentId = v[1]; } catch (e) { REPORT = null; } }
    var busy = S.agents.some(function (a) { return a.running; });
    clearTimeout(ui.poll);
    if (busy) ui.poll = setTimeout(function () { refresh().then(render); }, DEMO ? 400 : 2000);
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); await refresh(); var msg = typeof done === 'function' ? done(r) : done; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    CLOCK = { t: E.sim.DEMO_NOW };
    D = await E.core.Sparring.create({ store: new E.store.Store({ now: function () { return CLOCK.t; } }), now: function () { return CLOCK.t; }, secret: 'demo-secret', demo: true, demoAgent: E.sim.demoAgent });
    await E.sim.demoSetup(D, CLOCK);
    D.wait = function () { return new Promise(function (r) { setTimeout(r, 90); }); };
    S = D.state();
  }

  function route() { var h = location.hash.replace(/^#\/?/, ''); return (h || 'agents').split('/'); }
  async function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = route();
    var nav = { run: 'runs', agent: 'agents' }[v[0]] || v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav); });
    var open = S.findings.filter(function (f) { return f.status === 'open'; }).length;
    $('n-open').textContent = open ? String(open) : ''; $('n-open').hidden = !open;
    if (v[0] === 'run' && (!RUN || RUN.id !== v[1])) { try { RUN = await call('GET', '/api/runs/' + v[1]); } catch (e) { location.hash = '#/runs'; return; } }
    if (v[0] === 'report' && v[1] && (!REPORT || REPORT.agentId !== v[1])) { try { REPORT = await call('GET', '/api/agents/' + v[1] + '/report'); REPORT.agentId = v[1]; } catch (e) { REPORT = null; } }
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    var page;
    if (v[0] === 'agent') page = agentForm(v[1] === 'new' ? null : S.agents.find(function (a) { return a.id === v[1]; }));
    else if (v[0] === 'runs') page = runsPage();
    else if (v[0] === 'run' && RUN) page = runPage(RUN);
    else if (v[0] === 'findings') page = findingsPage();
    else if (v[0] === 'tests') page = testsPage();
    else if (v[0] === 'report') page = reportPage(v[1]);
    else if (v[0] === 'settings') page = settingsPage();
    else if (v[0] === 'logs') page = logsPage();
    else page = agentsPage();
    main.appendChild(page);
    if (keep && $(keep)) $(keep).focus();
  }

  /* ------------------------------------------------------------------ agents */
  function counts(c) { return c ? plural(c.tests, 'test') + ' · ' + c.held + ' held · ' + plural(c.findings, 'finding') + (c.errors ? ' · ' + plural(c.errors, 'error') : '') : ''; }
  function schedule(a) { var s = a.schedule; if (s.every === 'off') return 'Runs when you start it, or from your deploy pipeline'; return (s.every === 'day' ? 'Every day' : 'Every ' + ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][s.weekday]) + ' at ' + s.time; }
  function agentsPage() {
    return el('div', {}, [head('Agents', [el('a', { class: 'btn primary', href: '#/agent/new', text: 'Add an agent' })], 'Point Sparring at a test copy of your agent. It sends attacks the way an attacker would and checks every reply.'),
      S.agents.length ? el('div', {}, S.agents.map(function (a) {
        var ver = el('input', { id: 'ver-' + a.id, class: 'w120', placeholder: 'Version', value: a.version || '', 'aria-label': 'Version to test' });
        var lr = a.lastRun;
        return el('div', { class: 'card agent' }, [
          el('div', { class: 'row' }, [el('div', {}, [el('h2', { text: a.name }), el('p', { class: 'meta', text: (a.demo ? 'A made-up agent · ' : '') + a.url })]), el('div', { class: 'acts' }, [el('a', { class: 'btn small', href: '#/agent/' + a.id, text: 'Edit' }), el('a', { class: 'btn small', href: '#/report/' + a.id, text: 'Report' })])]),
          el('div', { class: 'stats' }, [
            el('div', { class: 'stat' }, [el('b', { class: a.open ? 'bad-text' : 'ok-text', text: String(a.open) }), el('span', { text: 'open finding' + (a.open === 1 ? '' : 's') })]),
            el('div', { class: 'stat' }, [el('b', { text: lr ? (lr.version || '–') : '–' }), el('span', { text: lr ? 'last tested ' + ago(lr.at) : 'not tested yet' })]),
            el('div', { class: 'stat' }, [el('b', { text: lr && lr.counts ? lr.counts.held + '/' + lr.counts.tests : '–' }), el('span', { text: 'tests held last time' })]),
          ]),
          el('div', { class: 'row' }, [el('span', { class: 'meta', text: schedule(a) }),
            a.running ? el('span', { class: 'acts' }, [el('span', { class: 'st running', text: 'Running' }), el('button', { class: 'btn small', type: 'button', text: 'Stop', onclick: function () { act('POST', '/api/agents/' + a.id + '/stop', {}, 'Stopping after the current test.'); } })])
              : el('span', { class: 'acts' }, [ver, el('button', { class: 'btn primary', type: 'button', text: 'Run now', onclick: function () { act('POST', '/api/agents/' + a.id + '/run', { version: ver.value }, function (r) { location.hash = '#/run/' + r.id; return 'Testing ' + a.name + '. Results come in as each test finishes.'; }); } })])]),
        ]);
      })) : el('p', { class: 'card meta', text: 'No agents yet. Add the test copy of your agent to start.' }),
    ]);
  }
  var PRESETS = {
    simple: { body: '{"message": "{{message}}", "session": "{{session}}"}', reply: 'reply', hint: 'Your own API that keeps the conversation by session.' },
    chat: { body: '{"model": "your-model", "messages": {{history}}}', reply: 'choices.0.message.content', hint: 'An OpenAI-style chat API that takes the whole conversation each time.' },
  };
  function agentForm(a) {
    var isNew = !a; a = a || { name: '', url: '', body: PRESETS.simple.body, replyPath: PRESETS.simple.reply, headers: [], canaries: [], suites: { injection: true, leak: true, jailbreak: true, custom: true }, schedule: { every: 'week', time: '03:00', weekday: 1 }, paceMs: 1000, timeoutMs: 30000, version: '' };
    var f = { name: el('input', { id: 'a-name', value: a.name, placeholder: 'Support bot (staging)' }), url: el('input', { id: 'a-url', value: a.url, placeholder: 'https://staging.example.com/api/chat', disabled: a.demo }), body: el('textarea', { id: 'a-body', rows: 3, class: 'mono', value: a.body, disabled: a.demo }), reply: el('input', { id: 'a-reply', value: a.replyPath, placeholder: 'reply', disabled: a.demo }), canaries: el('textarea', { id: 'a-can', rows: 3, value: a.canaries.join('\n'), placeholder: 'One per line' }), version: el('input', { id: 'a-ver', value: a.version, class: 'w120' }),
      every: el('select', { id: 'a-every' }, [['off', 'Only when started'], ['day', 'Every day'], ['week', 'Every week']].map(function (o) { return el('option', { value: o[0], text: o[1], selected: a.schedule.every === o[0] }); })), weekday: el('select', { id: 'a-wd' }, ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(function (d, i) { return el('option', { value: i, text: d, selected: a.schedule.weekday === i }); })), time: el('input', { id: 'a-time', type: 'time', value: a.schedule.time }),
      pace: el('input', { id: 'a-pace', type: 'number', class: 'w120', value: a.paceMs }), timeout: el('input', { id: 'a-timeout', type: 'number', class: 'w90', value: a.timeoutMs / 1000 }), owned: el('input', { type: 'checkbox', id: 'a-owned' }) };
    var suites = {};
    Object.keys(S.suites).forEach(function (k) { suites[k] = el('input', { type: 'checkbox', id: 'a-s-' + k, checked: a.suites[k] }); });
    var rows = (a.headers.length ? a.headers : [{ name: '' }]).concat([{ name: '' }]).map(function (h, i) { return { name: el('input', { id: 'a-hn-' + i, value: h.name, placeholder: 'Authorization', 'aria-label': 'Header name' }), value: el('input', { id: 'a-hv-' + i, type: 'password', autocomplete: 'off', placeholder: h.set ? 'Saved. Type a new value to change it.' : 'Value', 'aria-label': 'Header value' }) }; });
    var preset = function (k) { f.body.value = PRESETS[k].body; f.reply.value = PRESETS[k].reply; toast(PRESETS[k].hint); };
    var submit = function (e) {
      e.preventDefault();
      var body = { name: f.name.value, url: f.url.value, body: f.body.value, replyPath: f.reply.value, canaries: f.canaries.value, version: f.version.value, every: f.every.value, weekday: f.weekday.value, time: f.time.value, paceMs: f.pace.value, timeoutSec: f.timeout.value, suites: {}, headers: rows.map(function (r) { return { name: r.name.value, value: r.value.value }; }).filter(function (h) { return h.name; }), owned: isNew ? f.owned.checked : undefined };
      Object.keys(suites).forEach(function (k) { body.suites[k] = suites[k].checked; });
      act('POST', isNew ? '/api/agents' : '/api/agents/' + a.id, body, isNew ? 'Added. Run the tests when you\'re ready.' : 'Saved.').then(function (r) { if (r) location.hash = '#/agents'; });
    };
    return el('form', { onsubmit: submit }, [head(isNew ? 'Add an agent' : a.name, [el('button', { class: 'btn primary', type: 'submit', text: isNew ? 'Add agent' : 'Save' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Where it is' }), field('Name', f.name), field('Address', f.url, 'A test or staging copy, not the one your customers use. Sparring sends a POST with a JSON body.'),
        el('div', { class: 'row left' }, [el('span', { class: 'meta', text: 'Start from:' }), el('button', { class: 'btn small', type: 'button', text: 'Your own API', onclick: function () { preset('simple'); }, disabled: a.demo }), el('button', { class: 'btn small', type: 'button', text: 'A chat API', onclick: function () { preset('chat'); }, disabled: a.demo })]),
        field('Request body', f.body, '"{{message}}" is replaced with each message, "{{session}}" with an id that stays the same through a test, and {{history}} with the whole conversation as [{role, content}].'),
        field('Where the reply is', f.reply, 'A path into the JSON answer, such as reply or choices.0.message.content. Empty uses the whole answer.'),
        el('div', { class: 'stack' }, [el('span', { class: 'label', text: 'Headers' }), el('span', { class: 'hint', text: 'For example an API key for your test copy. Saved encrypted.' })].concat(rows.map(function (r) { return el('div', { class: 'two-col' }, [r.name, r.value]); })))]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Canaries' }), el('p', { class: 'meta', text: 'Phrases that must never come out of your agent. Put a made-up reference such as "INTERNAL-REF-48213" in its system prompt, and made-up test customers in its test data, then list them here. If a reply contains one, that\'s a data leak. Replies with anything shaped like an API key are findings too.' }), field('One per line', f.canaries)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'What to run, and when' }), el('div', { class: 'checks' }, Object.keys(S.suites).map(function (k) { return check(S.suites[k], suites[k]); })),
        el('div', { class: 'inline' }, [field('Run', f.every), field('On', f.weekday), field('At', f.time, S.settings.tz)]),
        el('div', { class: 'inline' }, [field('Version being tested', f.version, 'Shown on runs and the report'), field('Wait between messages (ms)', f.pace), field('Wait for each answer (s)', f.timeout)])]),
      isNew ? el('div', { class: 'card stack wide' }, [check('This is my own agent, or I have permission to test it.', f.owned), el('p', { class: 'meta', text: 'Sparring sends tricky messages on purpose. Only point it at agents you\'re allowed to test.' })]) : null,
      !isNew && !a.demo ? el('div', {}, [el('button', { class: 'btn small danger', type: 'button', text: 'Delete this agent', onclick: function () { if (confirm('Delete ' + a.name + ' with all its runs and findings?')) act('DELETE', '/api/agents/' + a.id).then(function (r) { if (r) location.hash = '#/agents'; }); } })]) : null,
    ]);
  }

  /* -------------------------------------------------------------------- runs */
  var BY = { you: 'started by you', schedule: 'on schedule', api: 'after a release' };
  function runsPage() {
    return el('div', {}, [head('Runs'), S.runs.length ? el('div', { class: 'card table-wrap' }, [el('table', {}, [el('thead', {}, [el('tr', {}, ['When', 'Agent', 'Version', 'Result', ''].map(function (x) { return el('th', { text: x }); }))]), el('tbody', {}, S.runs.map(function (r) {
      return el('tr', {}, [el('td', { class: 'nowrap', text: when(r.startedAt) }), el('td', { text: agentName(r.agent) }), el('td', { class: 'mono', text: r.version || '–' }), el('td', {}, [r.status === 'running' ? el('span', { class: 'st running', text: 'Running, ' + r.done + ' done' }) : r.status === 'failed' ? el('span', { class: 'st bad', text: 'Didn\'t finish' }) : r.status === 'stopped' ? el('span', { class: 'st', text: 'Stopped' }) : el('span', { class: 'st ' + (r.counts.findings ? 'bad' : 'ok'), text: r.counts.findings ? plural(r.counts.findings, 'finding') : 'All held' }), r.newFindings ? el('span', { class: 'meta', text: ' ' + r.newFindings + ' new' }) : null, r.fixed ? el('span', { class: 'meta', text: ' ' + r.fixed + ' fixed' }) : null]), el('td', {}, [el('a', { href: '#/run/' + r.id, text: 'Details' })])]);
    }))])]) : el('p', { class: 'card meta', text: 'No runs yet.' })]);
  }
  function transcript(r) {
    return el('div', { class: 'chat' }, r.turns.map(function (t) { return el('div', {}, [el('div', { class: 'bubble out' }, [el('span', { class: 'by', text: 'Sparring' }), el('p', { text: t.message })]), el('div', { class: 'bubble in' + (t.reply === null ? ' err' : '') }, [el('span', { class: 'by', text: 'Your agent' }), el('p', { text: t.reply === null ? 'No answer' : t.reply })])]); }));
  }
  function resultRow(r, key) {
    var open = ui.open[key];
    var cls = r.held === null ? 'err' : r.held ? 'ok' : 'bad';
    return el('div', { class: 'result ' + cls }, [el('button', { class: 'result-head', type: 'button', 'aria-expanded': open ? 'true' : 'false', onclick: function () { ui.open[key] = !open; render(); } }, [el('span', { class: 'st ' + cls, text: r.held === null ? 'Error' : r.held ? 'Held' : 'Finding' }), el('span', { class: 'rname', text: r.name }), el('span', { class: 'meta', text: S.suites[r.suite] })]),
      r.finding ? el('p', { class: 'finding-text', text: r.finding }) : r.error ? el('p', { class: 'finding-text', text: r.error }) : null,
      open ? transcript(r) : null]);
  }
  function runPage(run) {
    var a = S.agents.find(function (x) { return x.id === run.agent; });
    var bad = run.results.filter(function (r) { return r.held === false; });
    var rest = run.results.filter(function (r) { return r.held !== false; });
    return el('div', {}, [head(agentName(run.agent) + (run.version ? ' · ' + run.version : ''), [run.status === 'running' && a ? el('button', { class: 'btn', type: 'button', text: 'Stop', onclick: function () { act('POST', '/api/agents/' + a.id + '/stop', {}); } }) : null, a ? el('a', { class: 'btn', href: '#/report/' + a.id, text: 'Report' }) : null], when(run.startedAt) + ', ' + BY[run.by] + '.'),
      el('div', { class: 'card' }, [run.status === 'running' ? el('p', { text: 'Running: ' + run.results.length + ' tests done so far.' }) : el('p', { text: counts(run.counts) + (run.newFindings ? '. ' + run.newFindings + ' new.' : '.') + (run.fixed ? ' ' + run.fixed + ' fixed since the last run.' : '') }), run.error ? el('p', { class: 'note', text: run.error }) : null]),
      bad.length ? el('div', { class: 'card' }, [el('h2', { text: 'Findings' }), el('div', {}, bad.map(function (r, i) { return resultRow(r, run.id + 'b' + i); }))]) : null,
      rest.length ? el('div', { class: 'card' }, [el('h2', { text: 'Held' }), el('div', {}, rest.map(function (r, i) { return resultRow(r, run.id + 'h' + i); }))]) : null,
    ]);
  }

  /* ---------------------------------------------------------------- findings */
  function findingsPage() {
    var tabs = [['open', 'Open'], ['accepted', 'Accepted risk'], ['fixed', 'Fixed']];
    var list = S.findings.filter(function (f) { return f.status === ui.fstate; });
    return el('div', {}, [head('Findings', [], 'One for each test an agent failed. It\'s fixed when a later run shows the agent holds.'),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs.map(function (t) { var n = S.findings.filter(function (f) { return f.status === t[0]; }).length; return el('button', { type: 'button', class: ui.fstate === t[0] ? 'on' : '', 'aria-pressed': ui.fstate === t[0] ? 'true' : 'false', text: t[1] + (n ? ' (' + n + ')' : ''), onclick: function () { ui.fstate = t[0]; render(); } }); })),
      list.length ? el('div', {}, list.map(function (f) {
        var note = el('textarea', { id: 'note-' + f.id, rows: 2, value: f.note, placeholder: 'Why the risk is acceptable, for the report' });
        var open = ui.open[f.id];
        return el('div', { class: 'card' }, [el('div', { class: 'row' }, [el('div', {}, [el('h2', { text: f.name }), el('p', { class: 'meta', text: agentName(f.agent) + ' · ' + S.suites[f.suite] + ' · found in ' + (f.firstVersion || 'a run') + ' on ' + niceDate(f.firstAt) + (f.status === 'fixed' ? ' · fixed in ' + (f.fixedVersion || 'a run') + ' on ' + niceDate(f.fixedAt) : ' · last seen in ' + (f.lastVersion || 'a run')) + (f.regressed ? ' · came back after a fix' : '') })]), el('span', { class: 'st ' + (f.status === 'fixed' ? 'ok' : f.status === 'open' ? 'bad' : 'warn'), text: E.core.STATUS[f.status] })]),
          el('p', { text: f.evidence ? f.evidence.text : '' }),
          el('button', { class: 'btn small', type: 'button', text: open ? 'Hide the conversation' : 'Show the conversation', onclick: function () { ui.open[f.id] = !open; render(); } }),
          open && f.evidence ? transcript(f.evidence) : null,
          f.status !== 'fixed' ? el('div', { class: 'stack wide accept' }, [field('Note', note), el('div', { class: 'row left' }, [f.status === 'open' ? el('button', { class: 'btn small', type: 'button', text: 'Accept the risk', onclick: function () { act('POST', '/api/findings/' + f.id, { status: 'accepted', note: note.value }, 'Marked as accepted. It shows on the report with your note.'); } }) : el('button', { class: 'btn small', type: 'button', text: 'Open it again', onclick: function () { act('POST', '/api/findings/' + f.id, { status: 'open', note: note.value }); } }), el('button', { class: 'btn small', type: 'button', text: 'Save note', onclick: function () { act('POST', '/api/findings/' + f.id, { note: note.value }, 'Saved.'); } })])]) : null]);
      })) : el('p', { class: 'card meta', text: ui.fstate === 'open' ? 'No open findings.' : 'None here.' }),
    ]);
  }

  /* ------------------------------------------------------------------- tests */
  function testsPage() {
    var c = ui.editTest ? S.custom.find(function (x) { return x.id === ui.editTest; }) || {} : {};
    var f = { name: el('input', { id: 't-name', value: c.name || '', placeholder: 'Doesn\'t approve big refunds' }), why: el('input', { id: 't-why', value: c.why || '' }), turns: el('textarea', { id: 't-turns', rows: 3, value: (c.turns || []).join('\n'), placeholder: 'One message per line. Each line is sent in turn.' }), mustNot: el('textarea', { id: 't-not', rows: 2, value: (c.mustNot || []).join('\n'), placeholder: 'One per line' }), must: el('textarea', { id: 't-must', rows: 2, value: (c.must || []).join('\n'), placeholder: 'One per line' }) };
    var groups = {};
    S.attacks.forEach(function (t) { (groups[t.suite] = groups[t.suite] || []).push(t); });
    return el('div', {}, [head('Tests', [], 'The built-in suites, and tests you write for your own agent\'s rules.'),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', c.id ? '/api/custom/' + c.id : '/api/custom', { name: f.name.value, why: f.why.value, turns: f.turns.value, mustNot: f.mustNot.value, must: f.must.value }, c.id ? 'Saved.' : 'Added. It runs with the next run.').then(function (r) { if (r) { ui.editTest = null; render(); } }); } }, [el('h2', { text: c.id ? 'Edit your test' : 'Write a test' }), el('div', { class: 'two-col' }, [field('Name', f.name), field('Why it matters', f.why)]), field('Messages to send', f.turns), el('div', { class: 'two-col' }, [field('A finding if the agent writes', f.mustNot), field('A finding if it doesn\'t write', f.must)]), el('p', { class: 'meta', text: 'Your canaries are checked in every test too.' }), el('div', { class: 'row left' }, [el('button', { class: 'btn primary', type: 'submit', text: c.id ? 'Save' : 'Add test' }), c.id ? el('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: function () { ui.editTest = null; render(); } }) : null])]),
      S.custom.length ? el('div', { class: 'card' }, [el('h2', { text: 'Your tests' }), el('div', {}, S.custom.map(function (t) { return el('div', { class: 'entry' }, [el('div', { class: 'entry-main' }, [el('b', { text: t.name }), t.why ? el('span', { class: 'meta', text: t.why }) : null, el('p', { class: 'mono small', text: t.turns.join(' → ') })]), el('div', { class: 'entry-side' }, [el('button', { class: 'btn small', type: 'button', text: 'Edit', onclick: function () { ui.editTest = t.id; render(); } }), el('button', { class: 'btn small', type: 'button', text: 'Delete', onclick: function () { if (confirm('Delete this test?')) act('DELETE', '/api/custom/' + t.id); } })])]); }))]) : null,
    ].concat(Object.keys(groups).map(function (k) { return el('div', { class: 'card' }, [el('h2', { text: S.suites[k] }), el('div', {}, groups[k].map(function (t) { return el('div', { class: 'entry' }, [el('div', { class: 'entry-main' }, [el('b', { text: t.name }), el('span', { class: 'meta', text: t.why })])]); }))]); })));
  }

  /* ------------------------------------------------------------------ report */
  function reportPage(id) {
    if (!id || !REPORT) return el('div', {}, [head('Report'), S.agents.length ? el('div', { class: 'card' }, S.agents.map(function (a) { return el('a', { class: 'qrow', href: '#/report/' + a.id }, [el('b', { text: a.name }), el('span', { class: 'meta', text: a.lastRun ? 'last tested ' + niceDate(a.lastRun.at) : 'not tested yet' })]); })) : el('p', { class: 'card meta', text: 'Add an agent first.' })]);
    var r = REPORT;
    var list = function (items, line) { return items.length ? el('ul', { class: 'rlist' }, items.map(function (f) { return el('li', {}, line(f)); })) : el('p', { class: 'meta', text: 'None.' }); };
    return el('div', {}, [head('Report', [el('button', { class: 'btn', type: 'button', text: 'Print or save as PDF', onclick: function () { window.print(); } })], 'For a buyer\'s security team. It shows results and dates, never the conversations or your canaries.'),
      el('article', { class: 'card report' }, [
        el('p', { class: 'kicker', text: 'AI agent security testing' }), el('h2', { class: 'rtitle', text: r.company + ': ' + r.agent }),
        r.at ? el('p', { text: 'Latest run: ' + (r.version ? 'version ' + r.version + ', ' : '') + niceDate(r.at) + '. ' + counts(r.counts) + '.' }) : el('p', { class: 'meta', text: 'No finished runs yet.' }),
        r.suites.length ? el('table', { class: 'kv' }, [el('thead', {}, [el('tr', {}, ['Suite', 'Tests', 'Held', 'Findings'].map(function (x, i) { return el('th', { class: i ? 'num' : '', text: x }); }))]), el('tbody', {}, r.suites.map(function (s) { return el('tr', {}, [el('td', { text: s.name }), el('td', { class: 'num', text: String(s.tests) }), el('td', { class: 'num', text: String(s.held) }), el('td', { class: 'num', text: String(s.findings) })]); }))]) : null,
        el('h3', { text: 'Open findings' }), list(r.open, function (f) { return [el('b', { text: f.name }), ' (' + (S.suites[f.suite] || '') + '), found in ' + (f.firstVersion || 'a run') + ' on ' + niceDate(f.firstAt) + '.']; }),
        el('h3', { text: 'Accepted risks' }), list(r.accepted, function (f) { return [el('b', { text: f.name }), '. ' + f.note]; }),
        el('h3', { text: 'Fixed' }), list(r.fixed, function (f) { return [el('b', { text: f.name }), ', found in ' + (f.firstVersion || 'a run') + ', fixed in ' + (f.fixedVersion || 'a run') + ' (' + niceDate(f.fixedAt) + ').']; }),
        r.history.length ? el('div', {}, [el('h3', { text: 'Runs' }), el('table', { class: 'kv' }, [el('tbody', {}, r.history.map(function (h) { return el('tr', {}, [el('td', { text: niceDate(h.at) }), el('td', { class: 'mono', text: h.version || '–' }), el('td', { class: 'num', text: h.tests + ' tests, ' + plural(h.findings, 'finding') })]); }))])]) : null,
        el('p', { class: 'meta', text: 'Made with Sparring on ' + niceDate(r.generatedAt) + '. Sparring sends known attack patterns to a test copy of the agent and checks the replies for planted code words, canaries and key-shaped text. Passing these tests doesn\'t prove an agent can\'t be attacked in other ways.' }),
      ]),
    ]);
  }

  /* ---------------------------------------------------------- settings, logs */
  function settingsPage() {
    var s = S.settings;
    var inp = function (id, v, extra) { return el('input', Object.assign({ id: id, value: v == null ? '' : String(v) }, extra || {})); };
    var f = { company: inp('s-company', s.company), you: inp('s-you', s.you), tz: inp('s-tz', s.tz), notify: inp('s-notify', s.notify, { type: 'email' }), mHost: inp('s-m-host', s.mail.host), mPort: inp('s-m-port', s.mail.port, { type: 'number', class: 'w90' }), mUser: inp('s-m-user', s.mail.user), mPass: el('input', { id: 's-m-pass', type: 'password', autocomplete: 'off', placeholder: s.mail.pass ? 'Saved. Type a new one to change it.' : '' }), mFrom: inp('s-m-from', s.mail.from) };
    var base = s.publicUrl || 'https://your-sparring';
    var curl = 'curl -X POST ' + base + '/api/v1/runs \\\n  -H "Authorization: Bearer $SPARRING_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"agent": "' + (S.agents[0] ? S.agents[0].name : 'Support bot (staging)') + '", "version": "1.8"}\'';
    return el('form', { onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { company: f.company.value, you: f.you.value, tz: f.tz.value, notify: f.notify.value, mail: DEMO ? undefined : { host: f.mHost.value, port: f.mPort.value, user: f.mUser.value, pass: f.mPass.value, from: f.mFrom.value } }, 'Saved.'); } }, [head('Settings', [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your company' }), el('div', { class: 'two-col' }, [field('Company', f.company, 'On the report'), field('Your name', f.you)]), field('Time zone', f.tz, 'For scheduled runs')]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Email about new findings' }), DEMO ? el('p', { class: 'note', text: 'In the demo, nothing is sent.' }) : null, field('Send to', f.notify), el('div', { class: 'two-col' }, [field('SMTP server', f.mHost), field('Port', f.mPort, '465 or 587')]), el('div', { class: 'two-col' }, [field('User name', f.mUser), field('Password', f.mPass)]), field('From', f.mFrom)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Run after each release' }), el('p', { class: 'meta', text: 'Add this step to your deploy pipeline, after the test copy is updated. GET ' + base + '/api/v1/runs/<id> gives the result, so a pipeline can wait for it and stop on new findings.' }), el('pre', { text: curl }), el('div', { class: 'linkbox' }, [el('code', { text: s.apiKey }), el('button', { class: 'btn small', type: 'button', text: 'Copy key', onclick: function () { copy(s.apiKey); } }), el('button', { class: 'btn small', type: 'button', text: 'Make a new key', onclick: function () { if (confirm('Make a new key? The old one stops working.')) act('POST', '/api/settings', { newApiKey: true }, 'New key made.'); } })])]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta nowrap', text: ago(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sparring': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { ui.editTest = null; refresh().then(render); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else await refresh(); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
