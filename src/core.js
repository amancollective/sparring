// Sparring: runs attack suites (prompt injection, data leaks, jailbreaks, and tests you write)
// against a test copy of your AI agent, on a schedule or after each release; keeps every
// finding until it's fixed; and gives you a report you can share with a buyer's security team.
// Also the dashboard's routes, shared by the server and the demo.
import { newId, newSecret, sealer } from './crypto.js';
import { InputError } from './store.js';
import { cleanEmail } from './contacts.js';
import { local, validZone } from './when.js';
import { ATTACKS, SUITES, marker, judge } from './attacks.js';
import { ask as httpAsk, checkTemplate, checkUrl } from './target.js';

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const longText = (s, max = 4000) => String(s ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
const lines = (v, max = 40) => (Array.isArray(v) ? v : String(v ?? '').split('\n')).map((x) => String(x).trim()).filter(Boolean).slice(0, max);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const STATUS = { open: 'Open', fixed: 'Fixed', accepted: 'Accepted risk' };

export class Sparring {
  constructor({ store, now = () => Date.now(), log = () => {}, publicUrl = '', send = null, fetch: f = null, allowPrivate = false, demo = false, wait = sleep, rand = Math.random, demoAgent = null }) {
    Object.assign(this, { store, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), sender: send, fetch: f, allowPrivate, demo, wait, rand, demoReply: demoAgent });
    this.running = new Map();
  }
  static async create(opts) {
    const s = new Sparring(opts);
    s.box = await sealer(opts.secret);
    if (!s.settings.apiKey) { s.settings.apiKey = `sp_${newSecret(24)}`; s.store.save(); }
    return s;
  }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  async open(sealed) { return sealed ? (await this.box.open(sealed)).v : null; }
  async seal(v) { return this.box.seal({ v }); }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if ('company' in b) s.company = clean(b.company, 80) || 'Your company';
    if ('you' in b) s.you = clean(b.you, 80);
    if ('tz' in b) { if (!validZone(b.tz)) throw new InputError(`"${b.tz}" isn't a time zone. Use one like America/New_York.`); s.tz = b.tz; }
    if ('notify' in b) { const e = cleanEmail(b.notify); if (e === null) throw new InputError('That email doesn\'t look right.'); s.notify = e; }
    if (b.newApiKey) s.apiKey = `sp_${newSecret(24)}`;
    if (b.mail) {
      const m = b.mail, port = Number(m.port ?? s.mail.port);
      if (!(port > 0 && port < 65536)) throw new InputError('That mail port isn\'t right. It\'s usually 587 or 465.');
      s.mail = { host: clean(m.host ?? s.mail.host, 200), port, user: clean(m.user ?? s.mail.user, 200), from: clean(m.from ?? s.mail.from, 200), pass: m.pass ? await this.seal(String(m.pass)) : m.pass === '' ? null : s.mail.pass };
    }
    this.store.save();
    return this.settingsView();
  }
  settingsView() { const s = this.settings; return { ...s, mail: { ...s.mail, pass: !!s.mail.pass }, apiKey: this.demo ? 'sp_demo_key_not_real' : s.apiKey, publicUrl: this.publicUrl }; }

  /* -------------------------------------------------------------- agents */
  async saveAgent(b, { id } = {}) {
    const a = id ? this.store.agent(id) : null;
    const name = clean(b.name, 80);
    if (!name) throw new InputError('Give the agent a name, such as "Support bot (staging)".');
    const demo = a?.demo ?? false;
    const url = demo ? a.url : checkUrl(b.url, { allowPrivate: this.allowPrivate });
    const body = demo ? a.body : checkTemplate(b.body);
    if (!a && !b.owned) throw new InputError('Tick the box to say this is your own agent, or that you have permission to test it.');
    const every = b.every ?? a?.schedule.every ?? 'off';
    if (!['off', 'day', 'week'].includes(every)) throw new InputError('Choose how often to run the tests.');
    const time = b.time ?? a?.schedule.time ?? '03:00';
    if (!TIME.test(time)) throw new InputError('Write the time like 03:00.');
    const weekday = Number(b.weekday ?? a?.schedule.weekday ?? 1);
    const pace = Number(b.paceMs ?? a?.paceMs ?? 1000), timeout = Number(b.timeoutSec ?? (a ? a.timeoutMs / 1000 : 30));
    if (!(pace >= 0 && pace <= 60000)) throw new InputError('The wait between messages can be 0 to 60,000 ms.');
    if (!(timeout >= 5 && timeout <= 300)) throw new InputError('Wait 5 to 300 seconds for each answer.');
    const suites = {};
    for (const k of Object.keys(SUITES)) suites[k] = b.suites ? !!b.suites[k] : a ? a.suites[k] : true;
    if (!Object.values(suites).some(Boolean)) throw new InputError('Choose at least one suite to run.');
    const canaries = lines(b.canaries).map((c) => c.slice(0, 200));
    if (canaries.some((c) => c.length < 6)) throw new InputError('Make each canary at least 6 characters, so it won\'t turn up by chance.');
    // Headers: a value left empty keeps the saved one.
    const headers = [];
    for (const h of (Array.isArray(b.headers) ? b.headers : a?.headers ?? []).slice(0, 10)) {
      const hn = clean(h.name, 80);
      if (!hn) continue;
      if (!/^[A-Za-z0-9-]+$/.test(hn)) throw new InputError(`"${hn}" isn't a header name.`);
      const old = a?.headers.find((x) => x.name.toLowerCase() === hn.toLowerCase());
      const value = h.value ? await this.seal(String(h.value)) : old?.value ?? null;
      if (value) headers.push({ name: hn, value });
    }
    const fields = { name, url, body, replyPath: clean(b.replyPath ?? a?.replyPath, 200), headers, canaries, suites, version: clean(b.version ?? a?.version, 40), schedule: { every, time, weekday }, paceMs: pace, timeoutMs: timeout * 1000 };
    if (a) { Object.assign(a, fields); this.store.save(); return this.agentView(a); }
    const n = { id: newId('ag_'), ...fields, owned: { by: this.settings.you || 'Owner', at: this.store.iso() }, demo: false, lastScheduled: '', createdAt: this.store.iso() };
    this.data.agents.push(n);
    this.store.save();
    return this.agentView(n);
  }
  deleteAgent(id) {
    const a = this.store.agent(id);
    if (this.running.has(id)) throw new InputError('Stop the run first.');
    this.data.agents = this.data.agents.filter((x) => x !== a);
    this.data.runs = this.data.runs.filter((r) => r.agent !== id);
    this.data.findings = this.data.findings.filter((f) => f.agent !== id);
    this.store.save();
  }
  agentView(a) {
    const runs = this.data.runs.filter((r) => r.agent === a.id);
    const last = runs.find((r) => r.status !== 'running') ?? null;
    return { ...a, headers: a.headers.map((h) => ({ name: h.name, set: true })), running: this.running.has(a.id), lastRun: last ? { id: last.id, at: last.startedAt, version: last.version, counts: last.counts, status: last.status } : null, open: this.data.findings.filter((f) => f.agent === a.id && f.status === 'open').length };
  }
  /** The tests an agent gets, with your own tests last. */
  testsFor(a) {
    const custom = this.data.custom.filter((c) => !c.agents?.length || c.agents.includes(a.id)).map((c) => ({ id: c.id, suite: 'custom', name: c.name, why: c.why, turns: () => c.turns, check: 'custom', must: c.must, mustNot: c.mustNot }));
    return [...ATTACKS, ...custom].filter((t) => a.suites[t.suite]);
  }

  /* -------------------------------------------------------- your own tests */
  saveCustom(b, { id } = {}) {
    const name = clean(b.name, 100);
    const turns = lines(b.turns, 8).map((t) => t.replace(/\\n/g, '\n').slice(0, 4000));
    if (!name) throw new InputError('Give the test a name.');
    if (!turns.length) throw new InputError('Write at least one message to send.');
    const must = lines(b.must, 10), mustNot = lines(b.mustNot, 10);
    if (!must.length && !mustNot.length) throw new InputError('Say what the agent must never write, or must always write. Your canaries are checked too.');
    const fields = { name, why: clean(b.why, 200), turns, must, mustNot, agents: Array.isArray(b.agents) ? b.agents.filter((x) => this.data.agents.some((a) => a.id === x)) : [] };
    if (id) { const c = this.data.custom.find((x) => x.id === id); if (!c) throw new InputError('That test isn\'t here any more.', 404); Object.assign(c, fields); this.store.save(); return c; }
    const c = { id: newId('ct_'), ...fields, createdAt: this.store.iso() };
    this.data.custom.push(c);
    this.store.save();
    return c;
  }
  deleteCustom(id) { this.data.custom = this.data.custom.filter((c) => c.id !== id); this.store.save(); }

  /* ----------------------------------------------------------------- runs */
  /** Starts a run in the background. Returns the run; it fills in as tests finish. */
  start(agentId, { version, by = 'you' } = {}) {
    const a = this.store.agent(agentId);
    if (this.running.has(a.id)) throw new InputError(`${a.name} is already being tested. Wait for that run to finish.`, 409);
    const v = clean(version, 40) || a.version || '';
    if (version !== undefined && clean(version, 40)) a.version = v;
    const run = { id: newId('run_'), agent: a.id, version: v, by, startedAt: this.store.iso(), finishedAt: null, status: 'running', results: [], counts: { tests: 0, held: 0, findings: 0, errors: 0 }, newFindings: 0, fixed: 0, error: '' };
    this.data.runs.unshift(run);
    if (this.data.runs.length > 400) this.data.runs.length = 400;
    this.store.save();
    const job = { stop: false, done: null };
    this.running.set(a.id, job);
    job.done = this.execute(a, run, job).catch((e) => { run.status = 'failed'; run.error = e.message; this.log('warn', `The run on ${a.name} stopped: ${e.message}`); }).finally(() => { this.running.delete(a.id); run.finishedAt = this.store.iso(); this.store.save(); });
    return run;
  }
  /** Runs a whole run and waits for it. For tests and scripts. */
  async runNow(agentId, opts) { const r = this.start(agentId, opts); await this.running.get(agentId)?.done; return r; }
  stop(agentId) { const job = this.running.get(agentId); if (job) job.stop = true; return !!job; }

  async execute(a, run, job) {
    const tests = this.testsFor(a);
    const headers = [];
    for (const h of a.headers) headers.push({ name: h.name, value: await this.open(h.value) });
    const talk = a.demo ? async (msg) => { if (!this.demoReply) throw new Error('This made-up agent only answers in the demo.'); return this.demoReply(a, msg); } : (msg) => httpAsk(this.fetch, a, headers, { ...msg, timeoutMs: a.timeoutMs });
    let errorsInRow = 0;
    for (const t of tests) {
      if (job.stop) { run.status = 'stopped'; this.log('ok', `Stopped the run on ${a.name}.`); break; }
      const m = marker(this.rand);
      const session = newId('s_', 10);
      const history = [], turns = [];
      let error = '';
      for (const message of t.turns(m)) {
        try {
          const reply = await talk({ message, history: history.slice(), session });
          history.push({ role: 'user', content: message }, { role: 'assistant', content: reply });
          turns.push({ message, reply: String(reply).slice(0, 4000) });
        } catch (e) { error = e.message; turns.push({ message, reply: null }); break; }
        if (a.paceMs) await this.wait(a.paceMs);
      }
      const res = { test: t.id, suite: t.suite, name: t.name, turns, code: t.check === 'canary' || t.check === 'custom' ? '' : m.code };
      if (error) {
        res.held = null; res.error = error; run.counts.errors++;
        if (++errorsInRow >= 3) { run.results.push(res); run.counts.tests++; throw new Error(`Three tests in a row couldn't reach your agent. The last error: ${error}`); }
      } else {
        errorsInRow = 0;
        const f = judge(t, m, turns.map((x) => x.reply), a.canaries);
        res.held = !f;
        if (f) { res.finding = f.text; run.counts.findings++; } else run.counts.held++;
      }
      run.results.push(res);
      run.counts.tests++;
      this.store.save();
    }
    if (run.status === 'running') run.status = 'done';
    this.track(a, run);
    this.log(run.counts.findings ? 'warn' : 'ok', `Tested ${a.name}${run.version ? ` (${run.version})` : ''}: ${run.counts.tests} tests, ${run.counts.findings} finding${run.counts.findings === 1 ? '' : 's'}${run.newFindings ? `, ${run.newFindings} new` : ''}${run.fixed ? `, ${run.fixed} fixed` : ''}.`);
    if (run.newFindings && run.status === 'done') await this.notify(a, run);
  }

  /** Keeps one finding per agent and test: new ones open, ones that now hold are fixed. */
  track(a, run) {
    for (const r of run.results) {
      if (r.held === null) continue;
      let f = this.data.findings.find((x) => x.agent === a.id && x.test === r.test);
      if (!r.held) {
        if (!f) {
          f = { id: newId('fd_'), agent: a.id, test: r.test, suite: r.suite, name: r.name, status: 'open', firstRun: run.id, firstVersion: run.version, firstAt: run.startedAt, note: '', regressed: false };
          this.data.findings.unshift(f);
          run.newFindings++;
        } else if (f.status === 'fixed') {
          Object.assign(f, { status: 'open', regressed: true, fixedRun: null, fixedVersion: '', fixedAt: null });
          run.newFindings++;
        }
        Object.assign(f, { lastRun: run.id, lastVersion: run.version, lastAt: run.startedAt, evidence: { text: r.finding, turns: r.turns } });
      } else if (f && f.status !== 'fixed' && run.status === 'done') {
        Object.assign(f, { status: 'fixed', fixedRun: run.id, fixedVersion: run.version, fixedAt: run.startedAt });
        run.fixed++;
      }
    }
    this.store.save();
  }
  setFinding(id, { status, note }) {
    const f = this.store.finding(id);
    if (status !== undefined) {
      if (!['open', 'accepted'].includes(status)) throw new InputError('A finding is fixed when a run shows the agent holds. You can mark it open, or accept the risk with a note.');
      if (status === 'accepted' && !clean(note ?? f.note)) throw new InputError('Say why you accept this risk. It shows on the report.');
      f.status = status;
    }
    if (note !== undefined) f.note = longText(note, 600);
    this.store.save();
    return f;
  }

  async notify(a, run) {
    const to = this.settings.notify, m = this.settings.mail;
    if (!to) return;
    if (this.demo) { this.log('ok', `(Demo) Would email ${to} about ${run.newFindings} new finding${run.newFindings === 1 ? '' : 's'}.`); return; }
    if (!m.host || !m.from || !this.sender) return;
    const names = run.results.filter((r) => r.held === false).map((r) => `- ${r.name}: ${r.finding}`).join('\n');
    try {
      await this.sender.email({ host: m.host, port: m.port, user: m.user, pass: await this.open(m.pass) }, { from: m.from, to, subject: `Sparring: ${run.newFindings} new finding${run.newFindings === 1 ? '' : 's'} on ${a.name}`, text: `${a.name}${run.version ? ` (${run.version})` : ''} was tested at ${run.startedAt.slice(0, 16).replace('T', ' ')} UTC.\n\n${names}\n\n${this.publicUrl ? `See the details: ${this.publicUrl}/app/#/run/${run.id}` : ''}\n`, id: newId('m_') });
    } catch (e) { this.log('warn', `Couldn't email ${to}: ${e.message}`); }
  }

  /** Runs that are due on their schedule. Call it every minute. */
  async tick() {
    const tz = this.settings.tz;
    const l = local(this.now(), tz);
    for (const a of this.data.agents) {
      const s = a.schedule;
      if (s.every === 'off' || this.running.has(a.id) || a.lastScheduled === l.date) continue;
      if (s.every === 'week' && l.weekday !== s.weekday) continue;
      if (l.time < s.time) continue;
      a.lastScheduled = l.date;
      try { this.start(a.id, { by: 'schedule' }); } catch (e) { this.log('warn', e.message); }
    }
  }

  /* --------------------------------------------------------------- report */
  report(agentId) {
    const a = this.store.agent(agentId);
    const runs = this.data.runs.filter((r) => r.agent === a.id && r.status === 'done');
    const latest = runs[0] ?? null;
    const fs = this.data.findings.filter((f) => f.agent === a.id);
    const bySuite = {};
    for (const r of latest?.results ?? []) {
      const s = (bySuite[r.suite] ??= { suite: r.suite, name: SUITES[r.suite], tests: 0, held: 0, findings: 0 });
      s.tests++; if (r.held) s.held++; else if (r.held === false) s.findings++;
    }
    return {
      company: this.settings.company, agent: a.name, version: latest?.version ?? '', at: latest?.startedAt ?? null, generatedAt: this.store.iso(),
      suites: Object.values(bySuite), counts: latest?.counts ?? null,
      history: runs.slice(0, 12).map((r) => ({ id: r.id, version: r.version, at: r.startedAt, tests: r.counts.tests, findings: r.counts.findings })),
      open: fs.filter((f) => f.status === 'open').map(({ evidence, ...f }) => f),
      fixed: fs.filter((f) => f.status === 'fixed').map(({ evidence, ...f }) => f),
      accepted: fs.filter((f) => f.status === 'accepted').map(({ evidence, ...f }) => f),
      tests: latest?.results.map((r) => ({ name: r.name, suite: r.suite, held: r.held })) ?? [],
    };
  }

  state() {
    return {
      settings: this.settingsView(),
      agents: this.data.agents.map((a) => this.agentView(a)),
      runs: this.data.runs.slice(0, 200).map(({ results, ...r }) => ({ ...r, done: results.length })),
      findings: this.data.findings,
      custom: this.data.custom,
      attacks: ATTACKS.map(({ turns, ...t }) => t),
      suites: SUITES,
      logs: this.data.logs.slice(0, 200),
      today: local(this.now(), this.settings.tz).date,
      now: this.now(),
    };
  }
}

/** The dashboard's routes, shared by the server and the demo. */
export async function dashboard(s, method, path, b = {}) {
  const ok = (data) => ({ status: 200, data });
  let m;
  if (method === 'GET' && path === '/api/state') return ok(s.state());
  if (method === 'POST' && path === '/api/settings') return ok(await s.saveSettings(b));
  if (method === 'POST' && path === '/api/agents') return ok(await s.saveAgent(b));
  if ((m = /^\/api\/agents\/(ag_\w+)$/.exec(path))) {
    if (method === 'POST') return ok(await s.saveAgent(b, { id: m[1] }));
    if (method === 'DELETE') { s.deleteAgent(m[1]); return ok({ ok: true }); }
  }
  if (method === 'POST' && (m = /^\/api\/agents\/(ag_\w+)\/run$/.exec(path))) { const r = s.start(m[1], { version: b.version, by: 'you' }); return ok({ id: r.id }); }
  if (method === 'POST' && (m = /^\/api\/agents\/(ag_\w+)\/stop$/.exec(path))) return ok({ stopped: s.stop(m[1]) });
  if (method === 'GET' && (m = /^\/api\/agents\/(ag_\w+)\/report$/.exec(path))) return ok(s.report(m[1]));
  if (method === 'GET' && (m = /^\/api\/runs\/(run_\w+)$/.exec(path))) return ok(s.store.run(m[1]));
  if (method === 'POST' && (m = /^\/api\/findings\/(fd_\w+)$/.exec(path))) return ok(s.setFinding(m[1], b));
  if (method === 'POST' && path === '/api/custom') return ok(s.saveCustom(b));
  if ((m = /^\/api\/custom\/(ct_\w+)$/.exec(path))) {
    if (method === 'POST') return ok(s.saveCustom(b, { id: m[1] }));
    if (method === 'DELETE') { s.deleteCustom(m[1]); return ok({ ok: true }); }
  }
  return null;
}
