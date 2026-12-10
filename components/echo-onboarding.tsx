'use client';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Mail, Radio } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Loading, NoticeBox, RequestProblem, send, useAction } from './echo-ui';

type LinkDetails = {
  kind:'company'|'customer'|'staff'|'reset';
  email:string;
  workspace:string|null;
  workspaceSlug:string|null;
  role:string|null;
  hasPassword:boolean;
  requiresWorkspacePassword:boolean;
};

export function SetupFrame({children}:{children:ReactNode}) {
  return <div className="setup-page">
    <header className="site-header"><div className="header-inner">
      <Link className="brand" href="/" aria-label="Echo home">
        <span className="brand-mark"><Radio size={21}/></span><span><strong>Echo</strong></span>
      </Link>
    </div></header>
    <main className="setup-main" id="main-content">{children}</main>
  </div>;
}

export function EmailLinkForm({mode,workspace,board,initialEmail='',back}:{
  mode:'company'|'customer'|'reset';workspace?:string;board?:string;initialEmail?:string;back?:()=>void;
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
      <>We sent a link to <strong>{email}</strong>. Open it to continue.</>}</p>
    <div className="inline">
      <Button type="button" variant="outline" onClick={()=>setSent(false)}>Change email or resend</Button>
      {back&&<Button type="button" variant="link" className="inline-action" onClick={back}>Back to sign in</Button>}
    </div>
  </div>;
  return <form className="form-stack" onSubmit={submit}>
    <Label>{mode==='company'?'Work email':'Email'}<Input type="email" autoComplete="email" required maxLength={254}
      value={email} onChange={e=>setEmail(e.target.value)} placeholder={mode==='company'?'you@company.com':undefined}/></Label>
    <NoticeBox error={action.error}/>
    <Button disabled={action.pending}>{action.pending?'Sending…':mode==='reset'?'Send reset link':'Email me a link'} <ArrowRight size={16}/></Button>
    {back&&<Button type="button" variant="link" className="inline-action" onClick={back}>Back to sign in</Button>}
  </form>;
}

function OpenWorkspace() {
  const router=useRouter();
  const [slug,setSlug]=useState('');
  return <details className="setup-existing">
    <summary>Already have a workspace?</summary>
    <form className="form-stack" onSubmit={e=>{e.preventDefault();router.push('/w/'+encodeURIComponent(slug));}}>
      <Label>Workspace slug<Input value={slug} onChange={e=>setSlug(e.target.value.toLowerCase().trim())}
        pattern={'[a-z0-9][a-z0-9\\-]{1,45}'} required maxLength={46} placeholder="your-company"/></Label>
      <Button variant="outline">Open workspace</Button>
    </form>
  </details>;
}

export function CompanyStart({available}:{available:boolean}) {
  return <SetupFrame>
    <section className="setup-intro">
      <h1>Give customer feedback a home.</h1>
      <p>Create an Echo workspace to collect ideas, prioritize requests, and share what’s changing.</p>
    </section>
    <Card className="setup-card">
      <h2>Create a workspace</h2>
      <p>Verify your work email to set up your company and become its first administrator.</p>
      {available?<EmailLinkForm mode="company"/>:<NoticeBox error="Workspace sign-up is unavailable. Ask your Echo administrator for access."/>}
      <OpenWorkspace/>
    </Card>
  </SetupFrame>;
}

const headings: Record<LinkDetails['kind'],string> = {
  company:'Set up your company',customer:'Create your Echo account',staff:'Accept your invitation',reset:'Choose a new password',
};
function suggestedSlug(name:string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,46).replace(/^-|-$/g,'');
}

export function CompleteSetup() {
  const token=useRef('');
  const [state,setState]=useState<{details?:LinkDetails;error?:string}>();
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
      Promise.reject(new Error('Open the complete link from your Echo email.'));
    request.then(details=>{if(alive)setState({details});},error=>{if(alive)setState({error:error.message});});
    return ()=>{alive=false;};
  },[]);

  const details=state?.details;
  const company=details?.kind==='company', reset=details?.kind==='reset';
  const newAccount=details&&!details.hasPassword&&!reset;
  async function submit(e:FormEvent) {
    e.preventDefault();
    const result=await action.run(async()=>{
      try {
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
      {resetPath?<><NoticeBox message="You can sign in with your new password."/><Button asChild><Link href={resetPath}>Return to your workspace</Link></Button></>:
      !state?<Loading/>:state.error?<><NoticeBox error={state.error}/><Button asChild variant="outline"><Link href="/start">Go to Echo</Link></Button></>:
      details&&<>
        <p>{details.kind==='staff'?<>Join <strong>{details.workspace}</strong> as <strong>{details.role}</strong>.</>:
          details.kind==='customer'?<>Join the <strong>{details.workspace}</strong> feedback portal.</>:
          reset?<>Set a new password for your Echo account.</>:<>Choose a name and URL for your workspace.</>}</p>
        <p className="setup-email">{details.email}</p>
        <form className="form-stack" onSubmit={submit}>
          {company&&<>
            <Label>Company name<Input value={workspaceName} onChange={e=>{const next=e.target.value;setWorkspaceName(next);if(!editedSlug)setSlug(suggestedSlug(next));}}
              autoComplete="organization" minLength={2} maxLength={80} required/></Label>
            <Label>Workspace URL<div className="slug-input"><span aria-hidden>/w/</span><Input value={slug}
              onChange={e=>{setSlug(e.target.value.toLowerCase().trim());setEditedSlug(true);}} maxLength={46}
              pattern={'[a-z0-9][a-z0-9\\-]{1,45}'} autoCapitalize="none" spellCheck={false} required/></div></Label>
          </>}
          {newAccount&&<Label>Full name<Input value={name} onChange={e=>setName(e.target.value)} required maxLength={80} autoComplete="name"/></Label>}
          <Label>{reset?'New password':details.hasPassword?'Your Echo password':'Password'}
            <Input type="password" value={password} onChange={e=>setPassword(e.target.value)} maxLength={128}
              minLength={newAccount||reset?12:undefined} autoComplete={newAccount||reset?'new-password':'current-password'} required/></Label>
          {details.requiresWorkspacePassword&&<Label>Your existing workspace password
            <Input type="password" value={workspacePassword} onChange={e=>setWorkspacePassword(e.target.value)} maxLength={128} required/>
          </Label>}
          {(newAccount||reset)&&<p className="field-help">Use at least 12 characters.</p>}
          <NoticeBox error={action.error}/>
          <Button disabled={action.pending}>
            {action.pending?'Saving…':company?'Create workspace':reset?'Update password':details.kind==='staff'?'Join workspace':details.hasPassword?'Join feedback portal':'Create account'}
            <ArrowRight size={16}/>
          </Button>
        </form>
      </>}
    </Card>
  </SetupFrame>;
}
