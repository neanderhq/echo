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
export function VisitorDialog({ base, company, email: mail, action: pending, close, saved }: {
  base: string; company: Company; email: boolean; action?: VisitorAction; close: () => void; saved: (result: Saved) => void;
}) {
  // "email" confirms an address, "password" is for existing accounts and "register" is used where email is not set up.
  const first = pending ? mail ? 'email' : 'register' : 'password';
  const [mode, setMode] = useState<'email' | 'password' | 'register'>(first);
  const [sent, setSent] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction();
  useEffect(() => {
    if (!sent) return;
    // The link usually opens in another tab. Notice it when the visitor comes back here.
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      const state = await api<{ viewer: Viewer | null }>(base).catch(() => null);
      if (state?.viewer) saved({});
    };
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => { document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look); };
  }, [sent, base, saved]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'email') {
      if (await action.run(() => send(base + '/auth/identify', { email, action: pending }))) setSent(true);
      return;
    }
    const result = await action.run(async () => {
      await send(base + '/auth/' + (mode === 'register' ? 'signup' : 'login'), mode === 'register' ? { name, email, password } : { email, password });
      return pending ? saveAction(base, pending) : {};
    });
    if (result) saved(result);
  }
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
    await action.run(() => send('/api/onboarding/reset', { email, workspace: company.slug }), 'If you have a password here, a link to choose a new one is on its way.');
  }
  const swap = (next: typeof mode) => { action.setError(''); setMode(next); };
  return <Modal title={pending ? 'Before we ' + reasons[pending.kind] : 'Welcome back'}
    description={!pending ? `Continue with the password you chose for ${company.name} feedback.`
      : mode === 'email' ? `${company.name} asks for your email once. No password needed.` : `Tell ${company.name} who you are. You only do this once on this browser.`} close={close}>
    <form className="form-stack" method="post" onSubmit={submit}>
      {mode === 'register' && <Label>Your name<Input autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={80} required /></Label>}
      <Label>Email address<Input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} placeholder="you@example.com" /></Label>
      {mode !== 'email' && <div className="grid gap-1.5"><Label htmlFor="visitor-password">Password</Label>
        <SecretInput id="visitor-password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} minLength={mode === 'register' ? 12 : undefined} maxLength={128} required /></div>}
      {mode === 'register' && <p className="field-help">Use at least 12 characters.</p>}
      {mode === 'email' && <p className="field-help">Your email is never shown on the page.</p>}
      {mode === 'password' && mail && <Button type="button" variant="link" className="justify-self-start" disabled={action.pending} onClick={() => void reset()}>Forgot password?</Button>}
      <NoticeBox error={action.error} message={action.message} />
      <div className="form-actions split">
        {pending ? <Button type="button" variant="link" onClick={() => swap(mode === 'password' ? first : 'password')}>{mode === 'password' ? mail ? 'Use an email link' : 'I’m new here' : 'I have a password'}</Button> : <span />}
        <div className="inline"><Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button disabled={action.pending} aria-busy={action.pending}>{action.pending ? 'One moment…' : mode === 'email' ? 'Email me a link' : 'Continue'}</Button></div>
      </div>
    </form>
  </Modal>;
}
