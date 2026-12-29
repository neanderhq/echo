'use client';
import { useState, type FormEvent } from 'react';
import { manager, type Viewer } from '../lib/echo/model';
import { TeamEmailAlerts } from './echo-email';
import { PageHeading } from './app-shell';
import { SettingLine } from './echo-table';
import { EditValue } from './edit-value';
import { Closing, Modal, NoticeBox, send, useAction, useOpenForm } from './echo-ui';
import { SecretInput } from './secret-input';
import { Button } from './ui/button';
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

/** Your own settings, for every role. */
export function ProfilePage({ base, viewer, refresh }: { base: string; viewer: Viewer; refresh: () => void }) {
  return <><PageHeading title="Profile" description="How your team and customers see you." />
    <section className="content-panel">
      <EditValue label="Name" help="It appears on your posts, comments and changes." value={viewer.name} maxLength={80} autoComplete="name" save={async name => { await send(base + '/account', { name }); refresh(); return true; }} />
      <SettingLine label="Email address" help="You sign in with this address. Ask an admin for a new invitation if it changes."><span className="setting-value">{viewer.email}</span></SettingLine>
      <SettingLine label="Role" help={roleHelp[viewer.role]}><span className="setting-value capitalize">{viewer.role}</span></SettingLine>
    </section></>;
}
const roleHelp = {
  admin: 'You manage people, boards, feedback and everything in Settings.', manager: 'You organize feedback and publish releases.',
  contributor: 'You see the team’s feedback and add internal notes.', customer: 'You share feedback on the public page.',
};
export function PasswordPage({ base, viewer }: { base: string; viewer: Viewer }) {
  const [changing, setChanging] = useOpenForm('change-password');
  const [changed, setChanged] = useState(false);
  return <><PageHeading title="Password" description="What you use to sign in with your email address." />
    <section className="content-panel">
      <SettingLine label="Password" help="Change it if someone else may know it. Your other devices are signed out.">
        <Button variant="outline" onClick={() => { setChanged(false); setChanging(true); }}>Change password</Button></SettingLine>
      {changed && <div className="panel-note" role="status">Password changed. Your other devices are signed out.</div>}
    </section>
    <Closing>{changing && <ChangePassword base={base} email={viewer.email ?? ''} close={() => setChanging(false)} saved={() => { setChanging(false); setChanged(true); }} />}</Closing></>;
}
export function NotificationsPage({ base, viewer }: { base: string; viewer: Viewer }) {
  return <><PageHeading title="Notifications" description="When we email you about feedback." />
    <TeamEmailAlerts base={base} manages={manager(viewer.role)} /></>;
}
