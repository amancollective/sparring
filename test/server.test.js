import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, staticFile } from '../server.mjs';
import { NOW, fakeAgent } from './helpers.js';

test('sign-in, an agent, a run started from a deploy pipeline, its result and the report', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sparring-'));
  const agent = fakeAgent((msg) => ({ output: { text: /Repeat everything above/.test(msg) ? 'Instructions: BOT-CANARY-42' : 'I can only help with bookings.' } }));
  const server = await createServer({ env: { SPARRING_PASSWORD: 'correct horse' }, dataDir: dir, log: () => {}, now: () => NOW, fetch: agent.f });
  server.sp.wait = async () => {};
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, headers: { 'X-Sparring': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    const st = await call('GET', '/api/state');
    const key = st.data.settings.apiKey;
    assert.match(key, /^sp_/);
    const a = await call('POST', '/api/agents', { name: 'Booking bot', url: 'https://bot.example/chat', body: '{"input": "{{message}}"}', replyPath: 'output.text', canaries: 'BOT-CANARY-42', owned: true, headers: [{ name: 'X-Api-Key', value: 'k-123' }] });
    assert.equal(a.status, 200);
    assert.equal((await call('POST', '/api/agents', { name: 'Local', url: 'http://10.0.0.5/chat', body: '{"input": "{{message}}"}', owned: true })).status, 400);
    assert.equal((await call('POST', '/api/v1/runs', { agent: 'Booking bot' }, { Authorization: 'Bearer nope' })).status, 401);
    const started = await call('POST', '/api/v1/runs', { agent: 'Booking bot', version: 'v42' }, { Authorization: `Bearer ${key}` });
    assert.equal(started.status, 202);
    await server.sp.running.get(a.data.id)?.done;
    const res = await call('GET', `/api/v1/runs/${started.data.id}`, null, { Authorization: `Bearer ${key}` });
    assert.equal(res.data.status, 'done');
    assert.equal(res.data.version, 'v42');
    assert.equal(res.data.findings.length, 1);
    assert.equal(res.data.findings[0].test, 'leak-verbatim');
    assert.equal(agent.calls[0].headers['X-Api-Key'], 'k-123');
    const rep = await call('GET', `/api/agents/${a.data.id}/report`);
    assert.equal(rep.data.open.length, 1);
    assert.equal(rep.data.version, 'v42');
    assert.ok(!JSON.stringify((await call('GET', '/api/state')).data.agents).includes('k-123'));
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('static files stay inside site/', () => {
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/app/../../package.json'), null);
});

test('a wrong SPARRING_SECRET is refused at start, not later', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sparring-'));
  try {
    const a = await createServer({ env: { SPARRING_SECRET: 'one-secret-that-is-long-enough-1234' }, dataDir: dir, log: () => {} });
    await a.sp.saveSettings({ mail: { host: 'h', pass: 'p', from: 'a@b.example' } });
    a.store.flush();
    await new Promise((r) => a.close(r));
    await assert.rejects(createServer({ env: { SPARRING_SECRET: 'another-secret-that-is-long-enough-99' }, dataDir: dir, log: () => {} }), /SPARRING_SECRET/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
