'use client';
import { CandidateEvidence } from './echo-evidence';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Label } from './ui/label';
import { Checkbox } from './ui/checkbox';
import { Choice, ChoiceItem } from './echo-choice';
import { FileButton, RowMenu } from './echo-table';
import { DropdownMenuItem, DropdownMenuSeparator } from './ui/dropdown-menu';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Archive, ArrowLeft, Bell, BellOff, Eye, FileText, GitMerge, LockKeyhole, Maximize2, Paperclip, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import { manager, priorities,statuses,statusNames, type Attachment, type Board, type Comment, type Post, type Priority, type Status, type StatusEmailOutcome, type Viewer } from '../lib/echo/model';
import { Hint, IconButton, PanelTop } from './button-group';
import { InitialsAvatar } from './initials-avatar';
import { CancelButton, Closing, api,When,Loading,Modal,NoticeBox,plainClick,RequestProblem,send,splitWords,type Saved,StatusBadge,StatusPill,useAction,useData,useLeave,useOpenForm,useParticipation,type Identify, PageLoading } from './echo-ui';
import { Vote } from './echo-lists';
import { PostVoters } from './echo-voters';

type DetailPages={discussion:Comment[];attachments:Attachment[];discussionAfter:string|null;attachmentsAfter:string|null};
export type Detail=DetailPages&{post:Post;merged:{id:string;title:string;version:number}[];canArchive:boolean;canManage:boolean};
type Shared={base:string;href:string;boards:Board[];viewer:Viewer|null;revision:number;refresh:()=>void;identify?:Identify};

type TriageResult = {id:string;emailQueued:number;emailOutcome?:StatusEmailOutcome};
const queuedMessage=(count:number)=>count===1?'1 feedback email queued.':count+' feedback emails queued.';

function triageMessage({emailQueued,emailOutcome}:TriageResult) {
  switch (emailOutcome) {
    case 'ineligible': return 'Status updated. Nobody was emailed.';
    case 'queued': return queuedMessage(emailQueued);
    default: return 'Details saved.';
  }
}

function Triage({post,boards,base,close,refresh,saved}:{post:Post;boards:Board[];base:string;close:()=>void;refresh:()=>void;saved:(message:string)=>void}){
  const [version]=useState(post.version);
  const [status,setStatus]=useState<Status>(post.status);
  const [notifyCustomers,setNotifyCustomers]=useState(true);
  const [priority,setPriority]=useState<Priority>(post.priority??'normal');
  const [owner,setOwner]=useState(post.owner_id??'');
  const [category,setCategory]=useState(post.category_id??'');
  const [tags,setTags]=useState(post.tags?.join(', ')??'');
  const members=useData<Viewer[]>(base+'/staff');
  const statusChanged=status!==post.status;
  const preview=useData<{eligibleRecipients:number}>(base+'/posts/'+post.id+'/status-email-preview');
  const eligible=preview?.data?.eligibleRecipients;
  const board=boards.find(b=>b.id===post.board_id);
  const needsRecipientPreview=statusChanged&&notifyCustomers&&eligible===undefined;
  let recipientMessage='Checking who gets an email…';
  if (preview?.error) recipientMessage='Could not check who gets an email. Untick the box to save without emails.';
  if (eligible===0) recipientMessage=board?.audience==='staff'?'This staff-only board is hidden from customers.':
    'Nobody who voted has email updates turned on.';
  if (eligible!==undefined && eligible>0) recipientMessage=eligible===1?'1 person gets an email.':eligible+' people get an email.';
  const action=useAction();
  async function save(e:FormEvent){
    e.preventDefault();
    if (needsRecipientPreview) return;
    const result=await action.run(async()=>{
      try {
        return await send<TriageResult>(base+'/posts/'+post.id+'/triage',{
          version,status,priority,owner:owner||null,category:category||null,tags:splitWords(tags),notifyCustomers,
        });
      } catch (error) {
        if(error instanceof RequestProblem&&error.status===409)refresh();
        throw error;
      }
    });
    if(result){
      saved(triageMessage(result));
      refresh();close();
    }
  }
  return <Modal drawer title="Edit details" description="Status and category are visible to people who can read this post." close={close}>
   <form className="form-stack" onSubmit={save}>
    <div className="form-grid">
     <Choice label="Status" value={status} onValueChange={next=>setStatus(next as Status)}>{statuses.map(s=><ChoiceItem value={s} key={s}>{statusNames[s]}</ChoiceItem>)}</Choice>
     <Choice label="Priority" value={priority} onValueChange={next=>setPriority(next as Priority)}>{priorities.map(s=><ChoiceItem value={s} key={s}>{s[0].toUpperCase()+s.slice(1)}</ChoiceItem>)}</Choice>
    </div>
    <Choice label="Owner" value={owner} onValueChange={next=>setOwner(next)}><ChoiceItem value="">Unassigned</ChoiceItem>{owner&&!members?.data?.some(m=>m.id===owner)&&<ChoiceItem value={owner}>{post.owner??'Current owner'}</ChoiceItem>}
     {members?.data?.map(m=><ChoiceItem value={m.id} key={m.id}><InitialsAvatar id={m.id} name={m.name} size="tiny"/>{m.name}</ChoiceItem>)}</Choice>
    <Choice label="Category" value={category} onValueChange={next=>setCategory(next)}><ChoiceItem value="">Uncategorized</ChoiceItem>{board?.categories.map(c=><ChoiceItem value={c.id} key={c.id}>{c.name}</ChoiceItem>)}</Choice>
    {statusChanged&&<div className="rounded-md border bg-muted/30 p-3">
      <div className="flex min-h-8 items-center gap-2">
        <Checkbox id="email-status-voters" checked={notifyCustomers}
          onCheckedChange={value=>setNotifyCustomers(value===true)} aria-describedby="email-status-voters-help"/>
        <Label htmlFor="email-status-voters">Email people who voted</Label>
      </div>
      <p className="text-sm text-muted-foreground" id="email-status-voters-help" role="status">{recipientMessage}</p>
    </div>}
    <Label>Tags<Input value={tags} maxLength={400} onChange={e=>setTags(e.target.value)} placeholder="Comma-separated tags"/></Label>
    <NoticeBox error={action.error||members?.error}/>
    <div className="form-actions"><CancelButton/><Button disabled={action.pending||!members?.data||needsRecipientPreview}>Save details</Button></div>
   </form>
  </Modal>;
}
function EditPost({post,boards,base,close,refresh}:{post:Post;boards:Board[];base:string;close:()=>void;refresh:()=>void}){
  const [version]=useState(post.version);
  const [title,setTitle]=useState(post.title);
  const [body,setBody]=useState(post.body);
  const [board,setBoard]=useState(post.board_id);
  const [category,setCategory]=useState(post.category_id??'');
  const action=useAction();
  const chosen=boards.find(b=>b.id===board), moved=board!==post.board_id;
  const {leave,question}=useLeave(title!==post.title||body!==post.body||moved||category!==(post.category_id??''),close);
  return <Modal drawer title="Edit post" description="Votes, comments and links stay. Nobody is notified." close={leave} asks>{question}
    <form className="form-stack" onSubmit={async (event:FormEvent)=>{
      event.preventDefault();
      if(await action.run(()=>send(base+'/posts/'+post.id+'/edit',{version,title,body,board,category:category||null}))){refresh();close();}
    }}>
      <Label>Title<Input value={title} onChange={e=>setTitle(e.target.value)} minLength={4} maxLength={120} required/></Label>
      <Label>Details<Textarea className="min-h-40" rows={8} value={body} onChange={e=>setBody(e.target.value)} minLength={10} maxLength={6000} required/></Label>
      <Choice label="Board" value={board} onValueChange={next=>{setBoard(next);setCategory(next===post.board_id?post.category_id??'':'');}}>{boards.map(b=><ChoiceItem key={b.id} value={b.id}>{b.name}</ChoiceItem>)}</Choice>
      {moved&&chosen&&<p className="field-help">{chosen.audience==='public'?'Anyone can read this board, so the post, its public comments and its files become public.':
        `Only ${chosen.audience==='staff'?'the team':'the team and invited customers'} can open this board. Everyone else loses sight of the post, including people who voted, and gets no more updates about it.`}</p>}
      <Choice label="Category" value={category} onValueChange={setCategory}><ChoiceItem value="">Uncategorized</ChoiceItem>{chosen?.categories.map(c=><ChoiceItem value={c.id} key={c.id}>{c.name}</ChoiceItem>)}</Choice>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><Button type="button" variant="outline" onClick={leave}>Cancel</Button><Button disabled={action.pending} aria-busy={action.pending}>{moved?'Save and move':'Save post'}</Button></div>
    </form>
  </Modal>;
}
function MergeDialog({post,base,close,refresh,openTarget}:{post:Post;base:string;close:()=>void;refresh:()=>void;openTarget:(id:string)=>void}){
  const [draft,setDraft]=useState('');
  const [q,setQ]=useState('');
  const [page,setPage]=useState(1);
  const [target,setTarget]=useState<Post>();
  const {data,error,retry}=useData<{posts:Post[];total:number;pageSize:number}>(base+'/posts?'+new URLSearchParams({staff:'1',board:post.board_id,q,page:String(page)}))??{};
  const action=useAction();
  async function merge(){
    if(!target)return;
    const result=await action.run(()=>send(base+'/posts/'+post.id+'/merge',{version:post.version,target:target.id,targetVersion:target.version}));
    if(result){refresh();close();openTarget(target.id);}
  }
  return <Modal drawer title="Merge duplicate" description="Choose the post that stays visible. Original contributions can be restored by unmerging." close={close}>
    <div className="form-stack">
      <form className="inline" onSubmit={e=>{e.preventDefault();setQ(draft);setPage(1);setTarget(undefined);}}>
        <Label className="grow">Find a post<Input type="search" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={120}/></Label><Button variant="outline">Search</Button>
      </form>
      {error?<NoticeBox error={error} retry={retry}/>:!data?<Loading/>:<>
        <Choice label="Keep this post" value={target?.id??''} onValueChange={next=>setTarget(data.posts.find(p=>p.id===next))}><ChoiceItem value="">Select a post</ChoiceItem>
          {data.posts.filter(p=>p.id!==post.id).map(p=><ChoiceItem key={p.id} value={p.id}>{p.title}</ChoiceItem>)}</Choice>
        {data.total>data.pageSize&&<div className="inline"><Button variant="outline" disabled={page===1} onClick={()=>{setPage(page-1);setTarget(undefined);}}>Previous</Button><Button variant="outline" disabled={page*data.pageSize>=data.total} onClick={()=>{setPage(page+1);setTarget(undefined);}}>Next</Button></div>}
      </>}
      {target&&<p className="plain-note">“{post.title}” will point to “{target.title}”.</p>}
      <NoticeBox error={action.error}/>
      <div className="form-actions"><CancelButton/><Button disabled={!target||action.pending} onClick={merge}>Confirm merge</Button></div>
    </div>
  </Modal>;
}

/** Tells the open post that a comment, reply or edit holds text that is not saved. */
const Typed=createContext<(form:string,typed:boolean)=>void>(()=>{});

function CommentForm({base,post,viewer,identify,refresh,comment,parent,internal=false,done,readers,toggle}:{/** Who will read it, said to the team. */readers?:string;toggle?:ReactNode;viewer:Viewer|null;identify?:Identify;base:string;post:Post;refresh:()=>void;comment?:Comment;parent?:string;internal?:boolean;done?:()=>void}){
  const [body,setBody]=useState(comment?.body??'');
  const request=useRef<{body:string;internal:boolean;key:string}>(null);
  const id=useId(), typed=useContext(Typed), changed=body.trim()!==(comment?.body??'').trim();
  useEffect(()=>{typed(id,changed);return ()=>typed(id,false);},[typed,id,changed]);
  const action=useParticipation(base,viewer,identify);
  // Belongs to the kind of comment it was about, so emails about a public one never seem to come from a staff-only note.
  const [message,setMessage]=useState({text:'',internal:false});
  const label=comment?'Edit comment':parent?'Reply':internal?'Internal note':'Your comment';
  return <form className="form-stack comment-form" onSubmit={async e=>{
    e.preventDefault();
    const saved=({emailQueued}:Saved)=>{
      setMessage({text:emailQueued?queuedMessage(emailQueued):comment?'Comment updated.':internal?'Internal note saved. No one was emailed.':'Comment saved.',internal});
      request.current=null;
      setBody('');refresh();done?.();
    };
    if(request.current?.body!==body||request.current.internal!==internal) request.current={body,internal,key:crypto.randomUUID()};
    const {key}=request.current;
    if(!comment&&!internal) return action.submit({kind:'comment',post:post.id,body,parent:parent??null,key},saved);
    const result=await action.run(()=>send<Saved>(base+'/posts/'+post.id+'/comments'+(comment?'/'+comment.id:''),
      comment?{body,version:comment.version}:{body,parent:parent??null,internal,key}));
    if(result)saved(result);
  }}>
    <div className="comment-field"><div><Label htmlFor={id}>{label}</Label>{readers&&<small id={id+'-readers'} aria-live="polite">{internal?<LockKeyhole size={13} aria-hidden/>:<Eye size={13} aria-hidden/>}{readers}</small>}</div>
      <Textarea id={id} aria-describedby={readers?id+'-readers':undefined} value={body} onChange={e=>setBody(e.target.value)} rows={parent||comment?2:3} required maxLength={3000} placeholder={internal?'Visible to workspace staff only':'Add to the discussion'}/></div>
    <NoticeBox error={action.error} message={message.internal===internal?message.text:undefined}/>
    <div className="form-actions">{toggle}{done&&<Button type="button" variant="outline" onClick={done}>Cancel</Button>}
      <Button disabled={action.pending}>{internal&&!parent&&<LockKeyhole size={16}/>}{comment?'Save comment':parent?'Post reply':internal?'Add internal note':'Post comment'}</Button></div>
  </form>;
}
function useDetailPage<K extends 'discussion'|'attachments'>(data:Detail, url:string, staffView:boolean, key:K, refresh:()=>void){
  const cursorKey=`${key}After` as const;
  const [loaded,setLoaded]=useState<{seed:Detail;rows:DetailPages[K];after:string|null}>();
  const page=loaded?.seed===data?loaded:{rows:data[key],after:data[cursorKey]};
  const action=useAction();
  async function more(){
    if(!page.after)return;
    const query=new URLSearchParams({[cursorKey]:page.after});
    if(staffView)query.set('staff','1');
    const next=await action.run(async()=>{
      try { return await api<DetailPages>(url+'?'+query); }
      catch(error){
        if(!(error instanceof RequestProblem)||error.status!==409)throw error;
        refresh();
      }
    });
    if(next)setLoaded({seed:data,rows:[...page.rows,...next[key]] as DetailPages[K],after:next[cursorKey]});
  }
  return {...page,more,pending:action.pending,error:action.error};
}
function RemoveComment({comment,base,post,refresh,close}:{comment:Comment;base:string;post:Post;refresh:()=>void;close:()=>void}){
  const action=useAction();
  return <Modal question title="Remove this comment?" description="Its text is deleted and cannot be restored. Replies stay, and the activity log records the removal." close={close}>
    <div className="form-stack"><blockquote className="confirm-quote"><strong>{comment.author}</strong><p className="pre-wrap">{comment.body}</p></blockquote>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><Button variant="outline" onClick={close}>Cancel</Button>
        <Button variant="destructive" disabled={action.pending} onClick={async()=>{
          if(await action.run(()=>send(base+'/posts/'+post.id+'/comments/'+comment.id,undefined,'DELETE'))){close();refresh();}
        }}>{action.pending?'Removing…':'Remove comment'}</Button></div></div>
  </Modal>;
}
function Discussion({data,boards,base,url,refresh,viewer,staffView,identify}:{
 data:Detail;boards:Board[];base:string;url:string;refresh:()=>void;viewer:Viewer|null;staffView:boolean;identify?:Identify;
}){
  const [editing,setEditing]=useState('');
  const [reply,setReply]=useState('');
  const [internal,setInternal]=useState(false);
  const [removing,setRemoving]=useState<Comment>();
  const page=useDetailPage(data,url,staffView,'discussion',refresh);
  const audience=boards.find(b=>b.id===data.post.board_id)?.audience;
  const readers=!staffView?undefined:internal||audience==='staff'?'Only your team can read this':audience==='custom'?'Invited customers can read this':'Customers can read this';
  const rows=page.rows;
  const replies=new Map<string,Comment[]>();
  for(const c of rows) {
    if(!c.parent_id) continue;
    const siblings=replies.get(c.parent_id);
    if(siblings)siblings.push(c);
    else replies.set(c.parent_id,[c]);
  }
  const ids=new Set(rows.map(c=>c.id));
  const row=(c:Comment,child=false)=>c.removed?<p className={`comment muted ${child?'reply':''}`}>This comment was removed by the team.</p>:<article className={`comment ${child?'reply':''} ${c.internal?'internal':''}`} key={c.id}>
    <InitialsAvatar id={c.author_id} name={c.author} size="small"/>
    <div className="comment-content"><header><strong>{c.author}</strong><When at={c.created_at}/>{c.internal&&<Badge variant="secondary">Internal</Badge>}{c.edited_at&&<small>Edited</small>}</header>
      {editing===c.id?<CommentForm viewer={viewer} identify={identify} base={base} post={data.post} refresh={refresh} comment={c} done={()=>setEditing('')}/>:<p className="pre-wrap">{c.body}</p>}
      {!data.post.archived&&editing!==c.id&&<div className="inline">{!child&&!c.parent_id&&<Button variant="link" className="inline-action" onClick={()=>setReply(reply===c.id?'':c.id)}>Reply</Button>}
        {viewer&&(viewer.id===c.author_id||manager(viewer.role))&&<Button variant="link" className="inline-action" aria-label={'Edit comment by '+c.author} onClick={()=>setEditing(c.id)}>Edit</Button>}
        {staffView&&manager(viewer?.role)&&<Button variant="link" className="inline-action text-destructive" aria-label={'Remove comment by '+c.author} onClick={()=>setRemoving(c)}>Remove</Button>}</div>}
      {reply===c.id&&<CommentForm viewer={viewer} identify={identify} base={base} post={data.post} refresh={refresh} parent={c.id} internal={Boolean(c.internal)} done={()=>setReply('')}/>}
    </div>
  </article>;
  return <section className="discussion content-panel"><PanelTop title="Discussion" note={<>{data.post.comments} public {data.post.comments===1?'comment':'comments'}</>}/>
    {rows.length?<div className="comments">{rows.filter(c=>!c.parent_id||!ids.has(c.parent_id)).map(c=><div key={c.id}>{row(c)}{replies.get(c.id)?.map(r=>row(r,true))}</div>)}</div>
      :<p className="panel-padded muted">Be the first to add context.</p>}
    {page.after&&<Button variant="outline" disabled={page.pending} onClick={page.more}>Load more comments</Button>}
    <NoticeBox error={page.error}/>
    <Closing>{removing&&<RemoveComment comment={removing} base={base} post={data.post} refresh={refresh} close={()=>setRemoving(undefined)}/>}</Closing>
    {!data.post.archived&&<div className={internal?'comment-compose internal':'comment-compose'}>
      <CommentForm viewer={viewer} identify={identify} base={base} post={data.post} refresh={refresh} internal={internal} readers={readers}
        toggle={staffView&&<Label className="check-label"><Checkbox checked={internal} onCheckedChange={checked=>setInternal(checked===true)}/> Staff-only note</Label>}/>
    </div>}
  </section>;
}
const fileRules='PNG, JPEG, PDF or text · up to 2 MB';
const fileTypes='image/png,image/jpeg,application/pdf,text/plain';
function Attachments({data,base,url,refresh,viewer,staffView}:{data:Detail;base:string;url:string;refresh:()=>void;viewer:Viewer|null;staffView:boolean}){
  const [file,setFile]=useState<File>();
  const [removing,setRemoving]=useState<{id:string;name:string}>();
  const action=useAction();
  const page=useDetailPage(data,url,staffView,'attachments',refresh);
  async function uploadFile(e:FormEvent){
    e.preventDefault();
    if(!file)return;
    const result=await action.run(async()=>{
      if(file.size>2097152)throw new Error('Choose a file up to 2 MB.');
      if(!fileTypes.split(',').includes(file.type))throw new Error('Choose a PNG, JPEG, PDF or text file.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      const chunks:string[]=[];
      for(let i=0;i<bytes.length;i+=8192)chunks.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
      return send(base+'/posts/'+data.post.id+'/files',{name:file.name,mime:file.type,data:btoa(chunks.join(''))});
    },'Attachment saved.');
    if(result){setFile(undefined);refresh();}
  }
  const canAdd=viewer&&!data.post.archived&&(viewer.id===data.post.author_id||staffView);
  return <section className="content-panel detail-side"><PanelTop title="Attachments" note={page.rows.length?page.rows.length+(page.after?'+':'')+(page.rows.length===1?' file':' files'):'No attachments yet.'}>
      {canAdd&&<FileButton icon label="Choose attachment" hint={'Add a file: '+fileRules} accept={fileTypes} choose={chosen=>{action.setError('');setFile(chosen);}}><Paperclip size={16}/></FileButton>}</PanelTop>
    {page.rows.length?<ul className="file-list">{page.rows.map(a=><li key={a.id}><a href={base+'/files/'+a.id}><FileText size={16}/><span>{a.name}</span></a><span>{Math.ceil(a.size/1024)} KB</span>
      {!data.post.archived&&viewer&&(viewer.id===a.author_id||manager(viewer.role))&&<Button variant="link" className="inline-action" aria-label={'Remove '+a.name} onClick={()=>setRemoving(a)}>Remove</Button>}</li>)}</ul>:null}
    {page.after&&<Button variant="outline" disabled={page.pending} onClick={page.more}>Load more attachments</Button>}
    <NoticeBox error={page.error}/>
    {canAdd&&file&&<form className="chosen-file" onSubmit={uploadFile}><p><FileText size={16} aria-hidden/><span>{file.name}</span></p><small>{fileRules}</small>
      <div className="inline"><Button disabled={action.pending} aria-busy={action.pending}><Plus size={16}/> Add attachment</Button>
        <Button type="button" variant="outline" disabled={action.pending} onClick={()=>{setFile(undefined);action.setError('');}}>Cancel</Button></div></form>}
    {!removing&&<NoticeBox error={action.error} message={action.message}/>}
    <Closing>{removing&&<Modal question title="Remove this attachment?" description={removing.name+' is deleted and cannot be restored.'} close={()=>setRemoving(undefined)}>
      <div className="form-stack"><NoticeBox error={action.error}/><div className="form-actions"><Button variant="outline" onClick={()=>setRemoving(undefined)}>Cancel</Button>
        <Button variant="destructive" disabled={action.pending} onClick={async()=>{const result=await action.run(()=>send(base+'/files/'+removing.id,undefined,'DELETE'),'Attachment removed.');if(result){setRemoving(undefined);refresh();}}}>Remove attachment</Button></div></div>
    </Modal>}</Closing>
  </section>;
}
/** One post: a page of its own, or with `drawer` the same content at the side over the list it was opened from. */
export function PostDetail({id,staffView,base,href,boards,viewer,detail,revision,refresh,identify,openPost,drawer}:Shared&{detail?:{data?:Detail;error?:string;retry?:()=>void};id:string;staffView:boolean;openPost:(id:string)=>void;drawer?:{close:()=>void}}){
  const url=base+'/posts/'+id;
  const {data,error,retry}=detail??{};
  const router=useRouter();
  const [dialog,setDialog]=useState<'triage'|'merge'|'archive'|'delete'|null>(null);
  const [editing,setEditing]=useOpenForm('edit-post');
  const [undo,setUndo]=useState<{id:string;title:string;version:number}>();
  const [triageMessage,setTriageMessage]=useState('');
  const action=useAction();
  const following=useParticipation(base,viewer,identify);
  const [typed,setTyped]=useState<string[]>([]);
  const report=useCallback((form:string,on:boolean)=>setTyped(now=>now.includes(form)===on?now:on?[...now,form]:now.filter(item=>item!==form)),[]);
  const {leave,leaveTo,question}=useLeave(Boolean(drawer)&&typed.length>0,()=>drawer?.close(),drawer?()=>new URLSearchParams(location.search).get('post')===id:undefined);
  const p=data?.post;
  const frame=(body:ReactNode,head?:{status:ReactNode;menu:ReactNode})=>drawer?<Modal drawer wide title={p?.title??(error?'Post unavailable':'Loading…')} description={p&&[p.board,p.category].filter(Boolean).join(' · ')} close={leave} asks
    status={head?.status} returnTo={()=>document.querySelector<HTMLElement>(`main a[href$="/post/${id}"]`)}
    actions={p&&<>{head?.menu}<Hint label="Open the full page"><Button asChild variant="ghost" size="icon"><Link href={href+'/staff/post/'+p.id} aria-label="Open the full page"
      onClick={event=>{if(plainClick(event)){event.preventDefault();leaveTo(()=>router.push(href+'/staff/post/'+p.id));}}}><Maximize2/></Link></Button></Hint></>}>{question}<div className="post-record">{body}</div></Modal>
    :<><Link className="back-link" href={href+(staffView?'/staff/feedback':'')}><ArrowLeft size={17}/> Back to feedback</Link>{body}</>;
  if(error)return frame(<NoticeBox error={error} retry={retry}/>);
  if(!data||!p)return drawer?frame(<PageLoading small/>):<PageLoading/>;
  const close=()=>{setDialog(null);setUndo(undefined);};
  // Another post opens in the same drawer.
  const link=(to:string,name:string)=><Link href={href+(staffView?'/staff/post/':'/post/')+to} onClick={event=>{if(drawer&&plainClick(event)){event.preventDefault();leaveTo(()=>openPost(to));}}}>{name}</Link>;
  const status=<StatusPill status={p.status}/>;
  const menu=staffView&&data.canManage&&<RowMenu name={p.title}>
    {!p.archived&&<><DropdownMenuItem onSelect={()=>setEditing(true)}><Pencil/> Edit post</DropdownMenuItem><DropdownMenuItem onSelect={()=>setDialog('merge')}><GitMerge/> Merge duplicate</DropdownMenuItem>
      {!p.board_archived&&<DropdownMenuItem onSelect={()=>setDialog('archive')}><Archive/> Archive post</DropdownMenuItem>}<DropdownMenuSeparator/></>}
    <DropdownMenuItem variant="destructive" onSelect={()=>setDialog('delete')}><Trash2/> Delete post</DropdownMenuItem></RowMenu>;
  return frame(<Typed value={report}>
    {id!==p.id&&<p className="plain-note" role="status">This duplicate now points to the original post. {link(p.id,'Open the original link')}</p>}
    <div className="detail-grid">
      <div className="detail-main">
        <section className="content-panel post-cover">
          {!drawer&&<><div className="post-kicker"><span>{p.board}</span>{p.category&&<span>{p.category}</span>}</div>
          <div className="post-title"><h1>{p.title}</h1><div className="post-title-end">{status}{menu}</div></div></>}
          <div className="author-line"><InitialsAvatar id={p.author_id} name={p.author} size="small"/><span><strong>{p.author}</strong> <When at={p.created_at}/></span></div>
          <p className="pre-wrap post-body">{p.body}</p>
          <div className="post-actions">{p.archived?<><StatusBadge>Archived</StatusBadge>{p.board_archived&&<span className="muted">The board {p.board} is archived. Restoring it brings this post back.</span>}</>:<>
            <Vote inline post={p} base={base} viewer={viewer} identify={identify} refresh={refresh}/>
            <Button variant="outline" aria-pressed={p.following} onClick={()=>void following.submit({kind:'follow',post:p.id},refresh,!p.following)}>{p.following?<BellOff size={17}/>:<Bell size={17}/>} {p.following?'Following':'Follow updates'}</Button></>}
            {!p.board_archived&&(p.archived?data.canArchive||staffView&&data.canManage:data.canArchive&&!(staffView&&data.canManage))&&<Button variant="outline" onClick={()=>setDialog('archive')}><Archive size={16}/> {p.archived?'Restore post':'Archive post'}</Button>}
          </div>
          {!dialog&&!undo&&<NoticeBox error={action.error||following.error} message={action.message||triageMessage}/>}
        </section>
        {staffView&&<CandidateEvidence key={p.id} post={p} base={base} canWrite={data.canManage&&!p.archived} link={link}/>}
        <Discussion key={'discussion'+id} data={data} boards={boards} base={base} url={url} refresh={refresh} viewer={viewer} staffView={staffView} identify={identify}/>
      </div>
      <aside className="detail-aside">
      {staffView&&<section className="content-panel detail-side"><PanelTop title="Details">{!p.archived&&data.canManage&&<IconButton label="Edit details" onClick={()=>setDialog('triage')}><Pencil/></IconButton>}</PanelTop>
        <dl><div><dt>Owner</dt><dd>{p.owner?<span className="person"><InitialsAvatar id={p.owner_id} name={p.owner} size="tiny"/>{p.owner}</span>:'Unassigned'}</dd></div><div><dt>Priority</dt><dd className="capitalize">{p.priority}</dd></div><div><dt>Tags</dt><dd>{p.tags?.join(', ')||'None'}</dd></div></dl>
        {data.merged.length>0&&<div className="merged-list"><h3>Merged feedback</h3>{data.merged.map(m=><div className="split" key={m.id}>{link(m.id,m.title)}{data.canManage&&!p.archived&&<Button variant="link" className="inline-action" onClick={()=>setUndo(m)} aria-label={'Unmerge '+m.title}><Undo2 size={15}/> Unmerge</Button>}</div>)}</div>}
      </section>}
      {staffView&&viewer&&<PostVoters key={'voters'+id} post={p} base={base} viewer={viewer} refresh={refresh} revision={revision}/>}
      <Attachments key={'files'+id} data={data} base={base} url={url} refresh={refresh} viewer={viewer} staffView={staffView}/>
      {!staffView&&<section className="content-panel detail-side"><PanelTop title="Feedback board" note={p.board}/><Button asChild variant="outline"><Link href={href}>Browse feedback</Link></Button></section>}
      </aside>
    </div>
    <Closing>{editing&&staffView&&data.canManage&&!p.archived&&<EditPost key={p.id} post={p} boards={boards} base={base} close={()=>setEditing(false)} refresh={refresh}/>}</Closing>
    <Closing>{dialog==='delete'&&<Modal question title="Delete this post?" description="It cannot be restored. To hide it and keep it for the team, archive it instead." close={close}>
      <div className="form-stack"><blockquote className="confirm-quote"><strong>{p.title}</strong><p>{[p.votes+(p.votes===1?' vote':' votes'),p.comments+(p.comments===1?' public comment':' public comments'),data.merged.length?data.merged.length+(data.merged.length===1?' merged post':' merged posts'):''].filter(Boolean).join(', ')}</p></blockquote>
        <p className="field-help">Everything on the post is deleted: votes, comments, staff notes, files, the priority score and emails that still wait. Releases lose their link to it. Nobody is told. The activity log keeps the title.</p>
        <NoticeBox error={action.error}/>
        <div className="form-actions"><Button variant="outline" onClick={close}>Cancel</Button><Button variant="destructive" disabled={action.pending} onClick={async()=>{
          if(await action.run(()=>send(base+'/posts/'+p.id,undefined,'DELETE'))){if(!drawer)return router.push(href+'/staff/feedback');refresh();drawer.close();}
        }}>{action.pending?'Deleting…':'Delete post'}</Button></div></div>
    </Modal>}</Closing>
    <Closing>{dialog==='triage'&&<Triage post={p} boards={boards} base={base} close={close} refresh={refresh} saved={setTriageMessage}/>}</Closing>
    <Closing>{dialog==='merge'&&<MergeDialog post={p} base={base} close={close} refresh={refresh} openTarget={openPost}/>}</Closing>
    <Closing>{(dialog==='archive'||undo)&&<Modal question title={undo?'Unmerge feedback':p.archived?'Restore feedback':'Archive feedback'}
      description={undo?'Restore the original post with its comments and votes.':p.archived?'The post and its original activity will be visible again to its board audience.':'The post will disappear from the board and roadmap. Its history stays available to staff.'} close={close}>
      <div className="form-stack">
       <NoticeBox error={action.error}/>
       <div className="form-actions"><Button variant="outline" onClick={close}>Cancel</Button>
        <Button disabled={action.pending} onClick={async()=>{
          const result=await action.run(()=>undo?send(base+'/posts/'+undo.id+'/unmerge',{version:undo.version,target:p.id,targetVersion:p.version}):send(base+'/posts/'+p.id+'/archive',{version:p.version,archived:!p.archived}),undo?'Duplicate restored.':p.archived?'Post restored.':'Post archived.');
          if(result){close();refresh();if(!staffView&&!undo)router.push(href);}
        }}>{undo?'Confirm unmerge':p.archived?'Restore feedback':'Archive feedback'}</Button></div>
      </div>
    </Modal>}</Closing>
  </Typed>,{status,menu});
}
