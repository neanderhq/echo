'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, CircleAlert, CircleCheck, LoaderCircle, X } from 'lucide-react';
import { statusNames, type Status } from '../lib/echo/model';

export class RequestProblem extends Error {
  constructor(public status:number,message:string){super(message);}
}
export async function api<T>(url:string,options?:RequestInit):Promise<T> {
  const response=await fetch(url,{cache:'no-store',...options});
  const result=await response.json().catch(()=>({error:'The workspace did not return a response. Try again.'}));
  if(!response.ok) throw new RequestProblem(response.status,result.error || 'The workspace could not complete this request.');
  return result as T;
}
export function send<T=unknown>(url:string,data?:unknown,method='POST'){
  return api<T>(url,{method,headers:{'Content-Type':'application/json'},body:method==='DELETE'?undefined:JSON.stringify(data??{})});
}
export function useData<T>(url:string|null,revision=0){
  const [state,set]=useState<{url:string;data?:T;error?:string;status?:number}>();
  useEffect(()=>{
    if(!url)return;
    const controller=new AbortController();
    api<T>(url,{signal:controller.signal}).then(data=>set({url,data}),error=>{
      if(!controller.signal.aborted)set({url,error:error.message,status:error.status});
    });
    return ()=>controller.abort();
  },[url,revision]);
  return state?.url===url?state:undefined;
}
export function useAction(){
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const lock=useRef(false);
  const run=async<T,>(action:()=>Promise<T>,success?:string)=>{
    if(lock.current)return;
    lock.current=true;
    setPending(true); setError('');setMessage('');
    try { const result=await action(); if(success)setMessage(success);return result; }
    catch(error){setError(error instanceof Error?error.message:'Try again.');}
    finally{lock.current=false;setPending(false);}
  };
  return {pending,error,message,run,setError};
}
export function NoticeBox({error,message}:{error?:string;message?:string}){
  if(error)return <p role="alert" className="notice error"><CircleAlert size={16}/>{error}</p>;
  return message?<p role="status" className="notice success"><CircleCheck size={16}/>{message}</p>:null;
}
export function Loading(){return <p role="status" className="loading"><LoaderCircle size={18}/> Loading workspace…</p>;}
export function Empty({title,description,action}:{title:string;description?:string;action?:ReactNode}){
  return <div className="empty"><span className="empty-mark" aria-hidden>◇</span><h3>{title}</h3>{description&&<p>{description}</p>}{action}</div>;
}
export function Modal({title,description,children,close}:{title:string;description?:string;children:ReactNode;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current!, origin=document.activeElement;
    element.showModal();
    return ()=>{
      if(element.open)element.close();
      if(origin instanceof HTMLElement && origin.isConnected)origin.focus();
    };
  },[]);
  return <dialog ref={dialog} aria-labelledby="echo-dialog-title" aria-describedby={description?'echo-dialog-description':undefined}
    onCancel={event=>{event.preventDefault();close();}}>
    <div className="dialog-head"><div><h2 id="echo-dialog-title">{title}</h2>{description&&<p id="echo-dialog-description">{description}</p>}</div>
      <button type="button" className="icon-button" onClick={close} aria-label="Close dialog"><X size={20}/></button></div>
    {children}
  </dialog>;
}
export function StatusPill({status}:{status:Status}){
  return <span className={`pill status-${status}`}><span aria-hidden className="status-dot"/>{statusNames[status]}</span>;
}
export function PageNav({page,total,size,change}:{page:number;total:number;size:number;change:(page:number)=>void}){
  if(total<=size && page===1)return null;
  const end=Math.ceil(total/size);
  return <nav aria-label="Pagination" className="pagination">
    <button type="button" className="button subtle" onClick={()=>change(page-1)} disabled={page<=1}><ArrowLeft size={16}/> Previous</button>
    <span>Page {page} of {Math.max(1,end)}</span>
    <button type="button" className="button subtle" onClick={()=>change(page+1)} disabled={page>=end}>Next <ArrowRight size={16}/></button>
  </nav>;
}
export function day(value:string){
  return new Intl.DateTimeFormat('en',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(value));
}
export function initials(name:string){return name.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();}
export function splitWords(text:string){return text.split(',').map(x=>x.trim()).filter(Boolean);}
