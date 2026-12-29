'use client';

import { useEffect, useState } from 'react';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Switch } from './ui/switch';
import { AuthFrame, AuthMessage } from './auth';
import { SettingLine } from './echo-table';
import { authTagline, Loading, NoticeBox, send, useAction, useData } from './echo-ui';

type Preference = { enabled:boolean; verified:boolean; available:boolean };

export function FeedbackEmailPreference({base}:{base:string}) {
  const state=useData<Preference>(base+'/email-preference');
  if (state?.error) return <NoticeBox error={state.error} retry={state.retry}/>;
  if (!state?.data) return <Loading/>;
  return <PreferenceForm base={base} initial={state.data}/>;
}

/** Alerts for a team member, saved as soon as the switch moves. */
export function TeamEmailAlerts({base,manages}:{base:string;manages:boolean}) {
  const state=useData<Preference>(base+'/email-preference');
  const [enabled,setEnabled]=useState<boolean>();
  const action=useAction();
  const on=enabled??state?.data?.enabled??false;
  return <section className="content-panel">
    <SettingLine toggle label="Email alerts" labelId="email-alerts" helpId="email-alerts-help" help={(manages?'New posts from customers, and feedback assigned to you.':'Feedback assigned to you.')+' The bell always shows them.'}>
      <Switch aria-labelledby="email-alerts" aria-describedby="email-alerts-help" checked={on} disabled={!state?.data||action.pending} onCheckedChange={async next=>{
        setEnabled(next);
        if(!await action.run(()=>send(base+'/email-preference',{enabled:next}),next?'Email alerts are on.':'Email alerts are off.'))setEnabled(!next);
      }}/></SettingLine>
    {(state?.error||action.error||action.message||state?.data&&(!state.data.verified||!state.data.available))&&<div className="panel-note">
      <NoticeBox error={state?.error||action.error} message={action.message}/>
      {state?.data&&!state.data.verified&&<p>Your email address is not confirmed yet, so no alerts are sent. Reset your password by email to confirm it.</p>}
      {state?.data&&!state.data.available&&<p>Email is not set up for this workspace, so no alerts are sent.</p>}</div>}
  </section>;
}

function PreferenceForm({base,initial}:{base:string;initial:Preference}) {
  const [saved,setSaved]=useState(initial);
  const [enabled,setEnabled]=useState(initial.enabled);
  const action=useAction();
  return <form className="form-stack border-t pt-4" aria-label="Feedback email settings" onSubmit={async event=>{
    event.preventDefault();
    const value=await action.run(()=>send<Preference>(base+'/email-preference',{enabled}), 'Email settings saved.');
    if(value) setSaved(value);
  }}>
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <Label htmlFor="feedback-email-enabled">Feedback emails</Label>
        <p className="mt-1 text-sm text-muted-foreground" id="feedback-email-description">Get team replies and status updates on requests you’ve contributed to. In-app notices stay available.</p>
      </div>
      <Switch id="feedback-email-enabled" checked={enabled} onCheckedChange={setEnabled}
        aria-describedby="feedback-email-description" disabled={action.pending}/>
    </div>
    {!saved.verified&&<p className="plain-note">Feedback emails require a verified email address.</p>}
    {!saved.available&&<p className="plain-note">Email delivery is currently unavailable. You can still save your preference.</p>}
    <NoticeBox error={action.error} message={action.message}/>
    <div className="form-actions"><Button size="sm" disabled={action.pending||enabled===saved.enabled}>Save email settings</Button></div>
  </form>;
}

type Delivery = { scheduled:boolean; preview:boolean; counts:{state:string;count:number}[] };
const outcomeLabels = {
  queued:'Queued', sending:'In progress', accepted:'Accepted by email provider',
  failed:'Failed', uncertain:'Unconfirmed by email provider', suppressed:'Skipped',
} as const;

export function FeedbackEmailDelivery({base}:{base:string}) {
  const [revision,setRevision]=useState(0);
  const state=useData<Delivery>(base+'/email-delivery',revision);
  const action=useAction();
  if(state?.error) return <NoticeBox error={state.error} retry={state.retry}/>;
  if(!state?.data) return <Loading/>;
  const {counts,scheduled,preview}=state.data;
  const hasFailed=counts.some(item=>item.state==='failed'&&item.count>0);
  const actionLabel=preview?'Process email queue':scheduled?'Retry failed email':
    hasFailed?'Restore schedule and retry failed email':'Restore delivery schedule';
  return <section className="form-stack border-t pt-4" aria-labelledby="email-delivery-heading">
    <h3 className="font-semibold" id="email-delivery-heading">Feedback email delivery</h3>
    <p className="plain-note">{preview?'Preview processes due email when you add feedback updates or choose Process email queue.':
      scheduled?'The delivery schedule is active.':'The delivery schedule is unavailable. Queued updates stay saved.'}</p>
    <dl className="grid gap-2">
      {Object.entries(outcomeLabels).map(([state,label])=><div className="flex justify-between gap-3" key={state}>
        <dt>{label}</dt><dd className="tabular-nums">{counts.find(item=>item.state===state)?.count??0}</dd>
      </div>)}
    </dl>
    <p className="plain-note">Compare unconfirmed sends with the email provider’s delivery events.</p>
    <NoticeBox error={action.error} message={action.message}/>
    <div className="form-actions">
      <Button size="sm" variant="outline" onClick={()=>setRevision(previous=>previous+1)}>Refresh status</Button>
      <Button size="sm" disabled={action.pending||!preview&&scheduled&&!hasFailed} onClick={async()=>{
        const result=await action.run(()=>send<Delivery>(base+'/email-delivery'));
        if(result) setRevision(previous=>previous+1);
      }}>{actionLabel}</Button>
    </div>
  </section>;
}

export function UnsubscribeFeedback() {
  const [token,setToken]=useState<string|null>(null);
  const [result,setResult]=useState<{changed:boolean}>();
  const [ready,setReady]=useState(false);
  const action=useAction();
  useEffect(()=>{
    const readLink=()=>{
      setToken(new URLSearchParams(window.location.hash.slice(1)).get('token'));
      if(window.location.hash) window.history.replaceState(window.history.state,'',window.location.pathname);
      setResult(undefined);
      setReady(true);
    };
    const initial=setTimeout(readLink,0);
    window.addEventListener('hashchange',readLink);
    return ()=>{
      clearTimeout(initial);
      window.removeEventListener('hashchange',readLink);
    };
  },[]);
  const title=result?.changed?'You’re unsubscribed':'Unsubscribe from feedback emails';
  const description=result?.changed?'Feedback emails are off. Sign-in emails and in-app notices still work.':
    result?'This link has already been used or your email settings have changed.':
    'Stop emails about replies and status updates. You can turn them back on in Notifications, or in Your account if you are on the team.';
  return <AuthFrame title={title} description={description} footer={authTagline}>
    {result?null:ready&&!token?<AuthMessage>Open the unsubscribe link from a feedback email.</AuthMessage>:<>
      {action.error&&<AuthMessage>{action.error}</AuthMessage>}
      <button type="button" data-action="primary" disabled={!token||action.pending} onClick={async()=>{
        const value=await action.run(()=>send<{changed:boolean}>('/api/email/unsubscribe',{token}));
        if(value)setResult(value);
      }}>Unsubscribe</button></>}
  </AuthFrame>;
}
