import { Store } from '../src/store.js';
import { Sparring } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = sim.DEMO_NOW;
/** Sparring with the demo company and its runs. */
export async function demo({ setup = true, now = NOW, fetch = null } = {}) {
  const clock = { t: now };
  const sent = [];
  const send = { email: async (server, m) => { sent.push(m); } };
  const s = await Sparring.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', send, demo: true, demoAgent: sim.demoAgent, fetch, publicUrl: 'https://sparring.example' });
  if (setup) await sim.demoSetup(s, clock);
  s.demo = false;
  s.wait = async () => {};
  s.rand = sim.seeded(3);
  s.settings.mail = { host: 'smtp.example', port: 587, user: 'u', pass: await s.seal('p'), from: 'Sparring <sparring@tessellate.example>' };
  return { s, clock, sent };
}

/** A pretend agent behind fetch: answers with reply(message, body, headers). */
export function fakeAgent(reply) {
  const calls = [];
  const f = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, body, headers: opts.headers });
    const out = await reply(body.message ?? body.input ?? body.messages?.at(-1)?.content, body, opts.headers);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
  };
  return { f, calls };
}
