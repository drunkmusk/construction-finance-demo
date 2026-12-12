'use client';
import React,{createContext,useContext,useEffect,useState} from 'react';
import { ReceiptText,Check } from 'lucide-react';
import {BRAND} from './config';
import {financials,type RecordRow as Row} from './domain';

export type ModalState={type:string;record?:Row;projectId?:string;plan?:boolean;submit?:boolean}|null;
export type Data={locked:boolean;actor:Row;projects:Row[];expenses:Row[];items:Row[];receipts:Row[];documents:Row[];allocations:Row[];events:Row[];members:Row[];companies:Row[];contacts:Row[];workers:Row[];projectWorkers:Row[];submissions:Row[];agreements:Row[];salaryPayments:Row[];expensePayments:Row[];schedule:Row[];transfers:Row[]};
export const fin=(p:Row,d:Data)=>financials(p,d.expenses,d.receipts,d.agreements,d.salaryPayments,d.expensePayments);
export type Ctx={data:Data;t:(s:string)=>string;money:(n:number,c?:string)=>string;day:(s:string)=>string;owner:boolean;busy:boolean;api:(b:Row)=>Promise<any>;refresh:()=>Promise<void>;modal:ModalState;setModal:(s:ModalState)=>void;notify:(s:string,error?:boolean)=>void;goProject:(id:string,tab?:string)=>void;navigate:(v:string)=>void;signOut:()=>void};
export const Context=createContext<Ctx>(null!);export const useApp=()=>useContext(Context);
export const localDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yerevan',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const docNo=(e:Row)=>`${BRAND.docPrefix}-${e.id.slice(0,6).toUpperCase()}`;
export const paymentStatus=(e:Row)=>e.paid_minor>=e.amount_minor&&e.amount_minor>0?'paid':e.paid_minor>0?'partial':'unpaid';
export const percent=(a:number,b:number)=>b>0?Math.min(100,Math.max(0,a/b*100)):0;
export function Field({label,children,wide=false}: {label:string;children:React.ReactNode;wide?:boolean}){return <label className={`field ${wide?'wide':''}`}><span>{label}</span>{children}</label>}
export function Badge({status}:{status:string}){const {t}=useApp();return <span className={`badge ${status}`}><span/>{t(status)}</span>}
export function Empty({title,sub,icon:Icon=ReceiptText}:{title?:string;sub?:string;icon?:any}){const {t}=useApp();return <div className="empty"><Icon size={28} strokeWidth={1.3}/><h3>{title||t('empty')}</h3><p>{sub||t('emptySub')}</p></div>}
export function Metric({label,value,sub,icon:Icon,tone=''}:{label:string;value:string;sub?:string;icon:any;tone?:string}){return <div className={`metric ${tone}`}><div className="metric-label">{label}<Icon size={18}/></div><strong>{value}</strong>{sub&&<span className="metric-sub">{sub}</span>}</div>}
export function Bar({value,tone='green'}:{value:number;tone?:string}){return <div className="bar-track"><div className={tone} style={{width:`${Math.max(0,Math.min(100,value))}%`}}/></div>}
export function FormFooter({label,children}:{label?:string;children?:React.ReactNode}){const {t,busy,setModal}=useApp();return <div className="form-footer"><button className="button secondary" disabled={busy} type="button" onClick={()=>setModal(null)}>{t('cancel')}</button><div className="heading-actions">{children}<button className="button" type="submit" disabled={busy}>{busy?<span className="spinner"/>:<Check size={17}/>} {label||t('save')}</button></div></div>}
// Which project's money paid. Empty = the project's own funds. Choosing another project records a loan between the two projects.
export function FundSelect({projectId,value,onChange}:{projectId:string;value:string;onChange:(s:string)=>void}){const {data,t,owner}=useApp();if(!owner||data.projects.length<2)return null;return <Field label={t('fundSource')} wide><select value={value||''} onChange={e=>onChange(e.target.value)}><option value="">{t('fundOwn')}</option>{data.projects.filter(p=>p.id!==projectId).map(p=><option key={p.id} value={p.id}>{t('fundFrom')}: {p.name}</option>)}</select><small>{t('fundHelp')}</small></Field>}
export function ProjectSelect({value,onChange,disabled=false}:{value:string;onChange:(s:string)=>void;disabled?:boolean}){const {data}=useApp();return <select required disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}>{data.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>}
// A half-filled form survives closing the page. Kept only in this browser; the page works the same if storage is unavailable.
export function useDraft<T>(key:string,initial:T,enabled=true):[T,(v:T)=>void,()=>void,boolean]{
  const [state,setState]=useState<{value:T;restored:boolean;dirty?:boolean}>(()=>{if(enabled){try{const raw=localStorage.getItem(key);if(raw){const saved=JSON.parse(raw);if(saved&&typeof saved==='object')return {value:Array.isArray(initial)?saved as T:{...initial,...saved},restored:true};}}catch{}}return {value:initial,restored:false};});
  useEffect(()=>{if(!enabled||!state.dirty)return;try{localStorage.setItem(key,JSON.stringify(state.value))}catch{}},[key,enabled,state.value]);
  const clear=()=>{try{localStorage.removeItem(key)}catch{}};
  return [state.value,(value:T)=>setState({value,restored:state.restored,dirty:true}),clear,state.restored];
}
