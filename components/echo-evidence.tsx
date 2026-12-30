'use client';

import { Headset, Link2, Plus, Unlink } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { EvidenceKind, EvidenceSource } from '../lib/echo/candidate-model';
import type { Post } from '../lib/echo/model';
import { SearchBox } from './echo-table';
import { Closing, Empty, When, Loading, Modal, NoticeBox, PageNav, send, useAction, useData, useLast, usePaused } from './echo-ui';
import { ButtonGroup, Hint, PanelTop } from './button-group';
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
  const params = new URLSearchParams({ q: usePaused(q), page: String(page) });
  const posts = useData<SearchPage & { posts: Post[] }>(kind === 'submission' ? base + '/posts?staff=1&sort=newest&' + params : null);
  const observations = useData<SearchPage & EvidenceList>(kind === 'support' ? base + '/support-observations?' + params : null);
  const state = kind === 'submission' ? posts : observations;
  const foundPosts = useLast(posts?.data), foundObservations = useLast(observations?.data), found = foundPosts ?? foundObservations;
  function search(value: string) { setQ(value); setPage(1); }
  function clear() { search(''); document.querySelector<HTMLElement>('.list-window input[type=search]')?.focus(); }
  const sources = kind === 'submission' ? foundPosts?.posts.filter(source => source.id !== post.id).map(source => ({
    id: source.id, title: source.title, channel: source.board,
  })) : foundObservations?.sources;

  return <Modal title={kind === 'submission' ? 'Link a submission' : 'Link a support observation'} close={close} list tall escape={() => { if (q) clear(); return Boolean(q); }}>
      <SearchBox clear label={kind === 'submission' ? 'Search submissions' : 'Search support observations'} value={q} onChange={search}/>
      <NoticeBox error={state?.error || action.error} retry={state?.retry} message={action.message}/>
      <div className="list-scroll" key={page} tabIndex={-1}>{!found && !state?.error ? <Loading/> : sources?.length ? <ul className="divide-y">
        {sources.map(source => {
          const already = linked.some(item => item.kind === kind && item.id === source.id);
          return <li key={source.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0 break-words text-sm">
              {source.title}<p className="text-muted-foreground">{source.channel}</p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={already || action.pending} aria-label={already ? source.title + ' is linked' : 'Link ' + source.title}
              onClick={async () => {
                if (await action.run(() => send(base + '/posts/' + post.id + '/evidence', { id: source.id, kind, linked: true }), 'Evidence linked.')) changed();
              }}>{already ? 'Linked' : 'Link'}</Button>
          </li>;
        })}
      </ul> : !state?.error && (q ? <Empty title="Nothing matches" action={<Button type="button" variant="outline" onClick={clear}>Clear search</Button>}/> : <Empty title={kind === 'submission' ? 'No other submissions yet' : 'No support observations yet'}/>)}</div>
      {found && <PageNav page={page} change={setPage} total={found.total} size={found.pageSize}/>}
      <div className="form-actions"><Button type="button" variant="outline" onClick={close}>Done</Button></div>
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

const additions = [
  { kind: 'submission', name: 'Link submission', short: 'Submission', icon: Link2 },
  { kind: 'support', name: 'Link support observation', short: 'Observation', icon: Headset },
  { kind: 'capture', name: 'Record support observation', short: 'Record', icon: Plus },
] as const;

export function CandidateEvidence({ base, post, canWrite, link }: { base: string; post: Post; canWrite: boolean; link: (id: string, title: string) => ReactNode }) {
  const [revision, setRevision] = useState(0);
  const [picker, setPicker] = useState<EvidenceKind | 'capture'>();
  const [message, setMessage] = useState('');
  const action = useAction();
  const url = base + '/posts/' + post.id + '/evidence';
  const state = useData<EvidenceList>(url, revision);
  const sources = state?.data?.sources ?? [];
  const close = () => setPicker(undefined);
  const changed = () => setRevision(value => value + 1);

  return <section className="content-panel evidence">
    <PanelTop title="Linked evidence" note={state?.data && <>{sources.length} distinct {sources.length === 1 ? 'source' : 'sources'} · <span className="whitespace-nowrap">Staff only</span></>}>
      {canWrite && state?.data && <ButtonGroup label="Add evidence">{additions.map(({ kind, name, short, icon: Glyph }) =>
        <Hint key={kind} label={name}><Button type="button" variant="outline" aria-label={name} onClick={() => setPicker(kind)}><Glyph /><span className="group-word">{short}</span></Button></Hint>)}</ButtonGroup>}
    </PanelTop>
    <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <NoticeBox error={state?.error || action.error} retry={state?.retry} message={message || action.message}/>
      {!state ? <Loading/> : sources.length > 0 ? <ul className="divide-y">
        {sources.map(source => <li key={source.kind + source.id} className="flex items-start justify-between gap-3 py-3">
          <div className="min-w-0 break-words">
            <p className="text-sm font-medium">{source.kind === 'submission' ?
              link(source.id, source.title) : source.title}</p>
            <p className="text-sm text-muted-foreground">{source.channel} · {source.author} · <When at={source.createdAt}/></p>
            {source.sourceReference && <p className="text-sm text-muted-foreground">{source.sourceReference}</p>}
          </div>
          {canWrite && <Button variant="ghost" size="icon" disabled={action.pending} aria-label={'Unlink ' + source.title} title="Unlink evidence"
            onClick={async () => {
              if (await action.run(() => send(url, { id: source.id, kind: source.kind, linked: false }), 'Evidence unlinked.')) {
                setMessage(''); changed();
              }
            }}><Unlink size={16}/></Button>}
        </li>)}
      </ul> : !state.error && <p className="muted">Nothing linked yet. Link what customers told you elsewhere.</p>}
    </div>
    <Closing>{(picker === 'submission' || picker === 'support') &&
      <EvidencePicker base={base} post={post} kind={picker} linked={sources} close={close} changed={changed}/>}</Closing>
    <Closing>{picker === 'capture' && <SupportForm base={base} id={post.id} close={close} saved={() => {
      setMessage('Support observation linked.'); changed(); close();
    }}/>}</Closing>
  </section>;
}
