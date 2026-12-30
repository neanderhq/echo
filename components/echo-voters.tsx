'use client';
import { useState, type FormEvent } from 'react';
import { Download, Plus, Users } from 'lucide-react';
import { manager, type Post, type Viewer } from '../lib/echo/model';
import { Closing, When, Empty, Loading, Modal, NoticeBox, PageNav, RequestProblem, send, useAction, useData, useLast, useLeave, useOpenForm, usePaused } from './echo-ui';
import { SearchBox } from './echo-table';
import { ButtonGroup, Hint, IconButton, PanelTop } from './button-group';
import { InitialsAvatar } from './initials-avatar';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';

type Voter = { id: string; name: string; email: string; voted_at: string | null; added_by: string | null; added_by_id: string | null; note: string | null };
/** `total` counts the matches of a search, `all` everyone. */
type Voters = { voters: Voter[]; total: number; all: number; page: number; pageSize: number };

/** A list this short needs no search. */
const fewVoters = 8;

function AddVote({ url, close, added }: { url: string; close: () => void; added: (message: string) => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(false);
  const [isNew, setNew] = useState(false);
  const action = useAction();
  const { leave, question } = useLeave(Boolean(email || name || note), close);
  async function save(event: FormEvent) {
    event.preventDefault();
    const saved = await action.run(async () => {
      try { return await send<{ name: string; emailed?: boolean }>(url, { email, note, notify, ...(name.trim() ? { name } : {}) }); }
      catch (error) {
        if (error instanceof RequestProblem && error.status === 422) setNew(true);
        throw error;
      }
    });
    if (saved) added(saved.emailed === false ? `The vote for ${saved.name} was added, but the email could not be sent.` : `Vote added for ${saved.name}.`);
  }
  return <Modal drawer title="Add a vote for a customer" description="For someone who asked for this in a call, a message or a meeting. It counts once per person." close={leave} asks>{question}
    <form className="form-stack" onSubmit={save}>
      <Label>Customer’s email<Input type="email" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} required autoFocus /></Label>
      <Label>Name {isNew ? '' : '(only for someone new)'}<Input value={name} onChange={event => setName(event.target.value)} maxLength={80} required={isNew} /></Label>
      <Label>Note for the team (optional)<Textarea rows={3} value={note} onChange={event => setNote(event.target.value)} maxLength={500} placeholder="Where they asked for it" /></Label>
      <Label className="check-label"><Checkbox checked={notify} onCheckedChange={checked => setNotify(checked === true)} /> Email them about this vote</Label>
      <p className="field-help">{notify ? 'They get one email now. Later status emails follow once they have confirmed their address.' : 'They hear nothing, not even when the status changes.'}</p>
      <NoticeBox error={action.error} />
      <div className="form-actions"><Button type="button" variant="outline" onClick={leave}>Cancel</Button>
        <Button disabled={action.pending} aria-busy={action.pending}>Add vote</Button></div>
    </form>
  </Modal>;
}

/** Everyone who voted, for the team only. */
export function PostVoters({ post, base, viewer, refresh, revision }: { post: Post; base: string; viewer: Viewer; refresh: () => void; revision: number }) {
  const url = base + '/posts/' + post.id + '/voters';
  const [open, setOpen] = useOpenForm('voters');
  const [adding, setAdding] = useOpenForm('add-vote');
  const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState<Voter>();
  const [message, setMessage] = useState('');
  const [q, setQ] = useState('');
  const asked = usePaused(q.trim());
  const { data: fresh, error, retry } = useData<Voters>(open ? url + '?' + new URLSearchParams({ page: String(page), ...(asked && { q: asked }) }) : null, revision) ?? {};
  const data = useLast(fresh), all = data?.all ?? post.votes, searching = Boolean(q) || all > fewVoters;
  const everyone = all === 1 ? 'Export the only voter' : `Export all ${all.toLocaleString('en')} voters`;
  function search(value: string) { setQ(value); setPage(1); }
  function clear() { search(''); document.querySelector<HTMLElement>('.list-window input[type=search]')?.focus(); }
  function show() { search(''); setOpen(true); }
  const removal = useAction();
  return <section className="content-panel detail-side"><PanelTop title="Voters" note={<>{post.votes} {post.votes === 1 ? 'person' : 'people'} voted.</>}>
      <ButtonGroup label="Voters"><IconButton label="See who voted" onClick={show}><Users /></IconButton>
        {!post.archived && <IconButton label="Add a vote for a customer" onClick={() => { setMessage(''); setAdding(true); }}><Plus /></IconButton>}</ButtonGroup></PanelTop>
    {!open && <NoticeBox message={message} />}
    <Closing>{open && <Modal list tall={searching} title="Who voted" description={post.title} close={() => setOpen(false)}
      escape={() => { if (q) clear(); return Boolean(q); }}
      actions={manager(viewer.role) && all > 0 && <Hint label={everyone}><Button asChild variant="outline" className="export-button"><a href={url + '?format=csv'} download aria-label={'Export CSV. ' + everyone + '.'}><Download size={16} /><span>Export CSV</span></a></Button></Hint>}>
      {searching && <SearchBox clear label="Search by name or email" value={q} onChange={search} />}
      <span className="sr-only" role="status">{asked && fresh ? `${fresh.total} ${fresh.total === 1 ? 'voter matches' : 'voters match'}` : ''}</span>
      <div className="list-scroll" key={page + asked} tabIndex={-1}>
        {error ? <NoticeBox error={error} retry={retry} /> : !data ? <Loading /> : data.voters.length ? <div className="voter-list">{data.voters.map(voter =>
          <article key={voter.id}><InitialsAvatar id={voter.id} name={voter.name} size="small" />
            <div className="grow"><h3>{voter.name}</h3><p>{voter.email}</p>{voter.added_by && <p>Added by {voter.added_by}{voter.note && <> · {voter.note}</>}</p>}</div>
            <div className="voter-end">{voter.voted_at && <When at={voter.voted_at}/>}
              {voter.added_by && (manager(viewer.role) || voter.added_by_id === viewer.id) && <Button variant="link" className="inline-action text-destructive" aria-label={'Remove the vote for ' + voter.name} onClick={() => setRemoving(voter)}>Remove</Button>}</div>
          </article>)}</div> : asked ? <Empty title="No voters match" description="Check the spelling, or search for a part of the name or email." action={<Button variant="outline" onClick={clear}>Clear search</Button>} /> : <Empty title="No votes yet" />}
      </div>
      {data && !error && <PageNav page={data.page} size={data.pageSize} total={data.total} change={setPage} />}
    </Modal>}</Closing>
    <Closing>{adding && <AddVote url={url} close={() => setAdding(false)} added={text => { setMessage(text); setAdding(false); refresh(); }} />}</Closing>
    <Closing>{removing && <Modal question title={'Remove the vote for ' + removing.name + '?'} description="It no longer counts. They are not told, and you can add it again." close={() => setRemoving(undefined)}>
      <NoticeBox error={removal.error} />
      <div className="form-actions"><Button variant="outline" onClick={() => setRemoving(undefined)}>Cancel</Button>
        <Button variant="destructive" disabled={removal.pending} onClick={async () => { if (await removal.run(() => send(url + '/' + removing.id, undefined, 'DELETE'))) { setRemoving(undefined); refresh(); } }}>Remove vote</Button></div>
    </Modal>}</Closing>
  </section>;
}
