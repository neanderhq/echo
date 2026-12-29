'use client';
import { useState, type FormEvent } from 'react';
import { manager, type Viewer } from '../lib/echo/model';
import { TeamEmailAlerts } from './echo-email';
import { PageHeading, PanelHeading } from './app-shell';
import { Closing, Modal, NoticeBox, send, useAction, useOpenForm } from './echo-ui';
import { SecretInput } from './secret-input';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

function ChangePassword({ base, email, close, saved }: { base: string; email: string; close: () => void; saved: () => void }) {
  const [current, setCurrent] = useState(''), [next, setNext] = useState('');
  const action = useAction();
  return <Modal title="Change password" description="Your other devices are signed out." close={close}>
    <form className="form-stack" onSubmit={async (event: FormEvent) => {
      event.preventDefault();
      if (await action.run(() => send(base + '/account/password', { current, next }))) saved();
    }}>
      <input type="hidden" autoComplete="username" value={email} readOnly />
      <div className="grid gap-1.5"><Label htmlFor="current-password">Current password</Label><SecretInput id="current-password" what="current password" autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} maxLength={128} required /></div>
      <div className="grid gap-1.5"><Label htmlFor="new-password">New password</Label><SecretInput id="new-password" what="new password" autoComplete="new-password" value={next} onChange={event => setNext(event.target.value)} minLength={12} maxLength={128} aria-describedby="new-password-help" required /></div>
      <p className="field-help" id="new-password-help">Use at least 12 characters.</p>
      <NoticeBox error={action.error} />
      <div className="form-actions"><Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button disabled={action.pending} aria-busy={action.pending}>Change password</Button></div>
    </form>
  </Modal>;
}

export function AccountPage({ base, viewer, refresh }: { base: string; viewer: Viewer; refresh: () => void }) {
  const [name, setName] = useState(viewer.name);
  const [changing, setChanging] = useOpenForm('change-password');
  const [changed, setChanged] = useState(false);
  const action = useAction();
  return <><PageHeading title="Your account" description="Your name and how you sign in." />
    <div className="feedback-list">
      <section className="content-panel"><PanelHeading title="Profile" description="Your name appears on your posts, comments and changes." />
        <form className="panel-form form-stack" onSubmit={async (event: FormEvent) => {
          event.preventDefault();
          if (await action.run(() => send(base + '/account', { name }), 'Name saved.')) refresh();
        }}>
          <Label>Name<Input value={name} onChange={event => setName(event.target.value)} autoComplete="name" maxLength={80} required /></Label>
          <Label>Email address<Input value={viewer.email ?? ''} readOnly aria-describedby="account-email-help" /></Label>
          <p className="field-help" id="account-email-help">You sign in with this address. Ask an admin for a new invitation if it changes.</p>
          <NoticeBox error={action.error} message={action.message} />
          <div className="form-actions"><Button disabled={action.pending || !name.trim() || name.trim() === viewer.name} aria-busy={action.pending}>Save name</Button></div>
        </form>
      </section>
      <TeamEmailAlerts base={base} manages={manager(viewer.role)} />
      <section className="content-panel"><PanelHeading title="Password" description="Change it if someone else may know it.">
        <Button variant="outline" onClick={() => { setChanged(false); setChanging(true); }}>Change password</Button></PanelHeading>
        {changed && <div className="panel-note" role="status">Password changed. Your other devices are signed out.</div>}
      </section>
    </div>
    <Closing>{changing && <ChangePassword base={base} email={viewer.email ?? ''} close={() => setChanging(false)} saved={() => { setChanging(false); setChanged(true); }} />}</Closing></>;
}
