'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { MailCheck } from 'lucide-react';
import type { Company } from '../lib/echo/portal';
import type { Viewer, VisitorAction } from '../lib/echo/model';
import { api, Modal, NoticeBox, saveAction, send, useAction, type Saved } from './echo-ui';
import { SecretInput } from './secret-input';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

const reasons = { vote: 'add your vote', follow: 'follow this idea', post: 'share your idea', comment: 'add your comment' };

/** Asks a visitor who they are, at the moment they first take part. Their action follows by itself. */
export function VisitorDialog({ base, company, email: mail, action: pending, embedded, close, leave, saved }: {
  base: string; company: Company; email: boolean; action?: VisitorAction; embedded: boolean; close: () => void; leave: () => void; saved: (result: Saved) => void;
}) {
  // "email" confirms an address, "password" is for existing accounts and "register" is used where email is not set up.
  const first = pending ? mail ? 'email' : 'register' : 'password';
  const [mode, setMode] = useState<'email' | 'password' | 'register'>(first);
  const [sent, setSent] = useState(false);
  const [request, setRequest] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction();
  useEffect(() => {
    if (!sent || embedded) return;
    // The link usually opens in another tab. Notice it when the visitor comes back here.
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      const state = await api<{ viewer: Viewer | null }>(base).catch(() => null);
      if (state?.viewer) saved({});
    };
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => { document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look); };
  }, [sent, embedded, base, saved]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'email') {
      const result = await action.run(() => send<{ request?: string }>(base + '/auth/identify', { email, action: pending }));
      if (result) { setRequest(result.request ?? ''); setSent(true); }
      return;
    }
    const result = await action.run(async () => {
      await send(base + '/auth/' + (mode === 'register' ? 'signup' : 'login'), mode === 'register' ? { name, email, password } : { email, password });
      return pending ? saveAction(base, pending) : {};
    });
    if (result) saved(result);
  }
  if (sent && request) return <VisitorCode base={base} email={email} request={request} close={close} leave={leave} saved={saved} again={() => setSent(false)} />;
  if (sent) return <Modal title="Check your inbox" description={`We sent a link to ${email}. Open it to ${pending ? reasons[pending.kind] : 'continue'}.`} close={close}>
    <div className="form-stack">
      <p className="plain-note inline"><MailCheck aria-hidden size={18} />The link works once and for 30 minutes.</p>
      <NoticeBox error={action.error} />
      <div className="form-actions split">
        <Button type="button" variant="link" onClick={() => setSent(false)}>Change email or resend</Button>
        <Button type="button" variant="outline" onClick={close}>Close</Button>
      </div>
    </div>
  </Modal>;
  async function reset() {
    if (!email) return action.setError('Enter your email address first.');
    await action.run(() => send('/api/onboarding/reset', { email, workspace: company.slug }), 'If you take part here with this address, a link to choose a password is on its way.');
  }
  const swap = (next: typeof mode) => { action.setError(''); setMode(next); };
  return <Modal title={pending ? 'Before we ' + reasons[pending.kind] : 'Welcome back'}
    description={!pending ? `Continue with the password you chose for ${company.name} feedback.`
      : mode === 'email' ? `${company.name} asks for your email once. No password needed.` : `Tell ${company.name} who you are. You only do this once on this browser.`} close={close}>
    <form className="form-stack" method="post" onSubmit={submit}>
      {company.logo && <p className="popup-company"><img className="company-logo" src={company.logo} alt="" />{company.name}</p>}
      {mode === 'register' && <Label>Your name<Input autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={80} required /></Label>}
      <Label>Email address<Input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} placeholder="you@example.com" /></Label>
      {mode !== 'email' && <div className="grid gap-1.5"><Label htmlFor="visitor-password">Password</Label>
        <SecretInput id="visitor-password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} minLength={mode === 'register' ? 12 : undefined} maxLength={128} required /></div>}
      {mode === 'register' && <p className="field-help">Use at least 12 characters.</p>}
      {mode === 'email' && <p className="field-help">Your email is never shown on the page.</p>}
      {mode === 'password' && mail && <Button type="button" variant="link" className="justify-self-start" disabled={action.pending} onClick={() => void reset()}>Forgot password?</Button>}
      <NoticeBox error={action.error} message={action.message} />
      <div className="form-actions split">
        {pending && !embedded ? <Button type="button" variant="link" onClick={() => swap(mode === 'password' ? first : 'password')}>{mode === 'password' ? mail ? 'Use an email link' : 'I’m new here' : 'I have a password'}</Button> : <span />}
        <div className="inline"><Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button disabled={action.pending} aria-busy={action.pending}>{action.pending ? 'One moment…' : mode === 'email' ? embedded ? 'Email me a code' : 'Email me a link' : 'Continue'}</Button></div>
      </div>
    </form>
  </Modal>;
}

/** Inside another website a link would open elsewhere, so the visitor types a code and stays where they are. */
function VisitorCode({ base, email, request, close, leave, saved, again }: {
  base: string; email: string; request: string; close: () => void; leave: () => void; saved: (result: Saved) => void; again: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [needsName, setNeedsName] = useState(false);
  const [problem, setProblem] = useState('');
  const action = useAction();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const proof = { request, code: code.replace(/\D/g, '') };
    const result = await action.run(async () => {
      if (!needsName && (await send<{ needsName: boolean }>(base + '/auth/inspect', proof)).needsName) { setNeedsName(true); return; }
      return send<Saved & { problem?: string }>(base + '/auth/confirm', { ...proof, ...(needsName ? { name } : {}) });
    });
    if (result?.problem) setProblem(result.problem);
    else if (result) saved({ id: result.id });
  }
  if (problem) return <Modal title="Your email is confirmed" description="This last step did not work. Your text is still on the page." close={leave}>
    <NoticeBox error={problem} /><div className="form-actions"><Button onClick={leave}>Back to the page</Button></div></Modal>;
  return <Modal title="Check your inbox" description={`We sent a code to ${email}. It works for 30 minutes.`} close={close}>
    <form className="form-stack" method="post" onSubmit={submit}>
      <Label>Code<Input autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={event => { setCode(event.target.value); setNeedsName(false); }} maxLength={12} required /></Label>
      {needsName && <Label>Your name<Input autoFocus autoComplete="name" value={name} onChange={event => setName(event.target.value)} maxLength={80} required /></Label>}
      {needsName && <p className="field-help">Your name appears next to ideas and comments.</p>}
      <NoticeBox error={action.error} />
      <div className="form-actions split"><Button type="button" variant="link" onClick={again}>Change email or resend</Button>
        <Button disabled={action.pending} aria-busy={action.pending}>{action.pending ? 'One moment…' : 'Continue'}</Button></div>
    </form>
  </Modal>;
}
