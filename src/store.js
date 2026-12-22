// Your settings, agents, tests, runs and findings, kept in one JSON file (or in memory, for the
// demo). The headers your agent needs (such as API keys) and your mail password are kept
// encrypted.

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const defaultSettings = () => ({
  company: 'Your company', you: '', tz: 'America/New_York',
  notify: '',
  mail: { host: '', port: 587, user: '', pass: null, from: '' },
  apiKey: '',
});

export class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), agents: [], custom: [], runs: [], findings: [], logs: [], ...(saved ?? {}) };
    this.data.settings = { ...defaultSettings(), ...this.data.settings };
  }
  save() { this.persist?.save(this.data); }
  iso(ms = this.now()) { return new Date(ms).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  agent(id) { return this.find('agents', id, 'agent'); }
  run(id) { return this.find('runs', id, 'run'); }
  finding(id) { return this.find('findings', id, 'finding'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in sparring.json in a folder. Writes are gathered for a second. */
export async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'sparring.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}
