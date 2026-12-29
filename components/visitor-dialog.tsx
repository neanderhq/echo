'use client';
import { useState, type FormEvent } from 'react';
import type { Company } from '../lib/echo/portal';
import type { VisitorAction } from '../lib/echo/model';
import { Modal, NoticeBox, saveAction, send, useAction, type Saved } from './echo-ui';
import { SecretInput } from './secret-input';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

const reasons = { vote: 'add your vote', follow: 'follow this idea', post: 'share your idea', comment: 'add your comment' };

/** Asks a visitor who they are, at the moment they first take part. Their action follows at once. */
export function VisitorDialog({ base, company, email: mail, action: pending, close, saved }: {
  base: string; company: Company; email: boolean; action?: VisitorAction; close: () => void; saved: (result: Saved) => void;
}) {
  const [known, setKnown] = useState(!pending);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction();
  const register = !known && !mail;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(async () => {
      await send(base + '/auth/' + (register ? 'signup' : 'login'), register ? { name, email, password } : { email, password });
      return pending ? saveAction(base, pending) : {};
    });
    if (result) saved(result);
  }
  return <Modal title={pending ? 'Before we ' + reasons[pending.kind] : 'Welcome back'}
    description={pending ? `Tell ${company.name} who you are. You only do this once on this browser.` : `Continue with the password you chose for ${company.name} feedback.`} close={close}>
    <form className="form-stack" method="post" onSubmit={submit}>
      {register && <Label>Your name<Input autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={80} required /></Label>}
      <Label>Email address<Input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} /></Label>
      <div className="grid gap-1.5"><Label htmlFor="visitor-password">Password</Label>
        <SecretInput id="visitor-password" autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} minLength={register ? 12 : undefined} maxLength={128} required /></div>
      {register && <p className="field-help">Use at least 12 characters.</p>}
      <NoticeBox error={action.error} />
      <div className="form-actions split">
        {!mail && pending ? <Button type="button" variant="link" onClick={() => { action.setError(''); setKnown(!known); }}>{known ? 'I’m new here' : 'I’ve been here before'}</Button> : <span />}
        <div className="inline"><Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button disabled={action.pending} aria-busy={action.pending}>{action.pending ? 'One moment…' : 'Continue'}</Button></div>
      </div>
    </form>
  </Modal>;
}
