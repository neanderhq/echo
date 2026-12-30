'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthMessage, PasswordField } from './auth';
import { AuthPage } from './page-title';
import { authTagline, send, useAction } from './echo-ui';

type Answer = { path?: string; workspaces?: { slug: string; name: string }[] };

/** The team's way in: the homepage, and any team address opened while signed out. */
export function TeamSignIn({ workspace, workspaceName, email: mail, onSignedIn }: {
  workspace?: string; workspaceName?: string; email: boolean; onSignedIn?: () => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [choices, setChoices] = useState<{ slug: string; name: string }[]>();
  const [notice, setNotice] = useState('');
  // Until the page can handle the click, the button waits and typed text stays.
  const [ready, setReady] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const typed = new FormData(form.current ?? undefined);
    setEmail(String(typed.get('email') ?? '')); setPassword(String(typed.get('password') ?? '')); setReady(true);
  }, []);
  const field = useRef<HTMLInputElement>(null);
  const action = useAction();
  async function signIn(chosen = workspace) {
    setNotice('');
    const answer = await action.run(() => send<Answer>('/api/team/login', { email, password, workspace: chosen }));
    if (answer?.workspaces) setChoices(answer.workspaces);
    else if (answer?.path) {
      if (onSignedIn) onSignedIn();
      else location.assign(answer.path);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void signIn();
  }
  async function mailLink(kind: 'reset' | 'sign-in', sent: string) {
    setNotice('');
    if (!field.current?.validity.valid || !email) {
      action.setError('Enter your email address first.');
      field.current?.focus();
      return;
    }
    if (await action.run(() => send('/api/onboarding/' + kind, { email, workspace }))) setNotice(sent);
  }
  if (choices) {
    return (
      <AuthPage title="Choose a workspace" description="You belong to more than one company." footer={authTagline}
        options={<button type="button" data-action="secondary" disabled={action.pending} onClick={() => setChoices(undefined)}>Back to sign in</button>}>
        <div data-auth-form="">
          {action.error && <AuthMessage>{action.error}</AuthMessage>}
          {choices.map(choice => <button key={choice.slug} type="button" data-action="secondary" disabled={action.pending}
            onClick={() => void signIn(choice.slug)}>{choice.name}</button>)}
        </div>
      </AuthPage>
    );
  }
  return (
    <AuthPage page="Sign in" title="Welcome back" description={workspaceName ? `Sign in to ${workspaceName}.` : 'Sign in to your team’s workspace.'} footer={authTagline}
      options={<>
        {mail && <button type="button" data-action="secondary" disabled={action.pending}
          onClick={() => void mailLink('sign-in', 'If this address belongs to a team account, a sign-in link is on its way.')}>Email me a sign-in link</button>}
        {!workspace && <Link href="/start" data-action="secondary">Create a company workspace</Link>}
      </>}>
      <form ref={form} data-auth-form="" method="post" onSubmit={submit}>
        <div data-auth-field="">
          <label htmlFor="email">Email address</label>
          <input ref={field} id="email" name="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} />
        </div>
        <PasswordField autoComplete="current-password" maxLength={128} value={password} onChange={e => setPassword(e.target.value)}>
          {mail && <button type="button" data-auth-link="" disabled={action.pending}
            onClick={() => void mailLink('reset', 'If this address belongs to an account, a link to choose a new password is on its way.')}>Forgot password?</button>}
        </PasswordField>
        {action.error && <AuthMessage>{action.error}</AuthMessage>}
        {notice && <AuthMessage kind="notice">{notice}</AuthMessage>}
        <button type="submit" data-action="primary" disabled={action.pending || !ready} aria-busy={action.pending}>{action.pending ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </AuthPage>
  );
}
