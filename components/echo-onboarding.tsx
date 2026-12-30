'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthMessage, PasswordField } from './auth';
import { AuthPage } from './page-title';
import { authTagline, RequestProblem, send, useAction, useNewLink } from './echo-ui';
import { Shimmer } from './motion';

type LinkDetails = {
  kind:'company'|'customer'|'staff'|'reset'|'sign-in';
  email:string;
  workspace:string|null;
  workspaceSlug:string|null;
  role:string|null;
  hasPassword:boolean;
  requiresWorkspacePassword:boolean;
};

export function CompanyStart({available}:{available:boolean}) {
  const [email,setEmail]=useState('');
  const [sent,setSent]=useState(false);
  const action=useAction();
  async function submit(event:FormEvent) {
    event.preventDefault();
    if(await action.run(()=>send('/api/onboarding/company',{email})))setSent(true);
  }
  return <AuthPage title={sent?'Check your inbox':'Create a workspace'} footer={authTagline}
    description={sent?`We sent a link to ${email}. Open it to continue.`:'Confirm your work email to set up your company. You become its first administrator.'}
    options={<>{sent&&<button type="button" data-action="secondary" onClick={()=>setSent(false)}>Change email or resend</button>}
      <Link href="/" data-action="secondary">Back to sign in</Link></>}>
    {!available?<AuthMessage>Creating a workspace is unavailable here. Ask your administrator for access.</AuthMessage>:
      !sent&&<form data-auth-form="" method="post" onSubmit={submit}>
        <div data-auth-field=""><label htmlFor="email">Work email</label>
          <input id="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.com"/></div>
        {action.error&&<AuthMessage>{action.error}</AuthMessage>}
        <button type="submit" data-action="primary" disabled={action.pending} aria-busy={action.pending}>{action.pending?'Sending…':'Email me a link'}</button>
      </form>}
  </AuthPage>;
}

function suggestedSlug(name:string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,46).replace(/^-|-$/g,'');
}

function words(details:LinkDetails) {
  switch(details.kind) {
    case 'company': return {title:'Set up your company',description:'Choose a name and address for your workspace.',action:'Create workspace'};
    case 'staff': return {title:'Accept your invitation',description:`Join ${details.workspace} as ${details.role}.`,action:'Join workspace'};
    case 'customer': return {title:`Join ${details.workspace} feedback`,description:'Share ideas, vote and follow updates.',action:'Continue'};
    case 'reset': return {title:'Choose a new password',description:'It replaces your current password.',action:'Update password'};
    case 'sign-in': return {title:`Continue to ${details.workspace}`,description:'One more step to confirm it is you.',action:'Continue'};
  }
}

export function CompleteSetup() {
  useNewLink();
  const token=useRef('');
  const [retry,setRetry]=useState(0);
  const [state,setState]=useState<{details?:LinkDetails;error?:string;canRetry?:boolean}>();
  const [name,setName]=useState('');
  const [password,setPassword]=useState('');
  const [workspacePassword,setWorkspacePassword]=useState('');
  const [workspaceName,setWorkspaceName]=useState('');
  const [slug,setSlug]=useState('');
  const [editedSlug,setEditedSlug]=useState(false);
  const [resetPath,setResetPath]=useState('');
  const action=useAction();

  useEffect(()=>{
    let alive=true;
    token.current ||= new URLSearchParams(location.hash.slice(1)).get('token')??'';
    if(location.hash)history.replaceState(history.state,'',location.pathname);
    const request=token.current?send<LinkDetails>('/api/onboarding/inspect',{token:token.current}):
      Promise.reject(new Error('Open the complete link from your email.'));
    request.then(details=>{if(alive)setState({details});},error=>{if(alive)setState({error:error.message,canRetry:Boolean(token.current)&&!(error instanceof RequestProblem&&error.status<500)});});
    return ()=>{alive=false;};
  },[retry]);

  const details=state?.details;
  const company=details?.kind==='company', reset=details?.kind==='reset';
  const emailSignIn=details?.kind==='sign-in';
  const newAccount=details&&!details.hasPassword&&!reset&&!emailSignIn;
  async function submit(e:FormEvent) {
    e.preventDefault();
    const result=await action.run(async()=>{
      try {
        if(emailSignIn)return await send<{path:string;reset?:boolean}>('/api/onboarding/sign-in-complete',{token:token.current});
        return await send<{path:string;reset?:boolean}>('/api/onboarding/complete',{
          token:token.current,password,...(newAccount?{name}:{}),...(company?{workspaceName,slug}:{}),
          ...(details?.requiresWorkspacePassword?{workspacePassword}:{}),
        });
      } catch (error) {
        if(error instanceof RequestProblem&&error.status===410)setState({error:error.message});
        throw error;
      }
    });
    if(result?.reset)setResetPath(result.path);
    else if(result)location.assign(result.path);
  }
  if(resetPath)return <AuthPage title="Password updated" description="You can now use your new password." footer={authTagline}>
    <Link href={resetPath} data-action="primary">Continue</Link></AuthPage>;
  if(!state)return <AuthPage title="Opening your link" description="This takes a moment." footer={authTagline}><Shimmer className="h-24 rounded-xl"/></AuthPage>;
  if(!details)return <AuthPage title="This link does not work" description="Open the newest link from your email. If it has expired, ask for a new one." footer={authTagline}
    options={<Link href="/" data-action="secondary">Go to team sign-in</Link>}>
    <AuthMessage>{state.error??''}</AuthMessage>
    {state.canRetry&&<button type="button" data-action="primary" onClick={()=>{setState(undefined);setRetry(n=>n+1);}}>Try again</button>}
  </AuthPage>;
  const text=words(details);
  return <AuthPage title={text.title} description={text.description} footer={authTagline}>
    <form data-auth-form="" method="post" onSubmit={submit}>
      <div data-auth-field=""><label htmlFor="email">Email address</label><input id="email" type="email" value={details.email} readOnly autoComplete="username"/></div>
      {company&&<>
        <div data-auth-field=""><label htmlFor="company">Company name</label>
          <input id="company" value={workspaceName} onChange={e=>{const next=e.target.value;setWorkspaceName(next);if(!editedSlug)setSlug(suggestedSlug(next));}}
            autoComplete="organization" minLength={2} maxLength={80} required/></div>
        <div data-auth-field=""><label htmlFor="address">Workspace address</label>
          <input id="address" value={slug} onChange={e=>{setSlug(e.target.value.toLowerCase().trim());setEditedSlug(true);}} maxLength={46}
            pattern={'[a-z0-9][a-z0-9\\-]{1,45}'} autoCapitalize="none" spellCheck={false} required aria-describedby="address-help"/>
          <p id="address-help" data-auth-hint="">{slug?`Your public page will be at /w/${slug}. `:''}Use 2–46 lowercase letters, numbers or hyphens.</p></div>
      </>}
      {newAccount&&<div data-auth-field=""><label htmlFor="name">Full name</label>
        <input id="name" value={name} onChange={e=>setName(e.target.value)} required maxLength={80} autoComplete="name"/></div>}
      {!emailSignIn&&<PasswordField label={reset?'New password':details.requiresWorkspacePassword?'Your Neander Customer Feedback password':'Password'} value={password} onChange={e=>setPassword(e.target.value)} maxLength={128}
        minLength={newAccount||reset?12:undefined} autoComplete={newAccount||reset?'new-password':'current-password'}>
        {(newAccount||reset)&&<p data-auth-hint="">Use at least 12 characters.</p>}</PasswordField>}
      {details.requiresWorkspacePassword&&<PasswordField id="workspace-password" label="Your existing workspace password" value={workspacePassword}
        onChange={e=>setWorkspacePassword(e.target.value)} maxLength={128} autoComplete="off"/>}
      {action.error&&<AuthMessage>{action.error}</AuthMessage>}
      <button type="submit" data-action="primary" disabled={action.pending} aria-busy={action.pending}>{action.pending?'One moment…':text.action}</button>
    </form>
  </AuthPage>;
}
