export const CATEGORIES = ['materials', 'salaries', 'subcontractors', 'equipment', 'transport', 'other'] as const;
export const PHASES = ['general', 'demolition', 'rough', 'electrical', 'plumbing', 'finishing'] as const;
export const METHODS = ['cash', 'bank', 'card'] as const;
export function amountToMinor(value: unknown) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e12 || Math.abs(n * 100 - Math.round(n * 100)) > 0.0001) throw new Error('INVALID_AMOUNT');
  return Math.round(n * 100);
}
export function convertedMinor(amount: number, currency: string, rate: number) {
  if (!['AMD', 'USD'].includes(currency) || !Number.isFinite(rate) || rate <= 0 || rate > 1e6 || (currency === 'AMD' && rate !== 1)) throw new Error('INVALID_RATE');
  const result = Math.round(amount * rate);
  if (!Number.isSafeInteger(result)) throw new Error('INVALID_AMOUNT');
  return result;
}
export type RecordRow = Record<string, any>;
export function purchaseTotal(items: {quantity: number; unitMinor: number|null}[], planned=false) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) throw new Error('INVALID_ITEMS');
  let total = 0;
  for (const item of items) {
    if (!Number.isFinite(item.quantity) || item.quantity <= 0 || item.quantity > 1e9 || (item.unitMinor===null ? !planned : !Number.isSafeInteger(item.unitMinor) || item.unitMinor < 0)) throw new Error('INVALID_ITEMS');
    total += item.unitMinor===null ? 0 : Math.round(item.quantity * item.unitMinor);
  }
  if (!Number.isSafeInteger(total) || (!planned && total <= 0) || total > 1e14) throw new Error('INVALID_AMOUNT');
  return total;
}
export const SUBMISSION_KINDS = ['salary', 'material'] as const;
// Fixed-amount salary agreement: accepted work is the cost, installments settle it. A payment never adds cost.
export function agreementTotals(agreement: RecordRow, payments: RecordRow[]) {
  const paid = payments.filter(p=>p.agreement_id === agreement.id).reduce((s,p)=>s + p.amount_minor, 0);
  return {agreed:agreement.agreed_minor, accepted:agreement.accepted_minor, paid, payable:Math.max(0, agreement.accepted_minor - paid), advance:Math.max(0, paid - agreement.accepted_minor), unpaidAgreed:agreement.agreed_minor - paid, notAccepted:agreement.agreed_minor - agreement.accepted_minor};
}
// Payments made from another project's money. The cost stays on its own project; the lending project's funding drops and the borrowing project owes it back.
export function fundingFlows(expensePayments: RecordRow[], expenses: RecordRow[], salaryPayments: RecordRow[], agreements: RecordRow[]) {
  const expenseById = new Map(expenses.map(e=>[e.id, e])), agreementById = new Map(agreements.map(a=>[a.id, a])), flows: {from:string; to:string; amd:number; date:string; title:string; id:string}[] = [];
  for (const x of expensePayments) { const e = expenseById.get(x.expense_id); if (e && x.fund_project_id && x.fund_project_id !== e.project_id) flows.push({from:x.fund_project_id, to:e.project_id, amd:convertedMinor(x.amount_minor, e.currency, e.rate), date:x.date, title:e.description, id:x.id}); }
  for (const x of salaryPayments) { const a = agreementById.get(x.agreement_id); if (a && x.fund_project_id && x.fund_project_id !== a.project_id) flows.push({from:x.fund_project_id, to:a.project_id, amd:convertedMinor(x.amount_minor, a.currency, a.rate), date:x.date, title:a.task, id:x.id}); }
  return flows;
}
// Who owes whom between projects, netted per pair. Positive amount: `debtor` owes `creditor`.
export function projectLoans(flows: {from:string; to:string; amd:number}[]) {
  const net = new Map<string, number>();
  for (const f of flows) { const [a, b] = f.from < f.to ? [f.from, f.to] : [f.to, f.from]; net.set(a + '|' + b, (net.get(a + '|' + b) || 0) + (f.from === a ? f.amd : -f.amd)); }
  return [...net.entries()].map(([k, v]) => { const [a, b] = k.split('|'); return v >= 0 ? {creditor:a, debtor:b, amd:v} : {creditor:b, debtor:a, amd:-v}; }).filter(l=>l.amd > 0);
}
export function financials(project: RecordRow, expenses: RecordRow[], receipts: RecordRow[], agreements: RecordRow[] = [], salaryPayments: RecordRow[] = [], expensePayments: RecordRow[] = []) {
  const es = expenses.filter(e=> e.project_id === project.id), rs = receipts.filter(r=> r.project_id === project.id), ags = agreements.filter(a=> a.project_id === project.id);
  let salaryAccepted = 0, salaryPaid = 0, salaryPayable = 0, salaryCommitted = 0;
  for (const a of ags) { const t = agreementTotals(a, salaryPayments); salaryAccepted += convertedMinor(t.accepted, a.currency, a.rate); salaryPaid += convertedMinor(t.paid, a.currency, a.rate); salaryPayable += convertedMinor(t.payable, a.currency, a.rate); salaryCommitted += convertedMinor(t.notAccepted, a.currency, a.rate); }
  const approved = es.filter(e=>e.status === 'approved').reduce((s,e)=>s + e.amd_minor, 0) + salaryAccepted;
  const pending = es.filter(e=>e.status === 'pending').reduce((s,e)=>s + e.amd_minor, 0);
  // Paid purchases affect funding even while awaiting review or after rejection.
  const paid = es.reduce((s,e)=>s + convertedMinor(e.paid_minor, e.currency, e.rate), 0) + salaryPaid;
  const received = rs.filter(r=>r.status === 'confirmed').reduce((s,r)=>s + r.amd_minor, 0);
  const flows = fundingFlows(expensePayments, expenses, salaryPayments, agreements), lent = flows.filter(f=>f.from === project.id).reduce((s,f)=>s + f.amd, 0), borrowed = flows.filter(f=>f.to === project.id).reduce((s,f)=>s + f.amd, 0);
  const outstanding = es.filter(e=>e.status === 'approved').reduce((s,e)=>s + convertedMinor(e.amount_minor-e.paid_minor,e.currency,e.rate),0) + salaryPayable;
  // Profit follows the cost, never whose money paid it: cash profit = client money received minus approved costs; expected profit = full agreed amount minus approved costs. Before tax.
  return {approved,pending,paid,received,outstanding,remaining:project.budget_minor-approved,funding:received-paid+borrowed-lent,clientDue:project.contract_minor-received,salaryAccepted,salaryPaid,salaryCommitted,lent,borrowed,profit:received-approved,expectedProfit:project.contract_minor-approved};
}
export const personKey = (name: unknown) => String(name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
// Money per person: company cash handed over, handed back, and what the person paid for purchases and salaries (all in AMD).
// balance > 0: the person still holds company money. balance < 0: the company owes the person.
export function payerLedger(expensePayments: RecordRow[], expenses: RecordRow[], salaryPayments: RecordRow[], agreements: RecordRow[], transfers: RecordRow[]) {
  const people = new Map<string, {key:string; name:string; given:number; returned:number; spent:number; balance:number; moves:RecordRow[]}>();
  const get = (name: string) => { const key = personKey(name); let p = people.get(key); if (!p) { p = {key, name: String(name).trim(), given:0, returned:0, spent:0, balance:0, moves:[]}; people.set(key, p); } return p; };
  const expenseById = new Map(expenses.map(e=>[e.id, e])), agreementById = new Map(agreements.map(a=>[a.id, a]));
  for (const t of transfers) { const p = get(t.person); if (t.kind === 'given') p.given += t.amount_minor; else p.returned += t.amount_minor; p.moves.push({id:t.id, type:t.kind, date:t.date, amd:t.amount_minor, method:t.method, title:t.note, transferId:t.id}); }
  for (const x of expensePayments) { const e = expenseById.get(x.expense_id); if (!e || !personKey(x.payer)) continue; const amd = convertedMinor(x.amount_minor, e.currency, e.rate), p = get(x.payer); p.spent += amd; p.moves.push({id:x.id, type:'purchase', date:x.date, amd, method:x.method, title:e.description, projectId:e.project_id, expenseId:e.id}); }
  for (const x of salaryPayments) { const a = agreementById.get(x.agreement_id); if (!a || !personKey(x.payer)) continue; const amd = convertedMinor(x.amount_minor, a.currency, a.rate), p = get(x.payer); p.spent += amd; p.moves.push({id:x.id, type:'salary', date:x.date, amd, method:x.method, title:a.task, projectId:a.project_id, agreementId:a.id}); }
  for (const p of people.values()) { p.balance = p.given - p.returned - p.spent; p.moves.sort((a,b)=>b.date.localeCompare(a.date)); }
  return [...people.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
// Expected client instalments against confirmed client money, oldest due date first.
export function scheduleStatus(schedule: RecordRow[], receivedMinor: number, today: string) {
  let left = Math.max(0, receivedMinor);
  return [...schedule].sort((a,b)=>a.due_date.localeCompare(b.due_date) || a.created_at.localeCompare(b.created_at)).map((s): RecordRow=>{
    const covered = Math.min(left, s.amount_minor); left -= covered;
    const state = covered >= s.amount_minor ? 'paid' : s.due_date < today ? 'overdue' : covered > 0 ? 'partial' : 'upcoming';
    return {...s, covered, due: s.amount_minor - covered, state};
  });
}
// Budget use per category. level: 'over' at 100% and above, 'near' from 80%, otherwise 'ok'. A cost with no budget counts as 'over'.
export function budgetLines(project: RecordRow, allocations: RecordRow[], expenses: RecordRow[], salaryAccepted = 0) {
  return CATEGORIES.map(category=>{
    const budget = allocations.find(a=>a.project_id === project.id && a.category === category)?.amount_minor || 0;
    const es = expenses.filter(e=>e.project_id === project.id && e.category === category);
    const actual = es.filter(e=>e.status === 'approved').reduce((s,e)=>s + e.amd_minor, 0) + (category === 'salaries' ? salaryAccepted : 0);
    const pending = es.filter(e=>e.status === 'pending').reduce((s,e)=>s + e.amd_minor, 0);
    const ratio = budget > 0 ? actual / budget : actual > 0 ? Infinity : 0;
    return {category, budget, actual, pending, remaining: budget - actual, ratio, level: ratio >= 1 ? 'over' : ratio >= .8 ? 'near' : 'ok'};
  });
}
const dayGap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
// Help for reviewing a quick payment: likely repeats of the same payment, and the purchase or salary agreement it probably belongs to.
export function submissionHints(x: RecordRow, submissions: RecordRow[], expenses: RecordRow[], agreements: RecordRow[], salaryPayments: RecordRow[], workers: RecordRow[]) {
  const duplicates = submissions.filter(s=>s.id !== x.id && s.status !== 'removed' && s.project_id === x.project_id && s.amount_minor === x.amount_minor && s.currency === x.currency && dayGap(s.date, x.date) <= 1);
  const expenseMatches = expenses.filter(e=>e.project_id === x.project_id && ['pending','approved'].includes(e.status) && e.currency === x.currency && dayGap(e.date, x.date) <= 14 && (e.amount_minor === x.amount_minor || e.amount_minor - e.paid_minor === x.amount_minor))
    .sort((a,b)=>dayGap(a.date, x.date) - dayGap(b.date, x.date));
  const text = personKey(x.comment);
  const agreementMatches = x.kind !== 'salary' ? [] : agreements.filter(g=>g.project_id === x.project_id && g.currency === x.currency && agreementTotals(g, salaryPayments).unpaidAgreed >= x.amount_minor)
    .map(g=>{ const name = personKey(workers.find(w=>w.id === g.worker_id)?.name), t = agreementTotals(g, salaryPayments); let score = 0; if (name && name.split(' ').some(part=>part.length > 2 && text.includes(part))) score += 2; if (t.payable === x.amount_minor || t.unpaidAgreed === x.amount_minor) score += 1; return {g, score}; })
    .filter(m=>m.score > 0).sort((a,b)=>b.score - a.score).map(m=>m.g);
  return {duplicates, expenseMatches, agreementMatches};
}
// Price history per material from priced purchase rows (AMD per unit). Planned purchases are estimates and are left out.
export function priceHistory(items: RecordRow[], expenses: RecordRow[]) {
  const expenseById = new Map(expenses.map(e=>[e.id, e])), groups = new Map<string, RecordRow>();
  for (const i of items) {
    const e = expenseById.get(i.expense_id); if (!e || e.status === 'planned' || e.status === 'rejected' || i.unit_minor === null || e.category !== 'materials') continue;
    const key = [i.name, i.manufacturer, i.unit].map(personKey).join('|'), amd = convertedMinor(i.unit_minor, e.currency, e.rate), row = {amd, date: e.date, shop: i.shop, projectId: e.project_id, expenseId: e.id, quantity: i.quantity};
    let g = groups.get(key); if (!g) { g = {key, name: i.name, materialType: i.material_type || '', manufacturer: i.manufacturer || '', unit: i.unit || '', rows: []}; groups.set(key, g); }
    if (!g.materialType && i.material_type) g.materialType = i.material_type; g.rows.push(row);
  }
  return [...groups.values()].map((g): RecordRow=>{ const rows = g.rows.sort((a: RecordRow, b: RecordRow)=>b.date.localeCompare(a.date)); const best = rows.reduce((m: RecordRow, r: RecordRow)=>r.amd < m.amd ? r : m, rows[0]); return {...g, rows, last: rows[0], best, count: rows.length}; }).sort((a,b)=>a.name.localeCompare(b.name));
}
// What is still owed to suppliers (approved, not fully paid) and to workers (accepted work not yet paid), in AMD.
export function supplierDebts(expenses: RecordRow[]) {
  const groups = new Map<string, {key:string; name:string; owed:number; rows:RecordRow[]}>();
  for (const e of expenses) { if (e.status !== 'approved' || e.category === 'salaries' || e.paid_minor >= e.amount_minor) continue; const name = e.supplier || '', key = personKey(name); let g = groups.get(key); if (!g) { g = {key, name, owed:0, rows:[]}; groups.set(key, g); } const amd = convertedMinor(e.amount_minor - e.paid_minor, e.currency, e.rate); g.owed += amd; g.rows.push({...e, owed_amd: amd}); }
  return [...groups.values()].sort((a,b)=>b.owed - a.owed);
}
export function workerDebts(agreements: RecordRow[], salaryPayments: RecordRow[], workers: RecordRow[]) {
  const groups = new Map<string, RecordRow>();
  for (const g of agreements) { const t = agreementTotals(g, salaryPayments), amd = (n: number)=>convertedMinor(n, g.currency, g.rate); let w = groups.get(g.worker_id); if (!w) { const person = workers.find(x=>x.id === g.worker_id); w = {id: g.worker_id, name: person?.name || '—', trade: person?.trade || '', agreed:0, accepted:0, paid:0, payable:0, advance:0, rows:[]}; groups.set(g.worker_id, w); } w.agreed += amd(t.agreed); w.accepted += amd(t.accepted); w.paid += amd(t.paid); w.payable += amd(t.payable); w.advance += amd(t.advance); w.rows.push(g); }
  return [...groups.values()].sort((a,b)=>b.payable - a.payable || a.name.localeCompare(b.name));
}
