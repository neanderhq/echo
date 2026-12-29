'use client';
import { useState, type FormEvent } from 'react';
import { Download, Plus, Users } from 'lucide-react';
import { manager, type Post, type Viewer } from '../lib/echo/model';
import { Closing, When, Empty, Loading, Modal, NoticeBox, PageNav, RequestProblem, send, useAction, useData, useLeave, useOpenForm } from './echo-ui';
import { ButtonGroup, IconButton, PanelTop } from './button-group';
import { InitialsAvatar } from './initials-avatar';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';

type Voter = { id: string; name: string; email: string; voted_at: string | null; added_by: string | null; added_by_id: string | null; note: string | null };
type Voters = { voters: Voter[]; total: number; page: number; pageSize: number };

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
  return <Modal drawer title="Add a vote for a customer" description="For someone who asked for this in a call, a message or a meeting. It counts once per person." close={leave}>{question}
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
  const { data, error, retry } = useData<Voters>(open ? url + '?page=' + page : null, revision) ?? {};
  const removal = useAction();
  return <section className="content-panel detail-side"><PanelTop title="Voters" note={<>{post.votes} {post.votes === 1 ? 'person' : 'people'} voted.</>}>
      <ButtonGroup label="Voters"><IconButton label="See who voted" onClick={() => setOpen(true)}><Users /></IconButton>
        {!post.archived && <IconButton label="Add a vote for a customer" onClick={() => { setMessage(''); setAdding(true); }}><Plus /></IconButton>}</ButtonGroup></PanelTop>
    {!open && <NoticeBox message={message} />}
    <Closing>{open && <Modal drawer title="Who voted" description={post.title} close={() => setOpen(false)}>
      <div className="form-stack">
        {manager(viewer.role) && <Button asChild variant="outline" className="justify-self-start"><a href={url + '?format=csv'} download><Download size={16} /> Export CSV</a></Button>}
        {error ? <NoticeBox error={error} retry={retry} /> : !data ? <Loading /> : data.voters.length ? <><div className="voter-list">{data.voters.map(voter =>
          <article key={voter.id}><InitialsAvatar id={voter.id} name={voter.name} size="small" />
            <div className="grow"><h3>{voter.name}</h3><p>{voter.email}</p>{voter.added_by && <p>Added by {voter.added_by}{voter.note && <> · {voter.note}</>}</p>}</div>
            <div className="voter-end">{voter.voted_at && <When at={voter.voted_at}/>}
              {voter.added_by && (manager(viewer.role) || voter.added_by_id === viewer.id) && <Button variant="link" className="inline-action text-destructive" aria-label={'Remove the vote for ' + voter.name} onClick={() => setRemoving(voter)}>Remove</Button>}</div>
          </article>)}</div><PageNav page={data.page} size={data.pageSize} total={data.total} change={setPage} /></> : <Empty title="No votes yet" />}
      </div>
    </Modal>}</Closing>
    <Closing>{adding && <AddVote url={url} close={() => setAdding(false)} added={text => { setMessage(text); setAdding(false); refresh(); }} />}</Closing>
    <Closing>{removing && <Modal title={'Remove the vote for ' + removing.name + '?'} description="It no longer counts. They are not told, and you can add it again." close={() => setRemoving(undefined)}>
      <NoticeBox error={removal.error} />
      <div className="form-actions"><Button variant="outline" onClick={() => setRemoving(undefined)}>Cancel</Button>
        <Button variant="destructive" disabled={removal.pending} onClick={async () => { if (await removal.run(() => send(url + '/' + removing.id, undefined, 'DELETE'))) { setRemoving(undefined); refresh(); } }}>Remove vote</Button></div>
    </Modal>}</Closing>
  </section>;
}
