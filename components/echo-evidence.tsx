'use client';

import Link from 'next/link';
import { Link2, Plus, Unlink } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { EvidenceKind, EvidenceSource } from '../lib/echo/candidate-model';
import type { Post } from '../lib/echo/model';
import { Closing, day, Loading, Modal, NoticeBox, PageNav, send, useAction, useData } from './echo-ui';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';

type EvidenceList = { sources: EvidenceSource[] };
type SearchPage = { total: number; pageSize: number };

function EvidencePicker({ base, post, kind, linked, close, changed }: {
  base: string; post: Post; kind: EvidenceKind; linked: EvidenceSource[]; close: () => void; changed: () => void;
}) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const action = useAction();
  const params = new URLSearchParams({ q, page: String(page) });
  const posts = useData<SearchPage & { posts: Post[] }>(kind === 'submission' ? base + '/posts?staff=1&sort=newest&' + params : null);
  const observations = useData<SearchPage & EvidenceList>(kind === 'support' ? base + '/support-observations?' + params : null);
  const state = kind === 'submission' ? posts : observations;
  const sources = kind === 'submission' ? posts?.data?.posts.filter(source => source.id !== post.id).map(source => ({
    id: source.id, title: source.title, channel: source.board,
  })) : observations?.data?.sources;

  return <Modal title={kind === 'submission' ? 'Link a submission' : 'Link a support observation'} close={close}>
    <div className="form-stack">
      <Label className="form-stack small">{kind === 'submission' ? 'Search submissions' : 'Search support observations'}
        <Input type="search" value={q} maxLength={120} onChange={e => { setQ(e.target.value); setPage(1); }}/>
      </Label>
      <NoticeBox error={state?.error || action.error} retry={state?.retry} message={action.message}/>
      {!state ? <Loading/> : sources?.length ? <ul className="max-h-64 divide-y overflow-auto rounded-md border">
        {sources.map(source => {
          const already = linked.some(item => item.kind === kind && item.id === source.id);
          return <li key={source.id} className="flex items-center justify-between gap-3 p-3">
            <div className="min-w-0 break-words text-sm">
              {source.title}<p className="text-muted-foreground">{source.channel}</p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={already || action.pending} aria-label={already ? source.title + ' is linked' : 'Link ' + source.title}
              onClick={async () => {
                if (await action.run(() => send(base + '/posts/' + post.id + '/evidence', { id: source.id, kind, linked: true }), 'Evidence linked.')) changed();
              }}>{already ? 'Linked' : 'Link'}</Button>
          </li>;
        })}
      </ul> : !state.error && <p className="muted">No matching sources on this page.</p>}
      {state?.data && <PageNav page={page} change={setPage} total={state.data.total} size={state.data.pageSize}/>}
      <Button type="button" variant="outline" className="justify-self-start" onClick={close}>Done</Button>
    </div>
  </Modal>;
}

function SupportForm({ base, id, close, saved }: { base: string; id: string; close: () => void; saved: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [channel, setChannel] = useState('');
  const [summary, setSummary] = useState('');
  const [reference, setReference] = useState('');
  const action = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() => send(base + '/posts/' + id + '/evidence/capture', {
      id: requestId, channel, summary, sourceReference: reference,
    }));
    if (result) saved();
  }

  return <Modal title="Record a support observation" description="Summarize the observation for staff. Leave out private transcripts and customer identifiers." close={close}>
    <form onSubmit={save} className="form-stack">
      <Label className="form-stack small">Source channel<Input required maxLength={60} value={channel} onChange={e => setChannel(e.target.value)}/></Label>
      <Label className="form-stack small">Summary<Textarea required rows={4} maxLength={800} value={summary} onChange={e => setSummary(e.target.value)}/></Label>
      <Label className="form-stack small">Source reference (optional)<Input maxLength={160} value={reference} onChange={e => setReference(e.target.value)}/></Label>
      <NoticeBox error={action.error}/>
      <div className="form-actions">
        <Button disabled={action.pending} aria-busy={action.pending}>Record and link</Button>
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
      </div>
    </form>
  </Modal>;
}

export function CandidateEvidence({ base, href, post, canWrite }: { base: string; href: string; post: Post; canWrite: boolean }) {
  const [revision, setRevision] = useState(0);
  const [picker, setPicker] = useState<EvidenceKind | 'capture'>();
  const [message, setMessage] = useState('');
  const action = useAction();
  const url = base + '/posts/' + post.id + '/evidence';
  const state = useData<EvidenceList>(url, revision);
  const sources = state?.data?.sources ?? [];
  const close = () => setPicker(undefined);
  const changed = () => setRevision(value => value + 1);

  return <section className="content-panel p-4 min-[701px]:p-6">
    <h2 className="font-semibold">Linked evidence</h2>
    {state?.data && <p className="mt-1 text-sm text-muted-foreground">{sources.length} distinct {sources.length === 1 ? 'source' : 'sources'} · Staff only</p>}
    <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <NoticeBox error={state?.error || action.error} retry={state?.retry} message={message || action.message}/>
      {!state ? <Loading/> : sources.length > 0 ? <ul className="divide-y">
        {sources.map(source => <li key={source.kind + source.id} className="flex items-start justify-between gap-3 py-3">
          <div className="min-w-0 break-words">
            <p className="text-sm font-medium">{source.kind === 'submission' ?
              <Link className="underline underline-offset-4" href={href + '/staff/post/' + source.id}>{source.title}</Link> : source.title}</p>
            <p className="text-sm text-muted-foreground">{source.channel} · {source.author} · <time dateTime={source.createdAt}>{day(source.createdAt)}</time></p>
            {source.sourceReference && <p className="text-sm text-muted-foreground">{source.sourceReference}</p>}
          </div>
          {canWrite && <Button variant="ghost" size="icon" disabled={action.pending} aria-label={'Unlink ' + source.title} title="Unlink evidence"
            onClick={async () => {
              if (await action.run(() => send(url, { id: source.id, kind: source.kind, linked: false }), 'Evidence unlinked.')) {
                setMessage(''); changed();
              }
            }}><Unlink size={16}/></Button>}
        </li>)}
      </ul> : !state.error && <p className="muted">No evidence linked to this candidate.</p>}
      {canWrite && state?.data && <div className="flex min-w-0 flex-wrap gap-2 [&_button]:h-auto [&_button]:min-h-9 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:wrap-anywhere">
        <Button variant="outline" onClick={() => setPicker('submission')}><Link2 size={16}/> Link submission</Button>
        <Button variant="outline" onClick={() => setPicker('support')}>Link support observation</Button>
        <Button variant="outline" onClick={() => setPicker('capture')}><Plus size={16}/> Record support observation</Button>
      </div>}
    </div>
    <Closing>{(picker === 'submission' || picker === 'support') &&
      <EvidencePicker base={base} post={post} kind={picker} linked={sources} close={close} changed={changed}/>}</Closing>
    <Closing>{picker === 'capture' && <SupportForm base={base} id={post.id} close={close} saved={() => {
      setMessage('Support observation linked.'); changed(); close();
    }}/>}</Closing>
  </section>;
}
