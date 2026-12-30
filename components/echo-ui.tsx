'use client';
import { Alert, AlertDescription } from './ui/alert';
import { Badge } from './ui/badge';
import { backGuard } from '../lib/back-guard';
import { Button } from './ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { LogoLoader, PageSkeleton, Shimmer } from './motion';
import { ProductLogo } from './shell';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, CircleAlert, CircleCheck, Inbox, X } from 'lucide-react';
import { api, RequestProblem } from '../lib/echo/request';
import { statusNames, type Status, type Viewer, type VisitorAction } from '../lib/echo/model';

export { api, RequestProblem };
type Kept={url:string;data?:unknown;error?:string;status?:number;retry?:()=>void};
// Answers already shown in this tab, so a page visited before opens at once and refreshes behind.
// The server still checks every request. Anything saved, and every sign-in or sign-out, clears them.
const kept=new Map<string,Kept>();
let era=0;
function forget(){era++;kept.clear();}
function keep(url:string,data:unknown,since:number){
  const entry:Kept={url,data};
  if(since!==era||typeof window==='undefined')return entry;
  kept.delete(url);kept.set(url,entry);
  if(kept.size>60)kept.delete(kept.keys().next().value!);
  return entry;
}
/** Loads a page someone is about to open, for example while the pointer is on its link. */
export function preload(url:string){
  const since=era;
  if(!kept.has(url))void api(url).then(data=>keep(url,data,since),()=>{});
}
export async function send<T=unknown>(url:string,data?:unknown,method='POST'){
  try{return await api<T>(url,{method,headers:{'Content-Type':'application/json'},body:method==='DELETE'?undefined:JSON.stringify(data??{})});}
  finally{forget();}
}
export function useData<T>(url:string|null,revision=0){
  const [state,set]=useState<Kept>();
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!url)return;
    const controller=new AbortController(), since=era;
    // A newer request replaces this one, so a cancelled answer is never shown.
    api<T>(url,{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)set(keep(url,data,since));},error=>{
      if(controller.signal.aborted)return;
      kept.delete(url);
      set({url,error:error.message,status:error.status,retry:()=>setAttempt(n=>n+1)});
    });
    return ()=>controller.abort();
  },[url,revision,attempt]);
  return (state?.url===url?state:url?kept.get(url):undefined) as (Kept&{data?:T})|undefined;
}
/** Everything being saved now, with its start. A window stays open meanwhile, but a request that hangs never locks it. */
const running=new Map<object,number>();
const saving=()=>[...running.values()].some(start=>Date.now()-start<15000);
export function useAction(){
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const lock=useRef(false);
  const run=async<T,>(action:()=>Promise<T>,success?:string)=>{
    if(lock.current)return;
    lock.current=true;
    const job={};
    running.set(job,Date.now());
    setPending(true); setError('');setMessage('');
    try { const result=await action(); if(success)setMessage(success);return result; }
    catch(error){setError(error instanceof Error?error.message:'Try again.');}
    finally{lock.current=false;running.delete(job);setPending(false);}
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
export function NoticeBox({error,message,retry}:{error?:string;message?:string;retry?:()=>void}){
  if(!error&&!message)return null;
  return <Alert role={error?'alert':'status'} variant={error?'destructive':'default'} className={error?'notice *:data-[slot=alert-description]:text-destructive':'notice'}>
    {error?<CircleAlert/>:<CircleCheck/>}
    <AlertDescription>{error||message}{error&&retry&&<Button type="button" variant="outline" size="sm" className="mt-2" onClick={retry}>Try again</Button>}</AlertDescription>
  </Alert>;
}
/** A whole page or record on its way: the logo. The lines below are for a part of a page. */
export function PageLoading({small,label='Loading'}:{small?:boolean;label?:string}){
  return <div data-page-loader="" className="page-loading"><LogoLoader mark={<ProductLogo/>} label={label} size={small?'small':'default'}/></div>;
}
/** True until a page has shown something. A search or a next page later on is not a new page. */
export function useOpening(ready:unknown){
  const [opening,setOpening]=useState(true);
  if(opening&&ready)setOpening(false);
  return opening&&!ready;
}
export function Loading(){
  return <PageSkeleton label="Loading">{['w-1/3','w-1/2','w-2/5','w-1/4'].map(width=><div className="loading" key={width}>
    <Shimmer className={'h-3 rounded '+width}/><Shimmer className="h-3 w-3/4 rounded"/>
  </div>)}</PageSkeleton>;
}
export function Empty({title,description,action,icon}:{title:string;description?:string;action?:ReactNode;icon?:ReactNode}){
  return <div className="empty"><span className="empty-mark" aria-hidden>{icon??<Inbox size={18}/>}</span><h2>{title}</h2>{description&&<p>{description}</p>}{action}</div>;
}
/** A second email link opened in the same tab changes only the end of the address, so the page starts again with it. */
export function useNewLink(){
  useEffect(()=>{
    const open=()=>{if(new URLSearchParams(location.hash.slice(1)).has('token'))location.reload();};
    addEventListener('hashchange',open);
    return ()=>removeEventListener('hashchange',open);
  },[]);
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
/** Whether a create form is open, kept in the address so Back, reload and a shared link work. */
export function useOpenForm(name:string):[boolean,(open:boolean)=>void]{
  const path=usePathname(), query=useSearchParams(), router=useRouter();
  return [query.get('open')===name,open=>{
    const next=new URLSearchParams(query);
    if(open)next.set('open',name);else next.delete('open');
    const to=path+(next.size?'?'+next:'');
    if(open)router.push(to,{scroll:false});else router.replace(to,{scroll:false});
  }];
}
const InDrawer=createContext(false);
/** Closes the window it stands in, exactly like the cross: with text that is not saved it asks first. */
export function CancelButton({children='Cancel'}:{children?:ReactNode}){
  return <DialogClose asChild><Button type="button" variant="outline">{children}</Button></DialogClose>;
}
function Discard({stay,go}:{stay:()=>void;go:()=>void}){
  return <Modal question title="Discard what you typed?" description="Your text is not saved yet." close={stay}>
    <div className="form-actions"><Button type="button" variant="outline" onClick={stay}>Keep editing</Button>
      <Button type="button" variant="destructive" onClick={go}>Discard</Button></div></Modal>;
}
/** A field that holds someone's own text. A search does not. */
const textField=(item:EventTarget|null):item is HTMLInputElement|HTMLTextAreaElement=>item instanceof HTMLTextAreaElement||
  item instanceof HTMLInputElement&&!['search','checkbox','radio','file','hidden','button','submit','range'].includes(item.type);
/** A menu, a list or a small panel is open on top. Tooltips do not count. */
const menuOpen=()=>Boolean(document.querySelector('[data-radix-popper-content-wrapper] > [data-state=open]'));
/**
 * A small window for a few fields. Longer forms and lists use `drawer`, which opens at the side over the page.
 * Inside an open drawer everything is a window, so one drawer never covers another.
 * `list` is for a window whose list is long: only that scrolls. With `tall` it keeps one height, so nothing jumps during a search.
 * `escape` may use the Escape key first, and returns true when it did.
 * A click on the dimmed area closes it like the cross. A `question` waits for its answer, so there it only moves a little.
 * Text that is not saved is asked about here, unless the form does so itself: then it has `asks`.
 * `wide` is for a record. `status` and `actions` stand in its head, and `returnTo` finds its row, which gets the focus back.
 */
export function Modal({title,description,children,close,drawer:side=false,wide=false,list=false,tall=false,escape,question=false,asks=false,status,actions,returnTo}:{question?:boolean;asks?:boolean;list?:boolean;tall?:boolean;escape?:()=>boolean;title:string;description?:string;children:ReactNode;close:()=>void;drawer?:boolean;wide?:boolean;status?:ReactNode;actions?:ReactNode;returnTo?:()=>HTMLElement|null}){
  const inside=useContext(InDrawer), drawer=side&&!inside;
  const origin=useRef<HTMLElement|null>(null);
  const closing=useContext(ClosingContext);
  const content=useRef<HTMLDivElement>(null), first=useRef(new Map<HTMLInputElement|HTMLTextAreaElement,string>());
  const [asking,setAsking]=useState(false), [waiting,setWaiting]=useState(false);
  const remember=(item:EventTarget|null)=>{if(textField(item)&&content.current?.contains(item)&&!first.current.has(item))first.current.set(item,item.value);};
  // Shows that the click arrived, although the window stays.
  const nudge=()=>content.current?.animate(matchMedia('(prefers-reduced-motion: reduce)').matches
    ?[{outline:'3px solid var(--focus-soft)'},{outline:'3px solid transparent'}]:[{scale:1},{scale:1.012},{scale:1}],{duration:220,easing:'ease-out'});
  const leave=()=>{
    if(saving()){setWaiting(true);nudge();return;}
    if(!asks&&[...first.current].some(([item,value])=>item.isConnected&&item.value!==value))setAsking(true);
    else close();
  };
  const outside=useRef(()=>{});
  useEffect(()=>{outside.current=()=>{if(closing)return;if(question&&!saving())nudge();else leave();};});
  useEffect(()=>{
    // The press and the release must both be on this window's own dimmed area. A press that closes a menu does only that.
    let armed=false;
    const mine=(event:Event)=>Boolean(content.current)&&event.target===content.current?.previousElementSibling;
    const down=(event:PointerEvent)=>{armed=mine(event)&&!menuOpen();};
    const click=(event:Event)=>{if(armed&&mine(event)){event.stopPropagation();outside.current();}armed=false;};
    window.addEventListener('pointerdown',down,true);
    window.addEventListener('click',click,true);
    return ()=>{window.removeEventListener('pointerdown',down,true);window.removeEventListener('click',click,true);};
  },[]);
  useEffect(()=>{
    if(!waiting)return;
    const timer=setInterval(()=>{if(!saving())setWaiting(false);},100);
    return ()=>clearInterval(timer);
  },[waiting]);
  return <Dialog open={!closing} onOpenChange={open=>{if(!open)leave();}}>
    <DialogContent ref={content} onFocusCapture={event=>remember(event.target)} showCloseButton={false} data-drawer={drawer?'':undefined}
      className={drawer?wide?'form-drawer record-drawer':'form-drawer':list?tall?'list-window tall sm:max-w-xl':'list-window sm:max-w-xl':'max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl'}
      {...(!description?{'aria-describedby':undefined}:{})}
      onOpenAutoFocus={event=>{
        if(document.activeElement instanceof HTMLElement)origin.current=document.activeElement;
        content.current?.querySelectorAll('input,textarea').forEach(remember);
        if(!list||!(event.target instanceof HTMLElement))return;
        // Straight to the search. On a phone that would open the keyboard, so there the window itself takes the focus.
        event.preventDefault();
        const search=matchMedia('(pointer: coarse), (max-width: 767px)').matches?null:event.target.querySelector<HTMLElement>('input[type=search]');
        (search??event.target).focus();
      }}
      onEscapeKeyDown={event=>{if(escape?.())event.preventDefault();}}
      onCloseAutoFocus={e=>{e.preventDefault();if(document.activeElement?.matches('input,textarea'))return;const opener=origin.current;(returnTo?.()??(opener?.isConnected?opener:null))?.focus();}}
      onPointerDownOutside={e=>e.preventDefault()} data-motion={drawer?'drawer':'dialog'}
      onClickCapture={e=>{if(closing){e.preventDefault();e.stopPropagation();}}}
      onSubmitCapture={e=>{if(closing){e.preventDefault();e.stopPropagation();}}}>
      <DialogHeader className="dialog-head"><div><DialogTitle>{title}</DialogTitle>
        {description&&<DialogDescription>{description}</DialogDescription>}</div>
        {status}<div className="dialog-tools">{actions}<DialogClose asChild><Button variant="ghost" size="icon" aria-label="Close dialog"><X/></Button></DialogClose></div>
      </DialogHeader>
      {drawer?<InDrawer value={true}><div className="drawer-body">{children}</div></InDrawer>:children}
      {waiting&&<p className="still-saving" role="status">Still saving…</p>}
      <Closing>{asking&&<Discard stay={()=>setAsking(false)} go={()=>{setAsking(false);close();}}/>}</Closing>
    </DialogContent>
  </Dialog>;
}
type Tone='success'|'warning'|'critical'|'info';
/** The state of a record: amber waits, blue is under way, green is done, red is a problem, grey has not started. */
export function StatusBadge({tone,children}:{tone?:Tone;children:ReactNode}){
  return <Badge variant="secondary" data-status-badge={tone??''} className="status-pill"><span className="status-dot" aria-hidden="true"/>{children}</Badge>;
}
const statusTones: Record<Status, Tone|undefined> = { open: undefined, review: 'warning', planned: undefined, progress: 'info', complete: 'success', closed: undefined };
export function StatusPill({status}:{status:Status}){return <StatusBadge tone={statusTones[status]}>{statusNames[status]}</StatusBadge>;}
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
  return new Intl.DateTimeFormat('en',{month:'short',day:'numeric',year:'numeric'}).format(new Date(value));
}
/** A date, with the exact time while the pointer is on it. */
export function When({at}:{at:string}){
  return <time dateTime={at} title={new Intl.DateTimeFormat('en',{dateStyle:'medium',timeStyle:'short'}).format(new Date(at))}>{day(at)}</time>;
}
export function splitWords(text:string){return text.split(',').map(x=>x.trim()).filter(Boolean);}

/**
 * Asks before a form with typed text is closed. Use `leave` wherever the form can be closed, and `leaveTo` for links out of it.
 * With `stays`, the browser's Back button and a reload ask too. It says whether the text is still on screen at the new address.
 */
export function useLeave(changed:boolean,close:()=>void,stays?:()=>boolean){
  const [asking,setAsking]=useState<{go:()=>void}>();
  const still=useRef(stays), guarded=Boolean(stays), allowed=useRef(false);
  const address=useSearchParams().toString();
  useEffect(()=>{still.current=stays;});
  useEffect(()=>{
    if(!changed||!guarded)return;
    type Entries={currentEntry?:{index:number}|null};
    const place=()=>(window as {navigation?:Entries}).navigation?.currentEntry?.index;
    const from=place();
    let returning=false;
    const moved=()=>{
      if(returning){returning=false;return true;}
      if(allowed.current||still.current?.())return false;
      // The page keeps its address until the person has decided.
      const to=place(), back=from===undefined||to===undefined?1:from-to;
      returning=true;
      history.go(back);
      setAsking({go:()=>{allowed.current=true;history.go(-back);}});
      return true;
    };
    const unload=(event:BeforeUnloadEvent)=>event.preventDefault();
    backGuard.current=moved;
    window.addEventListener('beforeunload',unload);
    return ()=>{if(backGuard.current===moved)backGuard.current=undefined;window.removeEventListener('beforeunload',unload);};
  },[changed,guarded,address]);
  useEffect(()=>{if(!changed)allowed.current=false;},[changed]);
  const leaveTo=(go:()=>void)=>{if(changed)setAsking({go});else go();};
  const question=<Closing>{asking&&<Discard stay={()=>setAsking(undefined)} go={()=>{setAsking(undefined);asking.go();}}/>}</Closing>;
  return {leave:()=>leaveTo(close),leaveTo,question};
}
/** The value once typing has paused, for requests. */
export function usePaused<T>(value:T,wait=200){
  const [paused,setPaused]=useState(value);
  useEffect(()=>{const timer=setTimeout(()=>setPaused(value),wait);return ()=>clearTimeout(timer);},[value,wait]);
  return paused;
}
/** Keeps the last answer on screen until the next one arrives. */
export function useLast<T>(data:T|undefined){
  const [last,setLast]=useState(data);
  if(data&&data!==last)setLast(data);
  return data??last;
}
/** A click that should act in place. A new tab or window still gets the link itself. */
export const plainClick=(event:MouseEvent)=>!event.defaultPrevented&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey;
