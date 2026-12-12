import { headers } from 'next/headers';
import demoAccounts from './demo-accounts.json';
import { database, files, type Statement } from './platform';
import { seedStatements } from './seed';
import { hashPassword, verifyPassword, dummyHash, passwordProblem, sha256Hex } from './password';
import { CATEGORIES, METHODS, PHASES, SUBMISSION_KINDS, amountToMinor, convertedMinor, purchaseTotal, type RecordRow } from './domain';

export class ApiError extends Error { constructor(public code:string, public status=400){super(code);} }
export const db = () => database;
export const bucket = () => files;
// The public demo switches off account management and uploads. Set DEMO_LOCKED=false to try them on your own machine.
export const locked = () => process.env.DEMO_LOCKED !== 'false';
function notInDemo(){ if(locked()) throw new ApiError('DEMO_LOCKED',403); }
export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export function str(value:unknown, max=200, optional=false){ if(typeof value!=='string' || value.trim().length>max || (!optional && !value.trim())) throw new ApiError('INVALID_FIELDS'); return value.trim(); }
export function choice(value:unknown, values:readonly string[]){ if(typeof value!=='string'||!values.includes(value)) throw new ApiError('INVALID_FIELDS'); return value; }
export function date(value:unknown){ const s=str(value,10); const d=new Date(s); if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==s) throw new ApiError('INVALID_DATE'); return s; }
export async function rows(table:string){ return (await db().prepare(`SELECT * FROM ${table}`).all<RecordRow>()).results; }
const SESSION_COOKIE='demo_session',SESSION_DAYS=2;
async function sessionToken(){const raw=(await headers()).get('cookie')||'';for(const part of raw.split(';')){const [k,...v]=part.trim().split('=');if(k===SESSION_COOKIE)return v.join('=');}return '';}
async function sessionMember():Promise<RecordRow|null>{const token=await sessionToken();if(token.length<32||token.length>128)return null;return db().prepare('SELECT m.* FROM sessions s JOIN members m ON m.id=s.member_id WHERE s.id=? AND s.expires_at>?').bind(await sha256Hex(token),now()).first<RecordRow>();}
const DEMO_EMAILS = demoAccounts.map(account => account.email);
const demoDay = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yerevan'}).format(new Date());
const MAX_EVENTS = 1500;

// Restores the invented data once a day (Yerevan time), on first start, or when visitors have added too much.
let resetting: Promise<void> | null = null;
export async function ensureDemo() {
  const meta = await db().prepare('SELECT value FROM meta WHERE key=?').bind('seeded_day').first<RecordRow>();
  const size = (await db().prepare('SELECT COUNT(*) AS n FROM events').first<RecordRow>())!.n;
  if (meta?.value === demoDay() && size < MAX_EVENTS) return;
  await (resetting ??= resetDemo().finally(() => { resetting = null; }));
}
export async function resetDemo() {
  const day = demoDay();
  const hashes = await Promise.all(demoAccounts.map(account => hashPassword(account.password)));
  await files.clear();
  await db().batch(seedStatements(db(), day, demoAccounts, hashes));
}

// Email + password sign-in. The three public demo accounts never lock, so one visitor cannot keep others out.
export async function login(b:RecordRow){
  const email=str(b.email,254).toLowerCase(),password=typeof b.password==='string'?b.password:'';if(!password||password.length>200)throw new ApiError('INVALID_CREDENTIALS',401);
  await ensureDemo();
  const lockable=!DEMO_EMAILS.includes(email);
  const att=await db().prepare('SELECT * FROM login_attempts WHERE email=?').bind(email).first<RecordRow>(),fresh=att&&Date.now()-Date.parse(att.first_at)<15*60*1000;
  if(lockable&&att&&fresh&&att.fails>=5)throw new ApiError('TOO_MANY_ATTEMPTS',429);
  const m=await db().prepare('SELECT * FROM members WHERE email=?').bind(email).first<RecordRow>(),ok=await verifyPassword(password,m?.password_hash||await dummyHash())&&!!m?.password_hash;
  if(!ok){if(lockable)await db().prepare('INSERT INTO login_attempts (email,fails,first_at) VALUES (?,1,?) ON CONFLICT(email) DO UPDATE SET fails=CASE WHEN ?=1 THEN fails+1 ELSE 1 END,first_at=CASE WHEN ?=1 THEN first_at ELSE excluded.first_at END').bind(email,now(),fresh?1:0,fresh?1:0).run();throw new ApiError('INVALID_CREDENTIALS',401);}
  return startSession(m!.id, email);
}
async function startSession(memberId: string, loginEmail: string) {
  const raw=crypto.getRandomValues(new Uint8Array(32)),token=[...raw].map(x=>x.toString(16).padStart(2,'0')).join(''),expires=new Date(Date.now()+SESSION_DAYS*864e5).toISOString();
  await db().batch([
    db().prepare('DELETE FROM sessions WHERE expires_at<?').bind(now()),
    db().prepare('INSERT INTO sessions (id,member_id,expires_at,created_at) VALUES (?,?,?,?)').bind(await sha256Hex(token),memberId,expires,now()),
    db().prepare('DELETE FROM login_attempts WHERE email=?').bind(loginEmail),
  ]);
  return {token,maxAge:SESSION_DAYS*86400};
}
export async function logout(){const token=await sessionToken();if(token)await db().prepare('DELETE FROM sessions WHERE id=?').bind(await sha256Hex(token)).run();return {};}
export async function actor(){
  await ensureDemo();
  const session=await sessionMember();if(session)return session;
  throw new ApiError('SIGN_IN_REQUIRED',401);
}
export function onlyOwner(a:RecordRow){if(a.role!=='c_level') throw new ApiError('ACCESS_DENIED',403);}
export function canSee(a:RecordRow,p:RecordRow){ return a.role==='c_level'||JSON.parse(p.manager_ids).includes(a.id); }
export async function project(a:RecordRow,id:unknown){const p=await db().prepare('SELECT * FROM projects WHERE id=?').bind(str(id)).first<RecordRow>(); if(!p||!canSee(a,p)) throw new ApiError('ACCESS_DENIED',403); return p;}
export function event(a:RecordRow, projectId:string|null, entityId:string, action:string, detail:unknown={}){
  return db().prepare('INSERT INTO events (id,project_id,entity_id,actor,action,detail,created_at) VALUES (?,?,?,?,?,?,?)').bind(uid(),projectId,entityId,a.name,action,JSON.stringify(detail),now());
}
// Behind a hosting proxy req.url holds the internal address, so compare with the public host header.
export function originCheck(req:Request){
  const origin=req.headers.get('origin');if(!origin)return;
  const host=req.headers.get('x-forwarded-host')||req.headers.get('host')||new URL(req.url).host;
  let from='';try{from=new URL(origin).host}catch{}
  if(from!==host) throw new ApiError('ACCESS_DENIED',403);
}
// Simple per-visitor limit, kept in memory (the demo runs as one instance).
const hits=new Map<string,{n:number;until:number}>();
export function rateLimit(req:Request,bucketName:string,max:number,seconds:number){
  const ip=req.headers.get('x-real-ip')||req.headers.get('x-forwarded-for')?.split(',').pop()?.trim()||'local',key=`${bucketName}:${ip}`,t=Date.now();
  if(hits.size>5000)for(const [k,v] of hits)if(v.until<t)hits.delete(k);
  const hit=hits.get(key);
  if(!hit||hit.until<t){hits.set(key,{n:1,until:t+seconds*1000});return;}
  if(++hit.n>max)throw new ApiError('RATE_LIMITED',429);
}
export async function jsonBody(req:Request,max:number):Promise<RecordRow>{
  if(Number(req.headers.get('content-length')||0)>max)throw new ApiError('TOO_LARGE',413);
  const text=await req.text();if(text.length>max)throw new ApiError('TOO_LARGE',413);
  let body:unknown;try{body=JSON.parse(text)}catch{throw new ApiError('INVALID_FIELDS')}
  if(!body||typeof body!=='object')throw new ApiError('INVALID_FIELDS');return body as RecordRow;
}
export function errorResponse(error:unknown){ const e=error as Error; const code=e instanceof ApiError?e.code:['INVALID_AMOUNT','INVALID_RATE','INVALID_ITEMS'].includes(e.message)?e.message:'SERVER_ERROR'; if(code==='SERVER_ERROR') console.error('API error',e);return Response.json({error:code},{status:e instanceof ApiError?e.status:code==='SERVER_ERROR'?500:400,headers:{'Cache-Control':'no-store'}}); }

const paymentRow=(expenseId:string,projectId:string,amount:number,payer:string,method:string,dt:string,initial:number,submissionId:string|null,by:string,guard='',binds:unknown[]=[],fund:string|null=null)=>db().prepare(`INSERT INTO expense_payments (id,expense_id,project_id,amount_minor,payer,method,date,initial,submission_id,created_by,created_at,fund_project_id) SELECT ?,?,?,?,?,?,?,?,?,?,?,?${guard?` WHERE ${guard}`:''}`).bind(uid(),expenseId,projectId,amount,payer,method,dt,initial,submissionId,by,now(),fund,...binds);
// Which project's money paid. Empty or the project itself means its own funds. Another project must be one the member can see.
async function fundOf(a:RecordRow,value:unknown,own:string):Promise<string|null>{if(a.role!=='c_level')return null;if(value===undefined||value===null||value===''||value===own)return null;return (await project(a,value)).id;}
// Quick payment capture shared by the website form and the Telegram bot. Nothing counts financially until leadership confirms it.
export async function createSubmission(a:RecordRow,b:RecordRow,source:string,sourceRef:string|null){
  const p=await project(a,b.projectId), id=uid(), kind=choice(b.kind,SUBMISSION_KINDS), comment=str(b.comment,500), amount=amountToMinor(b.amount); if(amount<=0)throw new ApiError('INVALID_AMOUNT');
  const currency=choice(b.currency,['AMD','USD']), rate=currency==='AMD'?1:Number(b.rate); convertedMinor(amount,currency,rate);
  const payer=str(b.payer), method=choice(b.method,METHODS), dt=date(b.date), fund=await fundOf(a,b.fundProjectId,p.id);
  await db().batch([db().prepare('INSERT INTO submissions (id,project_id,kind,comment,amount_minor,currency,rate,method,payer,date,source,source_ref,status,submitted_by,created_at,fund_project_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,p.id,kind,comment,amount,currency,rate,method,payer,dt,source,sourceRef,'pending',a.id,now(),fund),event(a,p.id,id,'submission_created',{kind,description:comment,amount,currency,payer,method,source,fund})]);return {id};
}
export async function storeFile(a:RecordRow,f:FormData){
  notInDemo();
  const p=await project(a,f.get('projectId')),file=f.get('file'),expenseId=f.get('expenseId')?str(f.get('expenseId')):null,submissionId=f.get('submissionId')?str(f.get('submissionId')):null,kind=choice(f.get('kind'),['contract','photo','receipt','other']);
  if(!(file instanceof File)||!file.size||file.size>10*1024*1024)throw new ApiError('FILE_TOO_LARGE');
  const allowed=['application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
  if(!allowed.includes(file.type))throw new ApiError('FILE_TYPE');
  if(expenseId&&!await db().prepare('SELECT id FROM expenses WHERE id=? AND project_id=?').bind(expenseId,p.id).first())throw new ApiError('NOT_FOUND',404);
  if(a.role!=='c_level'){if(kind==='contract'||(!submissionId&&!expenseId))throw new ApiError('ACCESS_DENIED',403);if(expenseId&&!await db().prepare('SELECT id FROM expenses WHERE id=? AND created_by=?').bind(expenseId,a.id).first())throw new ApiError('ACCESS_DENIED',403);}
  if(submissionId){const sub=await db().prepare('SELECT * FROM submissions WHERE id=? AND project_id=?').bind(submissionId,p.id).first<RecordRow>();if(!sub)throw new ApiError('NOT_FOUND',404);if(sub.status!=='pending'||(a.role!=='c_level'&&sub.submitted_by!==a.id))throw new ApiError('ACCESS_DENIED',403);}
  const id=uid(),key=`projects/${p.id}/${id}`,name=file.name.replace(/[\r\n\x00-\x1f]/g,'').slice(0,200);
  await bucket().put(key,await file.arrayBuffer());
  try{await db().batch([db().prepare('INSERT INTO documents (id,project_id,expense_id,name,mime,size,kind,object_key,created_by,created_at,submission_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(id,p.id,expenseId,name,file.type,file.size,kind,key,a.id,now(),submissionId),event(a,p.id,id,'file_uploaded',{name,kind,expenseId})]);}catch(e){await bucket().delete(key);throw e;}
  return {id};
}

const publicMember=(m:RecordRow)=>{const {password_hash,user_id,...rest}=m;return {...rest,has_password:!!password_hash,fixed_demo_password:locked()&&DEMO_EMAILS.includes(m.email)};};
export async function snapshot(a:RecordRow){
  const owner=a.role==='c_level',all=(await rows('projects')).filter(p=>canSee(a,p));
  // Only leadership sees money. Sales managers and coordinators get project names and their own entries, never budgets, totals, other people's records or payment history.
  const ps:RecordRow[]=owner?all:all.map(p=>({...p,contract_minor:0,budget_minor:0,manager_ids:'[]'})),pids=new Set(ps.map(p=>p.id));
  const es=(await rows('expenses')).filter(e=>pids.has(e.project_id)&&(owner||e.created_by===a.id)),eids=new Set(es.map(e=>e.id));
  const submissions=(await rows('submissions')).filter(r=>pids.has(r.project_id)&&(owner||r.submitted_by===a.id)),items=(await rows('purchase_items')).filter(i=>eids.has(i.expense_id));
  const events=(await db().prepare('SELECT * FROM events ORDER BY created_at DESC LIMIT 600').all<RecordRow>()).results;
  if(!owner){
    const own=new Set([...eids,...submissions.map(x=>x.id)]),docs=(await rows('documents')).filter(d=>pids.has(d.project_id)&&d.created_by===a.id).map(({object_key,...d})=>d),sales=a.role==='manager';
    return {locked:locked(),actor:publicMember(a),projects:ps,expenses:es,items,receipts:[],documents:docs,allocations:[],events:events.filter(e=>own.has(e.entity_id)),members:[publicMember(a)],companies:sales?await rows('companies'):[],contacts:sales?await rows('contacts'):[],workers:[],projectWorkers:[],submissions,agreements:[],salaryPayments:[],expensePayments:[],schedule:[],transfers:[]};
  }
  const assignments=(await rows('project_workers')).filter(w=>pids.has(w.project_id)),agreements=(await rows('salary_agreements')).filter(g=>pids.has(g.project_id));
  return {locked:locked(),actor:publicMember(a),projects:ps,expenses:es,items,receipts:(await rows('receipts')).filter(r=>pids.has(r.project_id)),documents:(await rows('documents')).filter(d=>pids.has(d.project_id)).map(({object_key,...d})=>d),
    allocations:(await rows('allocations')).filter(r=>pids.has(r.project_id)),events:events.filter(e=>e.project_id?pids.has(e.project_id):true),members:(await rows('members')).map(publicMember),companies:await rows('companies'),contacts:await rows('contacts'),
    workers:await rows('workers'),projectWorkers:assignments,submissions,agreements,salaryPayments:(await rows('salary_payments')).filter(r=>pids.has(r.project_id)),
    expensePayments:(await rows('expense_payments')).filter(r=>pids.has(r.project_id)),schedule:(await rows('payment_schedule')).filter(r=>pids.has(r.project_id)),transfers:await rows('transfers')};
}

export async function mutate(a:RecordRow,b:RecordRow){
  if(b.action==='project_save'){
    onlyOwner(a); const id=b.id?str(b.id):uid(), old=b.id?await project(a,b.id):null;
    const name=str(b.name), client=str(b.client), address=str(b.address,300,true), contract=amountToMinor(b.contract), budget=amountToMinor(b.budget);
    if(contract<=0||budget<=0) throw new ApiError('INVALID_AMOUNT');
    const status=choice(b.status,['active','on_hold','completed']), start=date(b.start), end=date(b.end); if(end<start) throw new ApiError('INVALID_DATE');
    const mids=Array.isArray(b.managerIds)?b.managerIds:[]; const valid=new Set((await rows('members')).filter(m=>m.role==='manager'||m.role==='coordinator').map(m=>m.id)); if(mids.some((m:unknown)=>!valid.has(m)))throw new ApiError('INVALID_FIELDS');
    const values=CATEGORIES.map(c=>({category:c,amount:amountToMinor(b.allocations?.[c]||0)})); if(values.reduce((s,v)=>s+v.amount,0)>budget)throw new ApiError('ALLOCATION_EXCEEDS_BUDGET');
    const changes:Statement[]=[];
    if(old) changes.push(db().prepare('UPDATE projects SET name=?,client=?,address=?,contract_minor=?,budget_minor=?,status=?,manager_ids=?,start_date=?,end_date=? WHERE id=?').bind(name,client,address,contract,budget,status,JSON.stringify(mids),start,end,id));
    else changes.push(db().prepare('INSERT INTO projects (id,name,client,address,contract_minor,budget_minor,status,manager_ids,start_date,end_date,demo,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,name,client,address,contract,budget,status,JSON.stringify(mids),start,end,0,now()));
    changes.push(db().prepare('DELETE FROM allocations WHERE project_id=?').bind(id));
    for(const v of values)changes.push(db().prepare('INSERT INTO allocations (id,project_id,category,amount_minor) VALUES (?,?,?,?)').bind(uid(),id,v.category,v.amount));
    changes.push(event(a,id,id,old?'project_updated':'project_created',{before:old,after:{name,client,contract,budget,allocations:values}})); await db().batch(changes); return {id};
  }
  if(b.action==='expense_save'){
    if(a.role==='coordinator')throw new ApiError('ACCESS_DENIED',403);
    const p=await project(a,b.projectId), id=b.id?str(b.id):uid();
    const old=b.id?await db().prepare('SELECT * FROM expenses WHERE id=? AND project_id=?').bind(id,p.id).first<RecordRow>():null;
    if(b.id && (!old || !['planned','pending','rejected'].includes(old.status) || (a.role!=='c_level'&&old.created_by!==a.id)))throw new ApiError('ACCESS_DENIED',403);
    const description=str(b.description), category=choice(b.category,CATEGORIES), phase=choice(b.phase,PHASES);
    if(!Array.isArray(b.items)||b.items.length<1||b.items.length>100)throw new ApiError('INVALID_ITEMS');
    const planned=b.planned===true; if(planned && old && old.status!=='planned')throw new ApiError('INVALID_FIELDS');
    const knownCompanies=new Set((await rows('companies')).map(c=>c.id));
    const items=b.items.map((i:RecordRow)=>{const companyId=i.companyId?str(i.companyId):null;if(companyId&&!knownCompanies.has(companyId))throw new ApiError('INVALID_FIELDS');return {name:str(i.name),shop:str(i.shop,200,true),materialType:str(i.materialType||'',100,true),manufacturer:str(i.manufacturer||'',100,true),unit:str(i.unit||'',20,true),companyId,quantity:Number(i.quantity),unitMinor:i.price===''||i.price===null?null:amountToMinor(i.price)};});
    const amount=purchaseTotal(items,planned), currency=choice(b.currency,['AMD','USD']), rate=currency==='AMD'?1:Number(b.rate), amd=convertedMinor(amount,currency,rate);
    const paid=planned?0:old&&old.status!=='planned'?old.paid_minor:amountToMinor(b.paid||0); if(paid>amount)throw new ApiError('PAYMENT_EXCEEDS_TOTAL');
    // Once money is recorded, its currency and conversion rate stay fixed for consistent history.
    if(old&&old.paid_minor>0&&(old.currency!==currency||old.rate!==rate))throw new ApiError('PAID_CURRENCY_LOCKED');
    const fund=await fundOf(a,b.fundProjectId,p.id), payer=str(b.payer), method=choice(b.method,METHODS), dt=date(b.date), note=str(b.note||'',1000,true), invoiceRef=str(b.invoiceRef||'',100,true), supplier=[...new Set(items.map((i:RecordRow)=>i.shop).filter(Boolean))].join(', ').slice(0,600);
    const changes:Statement[]=[];
    if(old)changes.push(db().prepare('UPDATE expenses SET description=?,supplier=?,category=?,phase=?,amount_minor=?,currency=?,rate=?,amd_minor=?,paid_minor=?,method=?,payer=?,date=?,status=?,note=?,invoice_ref=? WHERE id=?').bind(description,supplier,category,phase,amount,currency,rate,amd,paid,method,payer,dt,planned?'planned':'pending',note,invoiceRef,id));
    else changes.push(db().prepare('INSERT INTO expenses (id,project_id,description,supplier,category,phase,amount_minor,currency,rate,amd_minor,paid_minor,method,payer,date,status,note,created_by,created_at,invoice_ref) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,p.id,description,supplier,category,phase,amount,currency,rate,amd,paid,method,payer,dt,planned?'planned':'pending',note,a.id,now(),invoiceRef));
    if(old) changes.push(db().prepare('DELETE FROM purchase_items WHERE expense_id=?').bind(id));
    items.forEach((i:RecordRow,n:number)=>changes.push(db().prepare('INSERT INTO purchase_items (id,expense_id,name,shop,company_id,quantity,unit_minor,total_minor,position,material_type,manufacturer,unit) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(uid(),id,i.name,i.shop,i.companyId,i.quantity,i.unitMinor,i.unitMinor===null?null:Math.round(i.quantity*i.unitMinor),n,i.materialType,i.manufacturer,i.unit)));
    // Payment rows mirror paid_minor: the first payment is written when the purchase is submitted, and follows later corrections of payer, method and date.
    if(!planned&&(!old||old.status==='planned')&&paid>0)changes.push(paymentRow(id,p.id,paid,payer,method,dt,1,null,a.id,'',[],fund));
    else if(old&&old.status!=='planned')changes.push(a.role==='c_level'?db().prepare('UPDATE expense_payments SET payer=?,method=?,date=?,fund_project_id=? WHERE expense_id=? AND initial=1').bind(payer,method,dt,fund,id):db().prepare('UPDATE expense_payments SET payer=?,method=?,date=? WHERE expense_id=? AND initial=1').bind(payer,method,dt,id));
    changes.push(event(a,p.id,id,planned?'purchase_planned':old?'expense_resubmitted':'expense_submitted',{description,amount,currency,paid,payer,before:old,items}));await db().batch(changes);return {id};
  }
  if(b.action==='expense_review'){
    onlyOwner(a);const e=await db().prepare('SELECT * FROM expenses WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!e)throw new ApiError('NOT_FOUND',404);await project(a,e.project_id);
    if(e.status!=='pending')throw new ApiError('ALREADY_REVIEWED',409);
    const status=choice(b.status,['approved','rejected']), reason=status==='rejected'?str(b.reason,1000):'';
    const audit=db().prepare("INSERT INTO events (id,project_id,entity_id,actor,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM expenses WHERE id=? AND status='pending')").bind(uid(),e.project_id,e.id,a.name,`expense_${status}`,JSON.stringify({reason}),now(),e.id);
    const result=await db().batch([audit,db().prepare("UPDATE expenses SET status=? WHERE id=? AND status='pending'").bind(status,e.id)]);
    if(!result[1].meta.changes)throw new ApiError('ALREADY_REVIEWED',409);return {};
  }
  if(b.action==='expense_payment'){
    onlyOwner(a);const e=await db().prepare('SELECT * FROM expenses WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!e)throw new ApiError('NOT_FOUND',404);await project(a,e.project_id);
    const amount=amountToMinor(b.amount); if(amount<=0||amount>e.amount_minor-e.paid_minor)throw new ApiError('PAYMENT_EXCEEDS_TOTAL');
    if(e.status!=='approved')throw new ApiError('APPROVAL_REQUIRED');
    const payer=str(b.payer), method=choice(b.method,METHODS), dt=date(b.date), fund=await fundOf(a,b.fundProjectId,e.project_id);
    const result=await db().batch([db().prepare('UPDATE expenses SET paid_minor=paid_minor+?,payer=?,method=? WHERE id=? AND paid_minor=? AND paid_minor+?<=amount_minor AND status=?').bind(amount,payer,method,e.id,e.paid_minor,amount,'approved'),
      paymentRow(e.id,e.project_id,amount,payer,method,dt,0,null,a.id,'(SELECT paid_minor FROM expenses WHERE id=?)=?',[e.id,e.paid_minor+amount],fund)]);
    if(!result[0].meta.changes)throw new ApiError('STALE_RECORD',409);
    await event(a,e.project_id,e.id,'expense_payment',{amount,currency:e.currency,payer,method,date:dt}).run();return {};
  }
  if(b.action==='receipt_create'){
    onlyOwner(a);const p=await project(a,b.projectId), id=uid(), amount=amountToMinor(b.amount);if(amount<=0)throw new ApiError('INVALID_AMOUNT');
    const currency=choice(b.currency,['AMD','USD']),rate=currency==='AMD'?1:Number(b.rate),amd=convertedMinor(amount,currency,rate),description=str(b.description),dt=date(b.date),method=choice(b.method,METHODS),reference=str(b.reference||'',200,true);
    await db().batch([db().prepare('INSERT INTO receipts (id,project_id,description,amount_minor,currency,rate,amd_minor,date,method,status,reference,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,p.id,description,amount,currency,rate,amd,dt,method,'pending',reference,a.id,now()),event(a,p.id,id,'receipt_submitted',{amount,currency,description})]); return {id};
  }
  if(b.action==='receipt_review'){
    onlyOwner(a);const r=await db().prepare('SELECT * FROM receipts WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!r)throw new ApiError('NOT_FOUND',404);await project(a,r.project_id);
    if(r.status!=='pending')throw new ApiError('ALREADY_REVIEWED',409);
    const status=choice(b.status,['confirmed','rejected']);
    const audit=db().prepare("INSERT INTO events (id,project_id,entity_id,actor,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM receipts WHERE id=? AND status='pending')").bind(uid(),r.project_id,r.id,a.name,`receipt_${status}`,'{}',now(),r.id);
    const result=await db().batch([audit,db().prepare("UPDATE receipts SET status=? WHERE id=? AND status='pending'").bind(status,r.id)]);if(!result[1].meta.changes)throw new ApiError('ALREADY_REVIEWED',409);return {};
  }
  if(b.action==='submission_create')return createSubmission(a,b,'web',null);
  if(b.action==='submission_review'){
    onlyOwner(a);const s=await db().prepare('SELECT * FROM submissions WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!s)throw new ApiError('NOT_FOUND',404);await project(a,s.project_id);
    if(s.status!=='pending')throw new ApiError('ALREADY_REVIEWED',409);
    const decision=choice(b.decision,['confirm','remove']), fund=b.fundProjectId===undefined?s.fund_project_id:await fundOf(a,b.fundProjectId,s.project_id), stamp=now(), pendingGuard="EXISTS (SELECT 1 FROM submissions WHERE id=? AND status='pending')", doneGuard="EXISTS (SELECT 1 FROM submissions WHERE id=? AND status<>'pending' AND reviewed_at=?)";
    // Effects run only while the submission is still pending; the status change is last among them, and audit rows are written only once it has happened.
    const audit=(entityId:string,action:string,detail:unknown)=>db().prepare(`INSERT INTO events (id,project_id,entity_id,actor,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE ${doneGuard}`).bind(uid(),s.project_id,entityId,a.name,action,JSON.stringify(detail),stamp,s.id,stamp);
    const finish=(status:string,outcome:string,reason:string,expenseId:string|null,agreementId:string|null,extra='',binds:unknown[]=[])=>db().prepare(`UPDATE submissions SET status=?,outcome=?,reason=?,expense_id=?,agreement_id=?,reviewed_by=?,reviewed_at=? WHERE id=? AND status='pending'${extra}`).bind(status,outcome,reason,expenseId,agreementId,a.id,stamp,s.id,...binds);
    const attach=(expenseId:string)=>db().prepare(`UPDATE documents SET expense_id=? WHERE submission_id=? AND ${doneGuard}`).bind(expenseId,s.id,s.id,stamp);
    const changes:Statement[]=[];let done:Statement;
    if(decision==='remove'){
      // Removal keeps the submission, the reviewer and the reason. A pending submission never entered any total, so nothing is reversed.
      const reason=str(b.reason,1000);done=finish('removed','',reason,null,null);changes.push(done,audit(s.id,'submission_removed',{reason}));
    }else{
      const mode=choice(b.mode,['new','expense','agreement']), payment={amount:s.amount_minor,currency:s.currency,payer:s.payer,method:s.method,date:s.date};
      if(mode==='new'){
        const rate=s.currency==='AMD'?1:Number(s.rate??b.rate), amd=convertedMinor(s.amount_minor,s.currency,rate), eid=uid(), title=s.comment.slice(0,200);
        const category=choice(b.category||(s.kind==='salary'?'salaries':'materials'),CATEGORIES), phase=choice(b.phase||'general',PHASES);
        changes.push(db().prepare(`INSERT INTO expenses (id,project_id,description,supplier,category,phase,amount_minor,currency,rate,amd_minor,paid_minor,method,payer,date,status,note,created_by,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${pendingGuard}`).bind(eid,s.project_id,title,'',category,phase,s.amount_minor,s.currency,rate,amd,s.amount_minor,s.method,s.payer,s.date,'approved',s.comment.length>200?s.comment:'',s.submitted_by,stamp,s.id),
          db().prepare(`INSERT INTO purchase_items (id,expense_id,name,shop,quantity,unit_minor,total_minor,position) SELECT ?,?,?,?,?,?,?,? WHERE ${pendingGuard}`).bind(uid(),eid,title,'',1,s.amount_minor,s.amount_minor,0,s.id));
        changes.push(paymentRow(eid,s.project_id,s.amount_minor,s.payer,s.method,s.date,1,s.id,a.id,pendingGuard,[s.id],fund));
        done=finish('confirmed','new_expense','',eid,null);changes.push(done,attach(eid),audit(s.id,'submission_confirmed',{mode}),audit(eid,'expense_from_submission',{description:title,...payment}));
      }else if(mode==='expense'){
        // Same purchase already recorded (invoice, earlier entry): keep one cost and add this as supporting evidence, optionally as a payment toward it.
        const e=await db().prepare('SELECT * FROM expenses WHERE id=? AND project_id=?').bind(str(b.expenseId),s.project_id).first<RecordRow>();if(!e||!['pending','approved'].includes(e.status))throw new ApiError('NOT_FOUND',404);
        const apply=b.applyPayment===true;
        if(apply){
          if(e.status!=='approved')throw new ApiError('APPROVAL_REQUIRED');if(e.currency!==s.currency)throw new ApiError('CURRENCY_MISMATCH');if(s.amount_minor>e.amount_minor-e.paid_minor)throw new ApiError('PAYMENT_EXCEEDS_TOTAL');
          changes.push(db().prepare(`UPDATE expenses SET paid_minor=paid_minor+?,payer=?,method=? WHERE id=? AND paid_minor=? AND status='approved' AND ${pendingGuard}`).bind(s.amount_minor,s.payer,s.method,e.id,e.paid_minor,s.id));
          changes.push(paymentRow(e.id,e.project_id,s.amount_minor,s.payer,s.method,s.date,0,s.id,a.id,`${pendingGuard} AND (SELECT paid_minor FROM expenses WHERE id=?)=?`,[s.id,e.id,e.paid_minor+s.amount_minor],fund));
          done=finish('confirmed','payment','',e.id,null,' AND (SELECT paid_minor FROM expenses WHERE id=?)=?',[e.id,e.paid_minor+s.amount_minor]);changes.push(done,audit(e.id,'expense_payment',payment));
        }else{done=finish('confirmed','evidence','',e.id,null);changes.push(done);}
        changes.push(attach(e.id),audit(s.id,'submission_confirmed',{mode,applyPayment:apply,description:e.description}),audit(e.id,'submission_linked',{description:s.comment}));
      }else{
        // Salary installment: settles an existing fixed agreement. It never creates a second salary cost.
        if(s.kind!=='salary')throw new ApiError('INVALID_FIELDS');
        const g=await db().prepare('SELECT * FROM salary_agreements WHERE id=? AND project_id=?').bind(str(b.agreementId),s.project_id).first<RecordRow>();if(!g)throw new ApiError('NOT_FOUND',404);
        if(g.currency!==s.currency)throw new ApiError('CURRENCY_MISMATCH');
        const paid=(await db().prepare('SELECT COALESCE(SUM(amount_minor),0) AS n FROM salary_payments WHERE agreement_id=?').bind(g.id).first<RecordRow>())!.n;if(paid+s.amount_minor>g.agreed_minor)throw new ApiError('PAYMENT_EXCEEDS_AGREED');
        changes.push(db().prepare(`INSERT INTO salary_payments (id,agreement_id,project_id,amount_minor,payer,method,date,submission_id,created_by,created_at,fund_project_id) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${pendingGuard} AND (SELECT COALESCE(SUM(amount_minor),0) FROM salary_payments WHERE agreement_id=?)+?<=(SELECT agreed_minor FROM salary_agreements WHERE id=?)`).bind(uid(),g.id,g.project_id,s.amount_minor,s.payer,s.method,s.date,s.id,a.id,stamp,fund,s.id,g.id,s.amount_minor,g.id));
        done=finish('confirmed','salary_payment','',null,g.id,' AND EXISTS (SELECT 1 FROM salary_payments WHERE submission_id=?)',[s.id]);changes.push(done,audit(s.id,'submission_confirmed',{mode,description:g.task}),audit(g.id,'salary_payment',payment));
      }
    }
    const result=await db().batch(changes);if(!result[changes.indexOf(done)].meta.changes)throw new ApiError('ALREADY_REVIEWED',409);return {};
  }
  if(b.action==='agreement_save'){
    onlyOwner(a);const p=await project(a,b.projectId), id=b.id?str(b.id):uid();
    const old=b.id?await db().prepare('SELECT * FROM salary_agreements WHERE id=? AND project_id=?').bind(id,p.id).first<RecordRow>():null;if(b.id&&!old)throw new ApiError('NOT_FOUND',404);
    const workerId=old?old.worker_id:str(b.workerId);if(!old&&!await db().prepare('SELECT id FROM project_workers WHERE project_id=? AND worker_id=?').bind(p.id,workerId).first())throw new ApiError('INVALID_FIELDS');
    const task=str(b.task,300), agreed=amountToMinor(b.agreed), currency=choice(b.currency,['AMD','USD']), rate=currency==='AMD'?1:Number(b.rate), note=str(b.note||'',1000,true);if(agreed<=0)throw new ApiError('INVALID_AMOUNT');convertedMinor(agreed,currency,rate);
    if(old){
      const paid=(await db().prepare('SELECT COALESCE(SUM(amount_minor),0) AS n FROM salary_payments WHERE agreement_id=?').bind(id).first<RecordRow>())!.n;
      if(agreed<old.accepted_minor||agreed<paid)throw new ApiError('AGREED_BELOW_RECORDED');
      if((paid>0||old.accepted_minor>0)&&(old.currency!==currency||old.rate!==rate))throw new ApiError('PAID_CURRENCY_LOCKED');
      await db().batch([db().prepare('UPDATE salary_agreements SET task=?,agreed_minor=?,currency=?,rate=?,note=? WHERE id=?').bind(task,agreed,currency,rate,note,id),event(a,p.id,id,'agreement_updated',{description:task,agreed,currency,before:old})]);
    }else await db().batch([db().prepare('INSERT INTO salary_agreements (id,project_id,worker_id,task,agreed_minor,accepted_minor,currency,rate,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(id,p.id,workerId,task,agreed,0,currency,rate,note,a.id,now()),event(a,p.id,id,'agreement_created',{description:task,agreed,currency,workerId})]);
    return {id};
  }
  if(b.action==='agreement_accept'){
    // Accepted work is the recognised salary cost. The value is the cumulative accepted amount, never above the agreed amount.
    onlyOwner(a);const g=await db().prepare('SELECT * FROM salary_agreements WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!g)throw new ApiError('NOT_FOUND',404);await project(a,g.project_id);
    const accepted=amountToMinor(b.accepted);if(accepted>g.agreed_minor)throw new ApiError('ACCEPTED_EXCEEDS_AGREED');
    const result=await db().prepare('UPDATE salary_agreements SET accepted_minor=? WHERE id=? AND accepted_minor=? AND agreed_minor>=?').bind(accepted,g.id,g.accepted_minor,accepted).run();if(!result.meta.changes)throw new ApiError('STALE_RECORD',409);
    await event(a,g.project_id,g.id,'work_accepted',{before:g.accepted_minor,accepted,currency:g.currency}).run();return {};
  }
  if(b.action==='agreement_payment'){
    onlyOwner(a);const g=await db().prepare('SELECT * FROM salary_agreements WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!g)throw new ApiError('NOT_FOUND',404);await project(a,g.project_id);
    const amount=amountToMinor(b.amount), payer=str(b.payer), method=choice(b.method,METHODS), dt=date(b.date), pid=uid(), fund=await fundOf(a,b.fundProjectId,g.project_id);if(amount<=0)throw new ApiError('INVALID_AMOUNT');
    const result=await db().prepare('INSERT INTO salary_payments (id,agreement_id,project_id,amount_minor,payer,method,date,created_by,created_at,fund_project_id) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(amount_minor),0) FROM salary_payments WHERE agreement_id=?)+?<=(SELECT agreed_minor FROM salary_agreements WHERE id=?)').bind(pid,g.id,g.project_id,amount,payer,method,dt,a.id,now(),fund,g.id,amount,g.id).run();
    if(!result.meta.changes)throw new ApiError('PAYMENT_EXCEEDS_AGREED');
    await event(a,g.project_id,g.id,'salary_payment',{amount,currency:g.currency,payer,method,date:dt,fund}).run();return {};
  }
  if(b.action==='transfer_save'){
    // Company money handed to a person, or handed back. Shown in the money ledger only; it is not a project cost.
    onlyOwner(a);const id=uid(),person=str(b.person),kind=choice(b.kind,['given','returned']),amount=amountToMinor(b.amount),method=choice(b.method,METHODS),dt=date(b.date),note=str(b.note||'',300,true);if(amount<=0)throw new ApiError('INVALID_AMOUNT');
    await db().batch([db().prepare('INSERT INTO transfers (id,person,kind,amount_minor,method,date,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(id,person,kind,amount,method,dt,note,a.id,now()),event(a,null,id,'transfer_'+kind,{name:person,amount,currency:'AMD',payer:person,method,date:dt})]);return {id};
  }
  if(b.action==='transfer_delete'){
    onlyOwner(a);const x=await db().prepare('SELECT * FROM transfers WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!x)throw new ApiError('NOT_FOUND',404);
    await db().batch([db().prepare('DELETE FROM transfers WHERE id=?').bind(x.id),event(a,null,x.id,'transfer_deleted',{name:x.person,amount:x.amount_minor,currency:'AMD',payer:x.person,method:x.method,date:x.date,before:x})]);return {};
  }
  if(b.action==='schedule_save'){
    onlyOwner(a);const p=await project(a,b.projectId),id=b.id?str(b.id):uid(),title=str(b.title),amount=amountToMinor(b.amount),due=date(b.due);if(amount<=0)throw new ApiError('INVALID_AMOUNT');
    if(b.id){const r=await db().prepare('UPDATE payment_schedule SET title=?,amount_minor=?,due_date=? WHERE id=? AND project_id=?').bind(title,amount,due,id,p.id).run();if(!r.meta.changes)throw new ApiError('NOT_FOUND',404);await event(a,p.id,id,'schedule_saved',{description:title,amount,currency:'AMD',due}).run();}
    else await db().batch([db().prepare('INSERT INTO payment_schedule (id,project_id,title,amount_minor,due_date,created_by,created_at) VALUES (?,?,?,?,?,?,?)').bind(id,p.id,title,amount,due,a.id,now()),event(a,p.id,id,'schedule_saved',{description:title,amount,currency:'AMD',due})]);
    return {id};
  }
  if(b.action==='schedule_delete'){
    onlyOwner(a);const x=await db().prepare('SELECT * FROM payment_schedule WHERE id=?').bind(str(b.id)).first<RecordRow>();if(!x)throw new ApiError('NOT_FOUND',404);await project(a,x.project_id);
    await db().batch([db().prepare('DELETE FROM payment_schedule WHERE id=?').bind(x.id),event(a,x.project_id,x.id,'schedule_deleted',{description:x.title,before:x})]);return {};
  }
  if(b.action==='worker_assign'){
    onlyOwner(a); const p=await project(a,b.projectId), id=b.workerId?str(b.workerId):uid(), changes:Statement[]=[];
    if(b.workerId){if(!await db().prepare('SELECT id FROM workers WHERE id=?').bind(id).first())throw new ApiError('NOT_FOUND',404);}
    else changes.push(db().prepare('INSERT INTO workers (id,name,phone,trade) VALUES (?,?,?,?)').bind(id,str(b.name),str(b.phone||'',60,true),str(b.trade||'',100,true)));
    if(await db().prepare('SELECT id FROM project_workers WHERE project_id=? AND worker_id=?').bind(p.id,id).first())return {};
    changes.push(db().prepare('INSERT INTO project_workers (id,project_id,worker_id) VALUES (?,?,?)').bind(uid(),p.id,id),event(a,p.id,id,'worker_assigned'));await db().batch(changes);return {};
  }
  if(b.action==='worker_remove'){
    onlyOwner(a);const p=await project(a,b.projectId);await db().batch([db().prepare('DELETE FROM project_workers WHERE project_id=? AND worker_id=?').bind(p.id,str(b.workerId)),event(a,p.id,str(b.workerId),'worker_removed')]);return {};
  }
  if(b.action==='company_save'){
    onlyOwner(a);const id=b.id?str(b.id):uid();if(b.id){if(!await db().prepare('SELECT id FROM companies WHERE id=?').bind(id).first())throw new ApiError('NOT_FOUND',404);}
    const name=str(b.name),kind=choice(b.kind,['supplier','client','both']),taxId=str(b.taxId||'',30,true),notes=str(b.notes||'',1000,true);
    if(!Array.isArray(b.contacts)||b.contacts.length>20)throw new ApiError('INVALID_FIELDS');
    const cs=b.contacts.map((c:RecordRow)=>({name:str(c.name),phone:str(c.phone||'',60,true),email:str(c.email||'',254,true),position:str(c.position||'',100,true)}));
    const changes:Statement[]=[];
    if(b.id)changes.push(db().prepare('UPDATE companies SET name=?,kind=?,tax_id=?,notes=? WHERE id=?').bind(name,kind,taxId,notes,id));
    else changes.push(db().prepare('INSERT INTO companies (id,name,kind,tax_id,notes,created_at) VALUES (?,?,?,?,?,?)').bind(id,name,kind,taxId,notes,now()));
    changes.push(db().prepare('DELETE FROM contacts WHERE company_id=?').bind(id));cs.forEach((c:RecordRow)=>changes.push(db().prepare('INSERT INTO contacts (id,company_id,name,phone,email,position) VALUES (?,?,?,?,?,?)').bind(uid(),id,c.name,c.phone,c.email,c.position)));
    changes.push(event(a,null,id,'company_saved',{name,kind}));await db().batch(changes);return {id};
  }
  if(b.action==='member_create'){
    notInDemo();
    onlyOwner(a);const email=str(b.email,254).toLowerCase(),name=str(b.name);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new ApiError('INVALID_EMAIL');
    if(await db().prepare('SELECT id FROM members WHERE email=?').bind(email).first())throw new ApiError('DUPLICATE_MEMBER',409);
    const password=typeof b.password==='string'?b.password:'';if(password&&passwordProblem(password,email))throw new ApiError('WEAK_PASSWORD');
    const id=uid(),role=choice(b.role,['c_level','manager','coordinator']),hash=password?await hashPassword(password):null;
    await db().batch([db().prepare('INSERT INTO members (id,email,name,role,created_at,password_hash) VALUES (?,?,?,?,?,?)').bind(id,email,name,role,now(),hash),event(a,null,id,'member_added',{email,role,password:!!hash})]);return {id};
  }
  if(b.action==='member_password'){
    notInDemo();
    // Leadership sets or resets someone's password. Their open sessions end at once.
    onlyOwner(a);const m=await db().prepare('SELECT * FROM members WHERE id=?').bind(str(b.memberId)).first<RecordRow>();if(!m)throw new ApiError('NOT_FOUND',404);
    if (DEMO_EMAILS.includes(m.email)) throw new ApiError('ACCESS_DENIED',403);
    const password=typeof b.password==='string'?b.password:'';if(passwordProblem(password,m.email))throw new ApiError('WEAK_PASSWORD');
    await db().batch([db().prepare('UPDATE members SET password_hash=? WHERE id=?').bind(await hashPassword(password),m.id),db().prepare('DELETE FROM sessions WHERE member_id=?').bind(m.id),event(a,null,m.id,'password_set',{name:m.name})]);return {};
  }
  if(b.action==='password_change'){
    notInDemo();
    if (DEMO_EMAILS.includes(a.email)) throw new ApiError('ACCESS_DENIED',403);
    const password=typeof b.password==='string'?b.password:'';if(passwordProblem(password,a.email))throw new ApiError('WEAK_PASSWORD');
    if(a.password_hash&&!(typeof b.current==='string'&&await verifyPassword(b.current,a.password_hash)))throw new ApiError('INVALID_CREDENTIALS',401);
    await db().batch([db().prepare('UPDATE members SET password_hash=? WHERE id=?').bind(await hashPassword(password),a.id),db().prepare('DELETE FROM sessions WHERE member_id=?').bind(a.id),event(a,null,a.id,'password_changed')]);return {};
  }
  throw new ApiError('UNKNOWN_ACTION');
}
