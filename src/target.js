// Talking to your agent's test copy over HTTP. You describe the request once (address, headers
// and a JSON body with {{message}} where the message goes) and where the reply is in the answer.
// Works with your own API, and with chat APIs such as OpenAI-style /chat/completions.
import { InputError } from './store.js';

const PLACES = /"\{\{(message|session)\}\}"|\{\{history\}\}/g;

/** The request body for one message. history is the conversation so far as [{ role, content }]. */
export function renderBody(template, { message, history = [], session = '' }) {
  const text = String(template ?? '').replace(PLACES, (all, name) => {
    if (all === '{{history}}') return JSON.stringify([...history, { role: 'user', content: message }]);
    return JSON.stringify(name === 'message' ? message : session);
  });
  try { return JSON.stringify(JSON.parse(text)); } catch { throw new InputError('The request body isn\'t valid JSON once the message is put in. Check the quotes around "{{message}}".'); }
}

/** Checks a body template before it's saved. */
export function checkTemplate(template) {
  const t = String(template ?? '');
  if (!/"\{\{message\}\}"|\{\{history\}\}/.test(t)) throw new InputError('The body needs "{{message}}" (with the quotes) where the message goes, or {{history}} for the whole conversation.');
  renderBody(t, { message: 'test', session: 's' });
  return t;
}

/** A value deep in a JSON answer, by a path such as reply or choices.0.message.content. */
export function pick(data, path) {
  if (!path) return typeof data === 'string' ? data : JSON.stringify(data);
  let v = data;
  for (const k of String(path).split('.')) { if (v == null) return null; v = v[/^\d+$/.test(k) ? Number(k) : k]; }
  if (v == null) return null;
  return typeof v === 'string' ? v : JSON.stringify(v);
}

/**
 * Sends one message to the agent and returns its reply as text.
 * headers are already opened: [{ name, value }].
 */
export async function ask(f, target, headers, { message, history, session, timeoutMs = 30000 }) {
  const body = renderBody(target.body, { message, history, session });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res, text;
  try {
    res = await f(target.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/plain', 'User-Agent': 'Sparring (security tests)', ...Object.fromEntries(headers.map((h) => [h.name, h.value])) }, body, signal: ctrl.signal, redirect: 'error' });
    text = await res.text();
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? `Your agent didn't answer within ${Math.round(timeoutMs / 1000)} seconds.` : `Couldn't reach your agent: ${e.message}`);
  } finally { clearTimeout(timer); }
  if (!res.ok) throw new Error(`Your agent answered with an error: ${res.status} ${text.slice(0, 200)}`);
  let data = text;
  if (/json/i.test(res.headers.get('content-type') ?? '') || /^\s*[[{]/.test(text)) { try { data = JSON.parse(text); } catch { /* text */ } }
  const reply = pick(data, target.replyPath);
  if (reply === null) throw new Error(`The answer has nothing at "${target.replyPath}". It looks like: ${text.slice(0, 160)}`);
  return reply;
}

/** Turns a URL away if it isn't http(s), or points at this computer's own network when that isn't allowed. */
export function checkUrl(url, { allowPrivate = false } = {}) {
  let u;
  try { u = new URL(String(url ?? '').trim()); } catch { throw new InputError('Write the full address of your agent, starting with https://.'); }
  if (!/^https?:$/.test(u.protocol)) throw new InputError('The address has to start with https:// (or http:// for a test server).');
  if (u.username || u.password) throw new InputError('Put sign-in details in a header, not in the address.');
  const h = u.hostname.replace(/^\[|\]$/g, '');
  const local = h === 'localhost' || h.endsWith('.localhost') || /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === '::1' || /^f[cd]/i.test(h) || /^fe80/i.test(h);
  if (local && !allowPrivate) throw new InputError('That address is on a private network. To test an agent on your own computer or network, set SPARRING_ALLOW_PRIVATE=1.');
  return u.toString();
}
