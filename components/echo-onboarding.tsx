'use client';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Mail, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AuthBrand, authTagline, Loading, NoticeBox, RequestProblem, send, useAction } from './echo-ui';

type LinkDetails = {
  kind:'company'|'customer'|'staff'|'reset'|'sign-in';
  email:string;
  workspace:string|null;
  workspaceSlug:string|null;
  role:string|null;
  hasPassword:boolean;
  requiresWorkspacePassword:boolean;
};

export function SetupFrame({children}:{children:ReactNode}) {
  return <div className="setup-page">
    <main className="setup-main" id="main-content">
      <AuthBrand href="/"/>
      {children}
      <p className="auth-footer">{authTagline}</p>
    </main>
  </div>;
}

export function EmailLinkForm({mode,workspace,board,initialEmail='',back}:{
  mode:'company'|'customer'|'reset'|'sign-in';workspace?:string;board?:string;initialEmail?:string;back?:()=>void;
}) {
  const [email,setEmail]=useState(initialEmail);
  const action=useAction();
  const [sent,setSent]=useState(false);
  async function submit(e:FormEvent) {
    e.preventDefault();
    const outcome=await action.run(()=>send('/api/onboarding/'+mode,mode==='company'?{email}:{email,workspace,board}));
    if(outcome)setSent(true);
  }
  if(sent)return <div className="form-stack mail-state">
    <div className="setting-icon"><Mail size={21}/></div>
    <h2>Check your inbox</h2>
    <p role="status">{mode==='reset'?
      'If this address belongs to a verified account in this workspace, you’ll receive a password reset link.':
      mode==='sign-in'?'If this address belongs to an active, verified account in this workspace, you’ll receive a sign-in link.':
      <>We sent a link to <strong>{email}</strong>. Open it to continue.</>}</p>
    <div className="auth-alt">
      <Button type="button" variant="secondary" onClick={()=>setSent(false)}>Change email or resend</Button>
      {back&&<Button type="button" variant="ghost" onClick={back}>Back to sign in</Button>}
    </div>
  </div>;
  return <form className="form-stack" onSubmit={submit}>
    <Label>{mode==='company'?'Work email':'Email'}<Input type="email" autoComplete="email" required maxLength={254}
      value={email} onChange={e=>setEmail(e.target.value)} placeholder={mode==='company'?'you@company.com':undefined}/></Label>
    <NoticeBox error={action.error}/>
    <Button className="auth-submit" disabled={action.pending} aria-busy={action.pending}>{action.pending&&<LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none"/>}{action.pending?'Sending…':mode==='reset'?'Send reset link':mode==='sign-in'?'Send sign-in link':'Email me a link'}</Button>
    {back&&<div className="auth-alt"><Button type="button" variant="ghost" onClick={back}>Back to sign in</Button></div>}
  </form>;
}

function OpenWorkspace() {
  const router=useRouter();
  const [address,setAddress]=useState('');
  const [error,setError]=useState('');
  function open(e:FormEvent){
    e.preventDefault();
    const input=address.trim();
    let slug=input;
    if(input.includes('/')){
      try {
        const url=new URL(input,location.origin);
        slug=url.origin===location.origin ? url.pathname.match(/^\/w\/([^/]+)/)?.[1]??'' : '';
      } catch {slug='';}
    }
    if(!/^[a-z0-9][a-z0-9-]{1,45}$/i.test(slug)){
      setError('Enter a workspace name such as lumen or paste a workspace link from this Neander Customer Feedback site.');
      return;
    }
    router.push('/w/'+slug.toLowerCase());
  }
  return <details className="setup-existing">
    <summary>Already have a workspace?</summary>
    <form className="form-stack" onSubmit={open}>
      <Label>Workspace name or URL<Input value={address} onChange={e=>{setAddress(e.target.value);setError('');}}
        aria-describedby="workspace-help" aria-invalid={Boolean(error)} required placeholder="lumen or /w/lumen"/></Label>
      <p className="field-help" id="workspace-help">Use 2–46 letters, numbers or hyphens. Start with a letter or number.</p>
      <NoticeBox error={error}/>
      <Button variant="secondary">Open workspace</Button>
    </form>
  </details>;
}

export function CompanyStart({available}:{available:boolean}) {
  return <SetupFrame>
    <Card className="setup-card">
      <h1>Create a workspace</h1>
      <p>Verify your work email to set up your company and become its first administrator.</p>
      {available?<EmailLinkForm mode="company"/>:<NoticeBox error="Workspace sign-up is unavailable. Ask your Neander Customer Feedback administrator for access."/>}
      <OpenWorkspace/>
    </Card>
  </SetupFrame>;
}

const headings: Record<LinkDetails['kind'],string> = {
  company:'Set up your company',customer:'Create your Neander Customer Feedback account',staff:'Accept your invitation',reset:'Choose a new password',
  'sign-in':'Sign in to Neander Customer Feedback',
};
function suggestedSlug(name:string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,46).replace(/^-|-$/g,'');
}

export function CompleteSetup() {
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
      Promise.reject(new Error('Open the complete link from your Neander Customer Feedback email.'));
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
  return <SetupFrame>
    <Card className="setup-card setup-complete">
      <h1>{resetPath?'Password updated':details?headings[details.kind]:'Complete setup'}</h1>
      {resetPath?<><NoticeBox message="You can sign in with your new password."/><Button asChild className="auth-submit"><Link href={resetPath}>Return to your workspace</Link></Button></>:
      !state?<Loading/>:state.error?<><NoticeBox error={state.error}/><p>Reopen the latest link from your email. For an expired invitation, ask the sender for a new one. For a password reset, open your workspace and choose Sign in → Forgot your password?</p>
        {state.canRetry&&<Button onClick={()=>{setState(undefined);setRetry(n=>n+1);}}>Retry link</Button>}
        <OpenWorkspace/><Button asChild variant="outline"><Link href="/start">Start again</Link></Button></>:
      details&&<>
        <p>{details.kind==='staff'?<>Join <strong>{details.workspace}</strong> as <strong>{details.role}</strong>.</>:
          details.kind==='customer'?<>Join the <strong>{details.workspace}</strong> feedback portal.</>:
          reset?<>Set a new password for your Neander Customer Feedback account.</>:
          emailSignIn?<>Continue to <strong>{details.workspace}</strong>.</>:<>Choose a name and URL for your workspace.</>}</p>
        <p className="setup-email">{details.email}</p>
        <form className="form-stack" onSubmit={submit}>
          {company&&<>
            <Label>Company name<Input value={workspaceName} onChange={e=>{const next=e.target.value;setWorkspaceName(next);if(!editedSlug)setSlug(suggestedSlug(next));}}
              autoComplete="organization" minLength={2} maxLength={80} required/></Label>
            <Label>Workspace URL<div className="slug-input"><span aria-hidden>/w/</span><Input value={slug}
              onChange={e=>{setSlug(e.target.value.toLowerCase().trim());setEditedSlug(true);}} maxLength={46}
              pattern={'[a-z0-9][a-z0-9\\-]{1,45}'} autoCapitalize="none" spellCheck={false} required aria-describedby="url-help"/></div></Label>
            <p id="url-help" className="field-help">{!slug&&workspaceName?'Choose a short URL for this company. ':''}Use 2–46 lowercase English letters, numbers or hyphens. Start with a letter or number.</p>
          </>}
          {newAccount&&<Label>Full name<Input value={name} onChange={e=>setName(e.target.value)} required maxLength={80} autoComplete="name"/></Label>}
          {!emailSignIn&&<Label>{reset?'New password':details.hasPassword?'Your Neander Customer Feedback password':'Password'}
            <Input type="password" value={password} onChange={e=>setPassword(e.target.value)} maxLength={128}
              minLength={newAccount||reset?12:undefined} autoComplete={newAccount||reset?'new-password':'current-password'} required/></Label>}
          {details.requiresWorkspacePassword&&<Label>Your existing workspace password
            <Input type="password" value={workspacePassword} onChange={e=>setWorkspacePassword(e.target.value)} maxLength={128} required/>
          </Label>}
          {(newAccount||reset)&&<p className="field-help">Use at least 12 characters.</p>}
          <NoticeBox error={action.error}/>
          <Button className="auth-submit" disabled={action.pending} aria-busy={action.pending}>{action.pending&&<LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none"/>}
            {emailSignIn?(action.pending?'Signing in…':'Sign in'):action.pending?'Saving…':company?'Create workspace':reset?'Update password':details.kind==='staff'?'Join workspace':details.hasPassword?'Join feedback portal':'Create account'}
          </Button>
        </form>
      </>}
    </Card>
  </SetupFrame>;
}
