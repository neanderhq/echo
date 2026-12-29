'use client';
import { Alert, AlertDescription } from './ui/alert';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { PageSkeleton, Shimmer } from './motion';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, CircleAlert, CircleCheck, X } from 'lucide-react';
import { statusNames, type Status, type Viewer, type VisitorAction } from '../lib/echo/model';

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
export type Saved = { id?: string; emailQueued?: number; };
/** Asks a visitor who they are, then finishes what they started. */
export type Identify = (action: VisitorAction, done: (saved: Saved) => void) => void;
const visitorRequest = ({ kind, ...input }: VisitorAction, active: boolean): [string, unknown] => {
  if (kind === 'post') return ['/posts', input];
  const { post, ...body } = input as Exclude<VisitorAction, { kind: 'post' }>;
  return kind === 'comment' ? ['/posts/' + post + '/comments', { ...body, internal: false }] : ['/posts/' + post + '/' + kind, { active }];
};
export async function saveAction(base: string, action: VisitorAction, active = true) {
  const [path, body] = visitorRequest(action, active);
  const repeatable = action.kind === 'vote' || action.kind === 'follow';
  for (let attempt = 0; ; attempt++) {
    try { return await send<Saved>(base + path, body); }
    catch (error) {
      // The workspace is busy sending an email for a moment. Setting a vote twice changes nothing.
      if (!repeatable || attempt === 4 || !(error instanceof RequestProblem) || error.status !== 503) throw error;
      await new Promise(resolve => setTimeout(resolve, 600));
    }
  }
}
/** Voting, following, posting and commenting. `identify` exists on the public page only. */
export function useParticipation(base: string, viewer: Viewer | null, identify?: Identify) {
  const action = useAction();
  async function submit(input: VisitorAction, done: (saved: Saved) => void, active = true) {
    if (!viewer && identify) return identify(input, done);
    const saved = await action.run(async () => {
      try { return await saveAction(base, input, active); }
      catch (error) {
        if (!identify || !(error instanceof RequestProblem) || error.status !== 401) throw error;
        identify(input, done);
      }
    });
    if (saved) done(saved);
  }
  return { ...action, submit };
}
export function NoticeBox({error,message}:{error?:string;message?:string}){
  if(!error&&!message)return null;
  return <Alert role={error?'alert':'status'} variant={error?'destructive':'default'} className={error?'notice *:data-[slot=alert-description]:text-destructive':'notice'}>
    {error?<CircleAlert/>:<CircleCheck/>}
    <AlertDescription>{error||message}</AlertDescription>
  </Alert>;
}
export function Loading(){
  return <PageSkeleton label="Loading"><div className="loading">
    <Shimmer className="h-3 w-32 rounded"/><Shimmer className="h-3 w-3/4 rounded"/>
  </div></PageSkeleton>;
}
export function Empty({title,description,action}:{title:string;description?:string;action?:ReactNode}){
  return <div className="empty"><span className="empty-mark" aria-hidden>◇</span><h2>{title}</h2>{description&&<p>{description}</p>}{action}</div>;
}
export const authTagline='Give customer feedback a home.';
const ClosingContext=createContext(false);
/** Holds a dialog in place while it closes, so it leaves with its motion. Put `{open&&<SomeDialog/>}` inside. */
export function Closing({children}:{children:ReactNode}){
  const [held,setHeld]=useState({children,closing:!children,turn:0});
  if(children?held.children!==children:!held.closing){
    setHeld(children?{children,closing:false,turn:held.turn+(held.closing?1:0)}:{...held,closing:true});
  }
  useEffect(()=>{
    if(!held.closing||!held.children)return;
    const timer=setTimeout(()=>setHeld(now=>now.closing?{...now,children:null}:now),240);
    return ()=>clearTimeout(timer);
  },[held]);
  return held.children?<ClosingContext key={held.turn} value={held.closing}>{held.children}</ClosingContext>:null;
}
export function Modal({title,description,children,close}:{title:string;description?:string;children:ReactNode;close:()=>void}){
  const origin=useRef<HTMLElement|null>(null);
  const closing=useContext(ClosingContext);
  return <Dialog open={!closing} onOpenChange={open=>{if(!open)close();}}>
    <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
      {...(!description?{'aria-describedby':undefined}:{})}
      onOpenAutoFocus={()=>{if(document.activeElement instanceof HTMLElement)origin.current=document.activeElement;}}
      onCloseAutoFocus={e=>{e.preventDefault();if(origin.current?.isConnected)origin.current.focus();}}
      onPointerDownOutside={e=>e.preventDefault()} data-motion="dialog"
      onClickCapture={e=>{if(closing){e.preventDefault();e.stopPropagation();}}}
      onSubmitCapture={e=>{if(closing){e.preventDefault();e.stopPropagation();}}}>
      <DialogHeader className="dialog-head"><div><DialogTitle>{title}</DialogTitle>
        {description&&<DialogDescription>{description}</DialogDescription>}</div>
        <DialogClose asChild><Button variant="ghost" size="icon" aria-label="Close dialog"><X/></Button></DialogClose>
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>;
}
const statusTones: Record<Status, string> = { open: '', review: 'warning', planned: 'info', progress: 'info', complete: 'success', closed: '' };
export function StatusPill({status,variant='secondary'}:{status:Status;variant?:'secondary'|'outline'}){
  return <Badge variant={variant} data-status-badge={statusTones[status]} className={'status-pill status-'+status}>
    {statusNames[status]}
  </Badge>;
}
export function PageNav({page,total,size,change}:{page:number;total:number;size:number;change:(page:number)=>void}){
  if(total<=size && page===1)return null;
  const end=Math.ceil(total/size);
  return <nav aria-label="Pagination" className="pagination">
    <Button type="button" variant="outline" onClick={()=>change(page-1)} disabled={page<=1}><ArrowLeft size={16}/> Previous</Button>
    <span>Page {page} of {Math.max(1,end)}</span>
    <Button type="button" variant="outline" onClick={()=>change(page+1)} disabled={page>=end}>Next <ArrowRight size={16}/></Button>
  </nav>;
}
export function day(value:string){
  return new Intl.DateTimeFormat('en',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(value));
}
export function splitWords(text:string){return text.split(',').map(x=>x.trim()).filter(Boolean);}
