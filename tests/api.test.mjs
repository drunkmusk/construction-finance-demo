// Starts the built app on a spare port with a throwaway database and checks the demo over HTTP.
// Run `npm run build` first.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const accounts = JSON.parse(readFileSync(new URL('../app/demo-accounts.json', import.meta.url)));
const dir = mkdtempSync(path.join(tmpdir(), 'demo-test-'));
const port = 4100 + Math.floor(Math.random() * 500), base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port), '-H', '127.0.0.1'], { env: { ...process.env, DATA_DIR: dir, DEMO_LOCKED: 'true' }, stdio: ['ignore', 'ignore', 'inherit'] });

let visitor = 0;
async function call(url, { cookie, body, method, headers = {} } = {}) {
  const response = await fetch(base + url, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'x-real-ip': `10.0.0.${visitor}`, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') || '';
  return { status: response.status, headers: response.headers, data: type.includes('json') ? await response.json() : await response.arrayBuffer() };
}
async function signIn(account, headers) {
  const r = await call('/api/auth', { body: { action: 'login', email: account.email, password: account.password }, headers });
  assert.equal(r.status, 200, `sign-in ${account.email}: ${JSON.stringify(r.data)}`);
  return r.headers.get('set-cookie').split(';')[0];
}

try {
  for (let i = 0; ; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* starting */ } assert.ok(i < 100, 'server did not start'); await new Promise(r => setTimeout(r, 200)); }

  const [owner, sales, coordinator] = await Promise.all(accounts.map(a => signIn(a)));
  const get = async cookie => (await call('/api/workspace', { cookie })).data;
  const send = (cookie, body) => { visitor = (visitor + 1) % 250; return call('/api/workspace', { cookie, body }); };

  // ---- the seed is full and consistent ----
  const all = await get(owner);
  assert.equal(all.locked, true);
  assert.equal(all.projects.length, 6);
  assert.ok(!JSON.stringify([all.expenses, all.expensePayments, all.salaryPayments, all.submissions]).includes('"payer":"demo-'), 'payers are shown by name');
  assert.deepEqual([...new Set(all.projects.map(p => p.status))].sort(), ['active', 'completed', 'on_hold']);
  for (const e of all.expenses) {
    assert.equal(e.paid_minor, all.expensePayments.filter(p => p.expense_id === e.id).reduce((s, p) => s + p.amount_minor, 0), `payments of "${e.description}"`);
    assert.ok(e.paid_minor <= e.amount_minor, `overpaid "${e.description}"`);
    assert.equal(e.amount_minor, all.items.filter(i => i.expense_id === e.id).reduce((s, i) => s + i.total_minor, 0), `rows of "${e.description}"`);
  }
  for (const g of all.agreements) {
    assert.ok(g.accepted_minor <= g.agreed_minor);
    assert.ok(all.salaryPayments.filter(p => p.agreement_id === g.id).reduce((s, p) => s + p.amount_minor, 0) <= g.agreed_minor, g.task);
  }
  for (const [list, values] of [[all.expenses, ['approved', 'pending', 'rejected']], [all.submissions, ['pending', 'confirmed', 'removed']], [all.receipts, ['pending', 'confirmed', 'rejected']]])
    for (const status of values) assert.ok(list.some(x => x.status === status), `missing ${status}`);
  for (const outcome of ['new_expense', 'payment', 'salary_payment']) assert.ok(all.submissions.some(s => s.outcome === outcome), outcome);
  assert.ok(all.expensePayments.concat(all.salaryPayments).some(p => p.fund_project_id), 'cross-project payment');
  for (const d of all.documents) assert.equal((await call(`/api/files?id=${d.id}`, { cookie: owner })).status, 200, d.name);

  // ---- limited roles receive no project money ----
  for (const cookie of [sales, coordinator]) {
    const own = await get(cookie);
    assert.ok(own.projects.length && own.submissions.length, 'role screens must not be empty');
    assert.ok(own.projects.every(p => p.contract_minor === 0 && p.budget_minor === 0));
    for (const key of ['receipts', 'allocations', 'workers', 'agreements', 'salaryPayments', 'expensePayments', 'schedule', 'transfers']) assert.equal(own[key].length, 0, key);
    assert.equal(own.members.length, 1);
    assert.ok(own.expenses.every(e => e.created_by === own.actor.id));
    assert.ok(own.submissions.every(s => s.submitted_by === own.actor.id));
    assert.ok(!JSON.stringify(own).includes('password_hash'));
  }
  assert.ok((await get(sales)).contacts.length > 0 && (await get(sales)).expenses.length > 0);
  assert.equal((await get(coordinator)).contacts.length, 0);
  const contract = all.documents.find(d => d.kind === 'contract');
  assert.equal((await call(`/api/files?id=${contract.id}`, { cookie: sales })).status, 403);

  // ---- locked in the public demo ----
  for (const body of [
    { action: 'member_create', email: 'x@y.test', name: 'X', role: 'c_level', password: 'Long-password-1' },
    { action: 'member_password', memberId: all.members.find(m => m.role !== 'c_level').id, password: 'Long-password-1' },
    { action: 'password_change', current: accounts[0].password, password: 'Long-password-1' },
  ]) assert.equal((await send(owner, body)).data.error, 'DEMO_LOCKED', body.action);
  assert.equal((await send(owner, { action: 'clear_demo' })).data.error, 'UNKNOWN_ACTION');
  const form = new FormData(); form.set('projectId', all.projects[0].id); form.set('kind', 'other'); form.set('file', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
  assert.equal((await fetch(base + '/api/files', { method: 'POST', headers: { cookie: owner }, body: form })).status, 403);
  assert.equal((await call('/api/files', { cookie: owner, method: 'DELETE', body: { id: contract.id } })).status, 403);

  // ---- wrong passwords never lock a demo account ----
  for (let i = 0; i < 8; i++) assert.equal((await call('/api/auth', { body: { action: 'login', email: accounts[0].email, password: 'nope' } })).status, 401);
  await signIn(accounts[0]);
  visitor = 200;
  let limited = false;
  for (let i = 0; i < 40; i++) limited ||= (await call('/api/auth', { body: { action: 'login', email: 'a@b.test', password: 'nope' } })).status === 429;
  assert.ok(limited, 'sign-in attempts are rate limited');
  visitor = 0;

  // ---- hostile or broken requests ----
  assert.equal((await call('/api/workspace')).status, 401);
  assert.equal((await call('/api/workspace', { headers: { 'oai-authenticated-user-id': '1', 'oai-authenticated-user-email': 'a@b.com' } })).status, 401);
  assert.equal((await call('/api/workspace', { cookie: owner, body: { action: 'x' }, headers: { origin: 'https://evil.test' } })).status, 403);
  // behind a hosting proxy the public host differs from the internal one
  await signIn(accounts[0], { origin: 'https://demo.example.test', 'x-forwarded-host': 'demo.example.test', 'x-forwarded-proto': 'https' });
  const secure = await call('/api/auth', { body: { action: 'login', email: accounts[0].email, password: accounts[0].password }, headers: { 'x-forwarded-proto': 'https' } });
  assert.match(secure.headers.get('set-cookie'), /Secure/);
  for (const body of ['{', 'null', '"x"', { action: 'receipt_create', projectId: all.projects[0].id, description: 'x', amount: 1, currency: 'AMD', date: '2026-13-45', method: 'cash' }]) {
    const r = await call('/api/workspace', { cookie: owner, body });
    assert.equal(r.status, 400, JSON.stringify(body) + ' ' + JSON.stringify(r.data));
  }
  assert.equal((await send(sales, { action: 'project_save' })).status, 403);
  assert.equal((await send(coordinator, { action: 'expense_save' })).status, 403);

  // ---- the main workflows still work ----
  const project = all.projects.find(p => p.status === 'active').id, today = all.expenses[0].date;
  const ok = async (cookie, body) => { const r = await send(cookie, body); assert.equal(r.status, 200, `${body.action}: ${JSON.stringify(r.data)}`); return r.data; };
  const bought = await ok(sales, { action: 'expense_save', projectId: project, description: 'Test purchase', category: 'materials', phase: 'general', currency: 'AMD', payer: 'T', method: 'cash', date: today, paid: 100, items: [{ name: 'A', shop: '', quantity: 2, price: 500 }] });
  await ok(owner, { action: 'expense_review', id: bought.id, status: 'approved' });
  await ok(owner, { action: 'expense_payment', id: bought.id, amount: 400, payer: 'T', method: 'cash', date: today });
  const quick = await ok(coordinator, { action: 'submission_create', projectId: project, kind: 'material', comment: 'Test quick', amount: 500, currency: 'AMD', payer: 'T', method: 'cash', date: today });
  await ok(owner, { action: 'submission_review', id: quick.id, decision: 'confirm', mode: 'expense', expenseId: bought.id, applyPayment: true });
  assert.equal((await get(owner)).expenses.find(e => e.id === bought.id).paid_minor, 100000);
  const created = await ok(owner, { action: 'project_save', name: 'Vandal project', client: 'x', address: '', contract: 100, budget: 50, status: 'active', start: today, end: today, managerIds: [], allocations: {} });

  // ---- the daily reset restores everything and keeps visitors signed in ----
  const handle = new DatabaseSync(path.join(dir, 'demo.sqlite'));
  handle.exec("UPDATE meta SET value='2000-01-01'");
  handle.close();
  const restored = await get(owner);
  assert.equal(restored.projects.length, 6);
  assert.ok(!restored.projects.some(p => p.id === created.id) && !restored.expenses.some(e => e.id === bought.id));
  assert.deepEqual(restored.projects.map(p => p.id).sort(), all.projects.map(p => p.id).sort());

  await call('/api/auth', { cookie: owner, body: { action: 'logout' } });
  assert.equal((await call('/api/workspace', { cookie: owner })).status, 401);
  console.log('PASS: demo sign-ins, full seed, money integrity, role privacy, demo locks, request guards, workflows and daily reset.');
} finally {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}
