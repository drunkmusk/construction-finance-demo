import {readFileSync} from 'node:fs';
import ts from 'typescript';
import assert from 'node:assert/strict';
const js=ts.transpileModule(readFileSync(new URL('../app/domain.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {purchaseTotal,amountToMinor,convertedMinor,financials,agreementTotals,payerLedger,scheduleStatus,budgetLines,submissionHints,priceHistory,supplierDebts,workerDebts,fundingFlows,projectLoans}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
assert.equal(purchaseTotal([{quantity:80,unitMinor:1050000},{quantity:20,unitMinor:700000}]),98000000);
assert.equal(purchaseTotal([{quantity:1.5,unitMinor:101}]),152);
assert.equal(purchaseTotal([{quantity:2,unitMinor:null}],true),0);
assert.throws(()=>purchaseTotal([{quantity:2,unitMinor:null}]));
assert.equal(purchaseTotal([{quantity:2,unitMinor:null},{quantity:3,unitMinor:100}],true),300);
for(const quantity of [0,-1,NaN,Infinity])assert.throws(()=>purchaseTotal([{quantity,unitMinor:100}],true));
assert.throws(()=>amountToMinor(-1));assert.throws(()=>amountToMinor(1.001));assert.equal(amountToMinor(1.23),123);
assert.equal(convertedMinor(95000,'USD',385),36575000);assert.throws(()=>convertedMinor(100,'AMD',385));
const p={id:'p',budget_minor:100000,contract_minor:150000};
const expenses=[{project_id:'p',status:'approved',amd_minor:30000,amount_minor:30000,paid_minor:10000,currency:'AMD',rate:1},{project_id:'p',status:'pending',amd_minor:20000,amount_minor:20000,paid_minor:5000,currency:'AMD',rate:1},{project_id:'p',status:'rejected',amd_minor:5000,amount_minor:5000,paid_minor:5000,currency:'AMD',rate:1},{project_id:'p',status:'planned',amd_minor:40000,amount_minor:40000,paid_minor:0,currency:'AMD',rate:1}];
const receipts=[{project_id:'p',status:'confirmed',amd_minor:80000},{project_id:'p',status:'pending',amd_minor:50000}];
assert.deepEqual(financials(p,expenses,receipts),{approved:30000,pending:20000,paid:20000,received:80000,outstanding:20000,remaining:70000,funding:60000,clientDue:70000,salaryAccepted:0,salaryPaid:0,salaryCommitted:0,lent:0,borrowed:0,profit:50000,expectedProfit:120000});
assert.equal(p.budget_minor,100000);assert.equal(p.contract_minor,150000);
// Fixed salary agreement: 50,000 agreed, 30,000 accepted, two installments of 10,000 and 25,000 (5,000 paid ahead of acceptance).
const ag={id:'a',project_id:'p',agreed_minor:50000,accepted_minor:30000,currency:'AMD',rate:1},pays=[{agreement_id:'a',amount_minor:10000},{agreement_id:'a',amount_minor:25000},{agreement_id:'other',amount_minor:99}];
assert.deepEqual(agreementTotals(ag,pays),{agreed:50000,accepted:30000,paid:35000,payable:0,advance:5000,unpaidAgreed:15000,notAccepted:20000});
assert.deepEqual(agreementTotals({...ag,accepted_minor:50000},pays.slice(0,1)),{agreed:50000,accepted:50000,paid:10000,payable:40000,advance:0,unpaidAgreed:40000,notAccepted:0});
// Accepted work is the cost once; installments move funding only and never add cost.
const withSalary=financials(p,expenses,receipts,[ag],pays);
assert.equal(withSalary.approved,60000);assert.equal(withSalary.paid,55000);assert.equal(withSalary.funding,25000);assert.equal(withSalary.outstanding,20000);assert.equal(withSalary.remaining,40000);assert.equal(withSalary.salaryCommitted,20000);
assert.equal(financials(p,expenses,receipts,[ag],[]).approved,financials(p,expenses,receipts,[ag],pays).approved);

// --- ledger, schedule, budget levels, hints, prices, debts ---
{
 const exps=[{id:'e1',project_id:'p',description:'Tiles',currency:'AMD',rate:1,status:'approved',amount_minor:100000,paid_minor:60000,amd_minor:100000,category:'materials',supplier:'Shop A',date:'2026-11-01'},{id:'e2',project_id:'p',description:'Paint',currency:'USD',rate:400,status:'approved',amount_minor:1000,paid_minor:1000,amd_minor:400000,category:'materials',supplier:'Shop B',date:'2026-11-02'}];
 const eps=[{expense_id:'e1',amount_minor:60000,payer:'Ann  Lee',method:'cash',date:'2026-11-01',id:'x1'},{expense_id:'e2',amount_minor:1000,payer:'ann lee',method:'cash',date:'2026-11-02',id:'x2'}];
 const L=payerLedger(eps,exps,[],[],[{id:'t1',person:'Ann Lee',kind:'given',amount_minor:500000,method:'cash',date:'2026-10-30',note:''},{id:'t2',person:'Ann Lee',kind:'returned',amount_minor:20000,method:'cash',date:'2026-11-03',note:''}]);
 assert.equal(L.length,1);assert.equal(L[0].given,500000);assert.equal(L[0].returned,20000);assert.equal(L[0].spent,60000+400000);assert.equal(L[0].balance,500000-20000-460000);
 const sched=[{id:'a',due_date:'2026-11-01',amount_minor:100,created_at:'1'},{id:'b',due_date:'2026-12-01',amount_minor:100,created_at:'2'},{id:'c',due_date:'2026-11-10',amount_minor:100,created_at:'3'}];
 assert.deepEqual(scheduleStatus(sched,150,'2026-11-20').map(x=>x.id+x.state),['apaid','coverdue','bupcoming']);
 assert.equal(scheduleStatus([sched[1]],50,'2026-11-20')[0].state,'partial');
 const lines=budgetLines({id:'p'},[{project_id:'p',category:'materials',amount_minor:1000},{project_id:'p',category:'salaries',amount_minor:1000}],[{project_id:'p',category:'materials',status:'approved',amd_minor:800},{project_id:'p',category:'salaries',status:'approved',amd_minor:1000},{project_id:'p',category:'transport',status:'approved',amd_minor:5}],0);
 assert.equal(lines.find(l=>l.category==='materials').level,'near');assert.equal(lines.find(l=>l.category==='salaries').level,'over');assert.equal(lines.find(l=>l.category==='transport').level,'over');assert.equal(lines.find(l=>l.category==='equipment').level,'ok');
 const sub={id:'s',project_id:'p',kind:'material',comment:'x',amount_minor:40000,currency:'AMD',date:'2026-11-02'};
 const h=submissionHints(sub,[{...sub,id:'s2',status:'pending',date:'2026-11-03'},{...sub,id:'s3',status:'removed'}],exps,[],[],[]);
 assert.deepEqual(h.duplicates.map(x=>x.id),['s2']);assert.deepEqual(h.expenseMatches.map(x=>x.id),['e1']);
 const items=[{expense_id:'e1',name:'Tile',manufacturer:'X',unit:'m2',unit_minor:1000,quantity:1,shop:'Shop A',material_type:''},{expense_id:'e2',name:'tile',manufacturer:'x',unit:'M2',unit_minor:2,quantity:1,shop:'Shop B',material_type:''}];
 const ph=priceHistory(items,exps);assert.equal(ph.length,1);assert.equal(ph[0].last.shop,'Shop B');assert.equal(ph[0].best.amd,800);assert.equal(ph[0].count,2);
 const sd=supplierDebts(exps);assert.equal(sd.length,1);assert.equal(sd[0].owed,40000);
 const wd=workerDebts([{id:'g',worker_id:'w',agreed_minor:1000,accepted_minor:600,currency:'AMD',rate:1}],[{agreement_id:'g',amount_minor:200}],[{id:'w',name:'W'}]);assert.equal(wd[0].payable,400);
}

// --- paying one project's cost from another project's money; profit follows the cost ---
{
 const A={id:'A',contract_minor:1000000,budget_minor:800000},B={id:'B',contract_minor:500000,budget_minor:400000};
 const ex=[{id:'a1',project_id:'A',status:'approved',currency:'AMD',rate:1,amount_minor:100000,paid_minor:100000,amd_minor:100000},{id:'b1',project_id:'B',status:'approved',currency:'AMD',rate:1,amount_minor:60000,paid_minor:60000,amd_minor:60000}];
 const rc=[{project_id:'A',status:'confirmed',amd_minor:400000},{project_id:'B',status:'confirmed',amd_minor:50000}];
 const eps=[{id:'x1',expense_id:'a1',amount_minor:100000,fund_project_id:null,date:'2026-11-01'},{id:'x2',expense_id:'b1',amount_minor:60000,fund_project_id:'A',date:'2026-11-02'}];
 const fA=financials(A,ex,rc,[],[],eps),fB=financials(B,ex,rc,[],[],eps);
 assert.equal(fA.lent,60000);assert.equal(fA.borrowed,0);assert.equal(fB.borrowed,60000);assert.equal(fB.lent,0);
 assert.equal(fA.funding,400000-100000-60000);assert.equal(fB.funding,50000-60000+60000);
 assert.equal(fA.funding+fB.funding,450000-160000);
 assert.equal(fB.approved,60000);assert.equal(fB.profit,50000-60000);assert.equal(fB.expectedProfit,500000-60000);assert.equal(fA.profit,300000);
 assert.deepEqual(financials(B,ex,rc,[],[],[]).funding,50000-60000);
 const flows=fundingFlows(eps,ex,[],[]);assert.equal(flows.length,1);
 assert.deepEqual(projectLoans(flows),[{creditor:'A',debtor:'B',amd:60000}]);
 assert.deepEqual(projectLoans([...flows,{from:'B',to:'A',amd:20000}]),[{creditor:'A',debtor:'B',amd:40000}]);
 assert.deepEqual(projectLoans([...flows,{from:'B',to:'A',amd:60000}]),[]);
}
console.log('PASS: salary agreements (cost once, installments settle), purchase rows, unknown prices, decimal quantities, currency conversion, approval/payment separation, fixed budgets and client funding.');
