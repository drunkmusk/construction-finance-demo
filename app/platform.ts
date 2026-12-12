// Database and file storage on plain Node: SQLite (built into Node) plus a folder on disk.
// The demo rebuilds its data from the seed, so nothing here needs to survive a redeploy.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const dataDir = () => path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || '.data');

const store = globalThis as unknown as { demoDb?: DatabaseSync };
function sqlite() {
  if (!store.demoDb) {
    mkdirSync(dataDir(), { recursive: true });
    const handle = new DatabaseSync(path.join(dataDir(), 'demo.sqlite'));
    handle.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    handle.exec(readFileSync(path.join(process.cwd(), 'db', 'schema.sql'), 'utf8'));
    store.demoDb = handle;
  }
  return store.demoDb;
}

const clean = (values: unknown[]) => values.map(v => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v)) as SQLInputValue[];
type Result = { results: any[]; meta: { changes: number } };

export class Statement {
  constructor(private sql: string, private values: unknown[] = []) {}
  bind(...values: unknown[]) { return new Statement(this.sql, values); }
  execute(): Result {
    const statement = sqlite().prepare(this.sql);
    if (/^\s*select/i.test(this.sql)) return { results: statement.all(...clean(this.values)).map(r => ({ ...r })), meta: { changes: 0 } };
    return { results: [], meta: { changes: Number(statement.run(...clean(this.values)).changes) } };
  }
  async first<T = any>() { return (this.execute().results[0] ?? null) as T | null; }
  async all<T = any>() { return { results: this.execute().results as T[] }; }
  async run() { return this.execute(); }
}

export const database = {
  prepare: (sql: string) => new Statement(sql),
  // All statements succeed or none do. SQLite calls are synchronous, so nothing can interleave.
  async batch(statements: Statement[]) {
    const handle = sqlite();
    handle.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(s => s.execute());
      handle.exec('COMMIT');
      return results;
    } catch (error) {
      handle.exec('ROLLBACK');
      throw error;
    }
  },
};

// Uploaded files live under DATA_DIR. Keys starting with "seed/" are the invented samples shipped with the code.
function filePath(key: string) {
  const seeded = key.startsWith('seed/');
  const root = seeded ? path.join(process.cwd(), 'seed-files') : path.join(dataDir(), 'files');
  const full = path.resolve(/* turbopackIgnore: true */ root, seeded ? key.slice(5) : key);
  if (!full.startsWith(root + path.sep)) throw new Error('Invalid file key');
  return { full, seeded };
}
export const files = {
  async put(key: string, body: ArrayBuffer) {
    const { full, seeded } = filePath(key);
    if (seeded) return;
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, Buffer.from(body));
  },
  async get(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    try { return new Uint8Array(await readFile(filePath(key).full)); } catch { return null; }
  },
  async delete(key: string) {
    const { full, seeded } = filePath(key);
    if (!seeded) await rm(full, { force: true });
  },
  async clear() { await rm(path.join(dataDir(), 'files'), { recursive: true, force: true }); },
};
