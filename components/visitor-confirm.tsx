'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { VisitorAction } from '../lib/echo/model';
import { Empty, NoticeBox, RequestProblem, send, useAction, useNewLink, PageLoading } from './echo-ui';
import { useRecordTitle } from './page-title';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

type Kind = VisitorAction['kind'];
type Details = { email: string; needsName: boolean; kind: Kind; title: string; text: string | null };
export type Confirmed = { kind: Kind; path: string; problem?: string };
const words: Record<Kind, { title: string; button: string; done: string }> = {
  vote: { title: 'Confirm your vote', button: 'Confirm and vote', done: 'Thank you! Your vote is counted.' },
  follow: { title: 'Follow this idea', button: 'Confirm and follow', done: 'You are following this idea.' },
  post: { title: 'Share your idea', button: 'Confirm and share', done: 'Thank you! Your idea is live.' },
  comment: { title: 'Add your comment', button: 'Confirm and post', done: 'Thank you! Your comment is live.' },
};

/** Opened from the email. It shows what will be added, so nobody confirms text they did not write. */
export function VisitorConfirm({ base, href, confirmed }: { base: string; href: string; confirmed: (path: string, message: string) => void }) {
  useNewLink();
  const token = useRef('');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ details?: Details; error?: string; retry?: boolean }>();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<Confirmed>();
  const action = useAction();
  useEffect(() => {
    let alive = true;
    token.current ||= new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
    if (location.hash) history.replaceState(history.state, '', location.pathname);
    (token.current ? send<Details>(base + '/auth/inspect', { token: token.current }) : Promise.reject(new Error('Open the complete link from your email.')))
      .then(details => { if (alive) setState({ details }); }, error => {
        if (alive) setState({ error: error.message, retry: Boolean(token.current) && !(error instanceof RequestProblem && error.status < 500) });
      });
    return () => { alive = false; };
  }, [base, attempt]);
  const back = <Button asChild variant="outline"><Link href={href}>See all feedback</Link></Button>;
  useRecordTitle(usePathname(), !state ? '' : !state.details ? 'This link does not work' : problem ? 'Your email is confirmed' : words[state.details.kind].title);
  if (!state) return <PageLoading label="Opening your link" />;
  const { details } = state;
  if (!details) return <Empty title="This link does not work" description={state.error}
    action={<div className="inline justify-center">{state.retry && <Button onClick={() => { setState(undefined); setAttempt(attempt + 1); }}>Try again</Button>}{back}</div>} />;
  const text = words[details.kind];
  const quote = <blockquote className="confirm-quote">{details.title && <strong>{details.title}</strong>}{details.text && <p className="pre-wrap">{details.text}</p>}</blockquote>;
  if (problem) return <section className="content-panel confirm-panel"><h1>Your email is confirmed</h1><NoticeBox error={problem.problem} />
    {details.text && <><p className="muted">Your text was not added. Copy it to try again.</p>{quote}</>}<div className="form-actions">{back}</div></section>;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(async () => {
      try { return await send<Confirmed>(base + '/auth/confirm', { token: token.current, ...(details?.needsName ? { name } : {}) }); }
      catch (error) {
        if (error instanceof RequestProblem && error.status === 410) setState({ error: error.message });
        throw error;
      }
    });
    if (result?.problem) setProblem(result);
    else if (result) confirmed(result.path, text.done);
  }
  return <section className="content-panel confirm-panel"><h1>{text.title}</h1>{quote}
    <form className="form-stack" method="post" onSubmit={submit}>
      {details.needsName && <Label>Your name<Input autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={80} required /></Label>}
      <p className="field-help">{details.needsName && 'Your name appears next to ideas and comments. '}Confirming as {details.email}. We remember you on this browser for 90 days.</p>
      <NoticeBox error={action.error} />
      <div className="form-actions"><Button disabled={action.pending} aria-busy={action.pending}>{action.pending ? 'One moment…' : text.button}</Button></div>
    </form>
  </section>;
}
