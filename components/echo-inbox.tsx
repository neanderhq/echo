'use client';
import Link from 'next/link';
import { useState } from 'react';
import { manager, type Notice, type Viewer } from '../lib/echo/model';
import { FeedbackEmailDelivery, FeedbackEmailPreference } from './echo-email';
import { When, Empty, Loading, Modal, NoticeBox, RequestProblem, send, useAction, useData } from './echo-ui';
import { Button } from './ui/button';

/** `href` is the public page or the team app: each keeps its own post addresses. */
export function Inbox({base,href,close,revision,refresh,viewer}:{base:string;href:string;close:()=>void;revision:number;refresh:()=>void;viewer:Viewer}){
  const state=useData<Notice[]>(base+'/notices',revision);
  const [showDelivery,setShowDelivery]=useState(false);
  const action=useAction();
  const markRead=(id:string)=>action.run(async()=>{
    try {
      await send(base+'/notices/'+id);
    } catch(error) {
      if(!(error instanceof RequestProblem) || error.status!==404) throw error;
    }
    refresh();
  });
  return <Modal list title="Notifications" description={viewer.role==='customer'?'Updates from the feedback you follow.':'New customer posts, your assignments and the feedback you follow.'} close={close}>
  <div className="form-stack list-scroll" tabIndex={-1}>
    <NoticeBox error={state?.error||action.error} retry={state?.retry}/>
    {viewer.role!=='customer'&&state?.data?.some(n=>!n.read_at)&&<Button type="button" variant="outline" className="justify-self-start" disabled={action.pending} onClick={()=>action.run(async()=>{await send(base+'/notices/read');refresh();})}>Mark all as read</Button>}
    {!state?<Loading/>:state.data?.length?<ul className="notifications">{state.data.map(n=><li key={n.id} className={n.read_at?'':'unread'}>
      <div><Link href={href+'/post/'+n.post_id} onClick={()=>{if(!n.read_at)void markRead(n.id);close();}}>{n.title}</Link><p>{n.event==='status'?'Status changed':n.event==='comment'?'New comment':n.event==='post'?'New post':'Assigned to you'} · <When at={n.created_at}/></p></div>
      {!n.read_at&&<Button variant="link" className="inline-action" disabled={action.pending} onClick={()=>markRead(n.id)}>Mark read</Button>}
    </li>)}</ul>:!state.error&&<Empty title="You’re all caught up" description="Updates you can access will appear here."/>}
    {viewer.role==='customer'&&<FeedbackEmailPreference base={base}/>}
    {manager(viewer.role)&&<>
      <Button variant="outline" type="button" aria-expanded={showDelivery} onClick={()=>setShowDelivery(value=>!value)}>View email delivery</Button>
      {showDelivery&&<FeedbackEmailDelivery base={base}/>}
    </>}
  </div>
  </Modal>;
}
