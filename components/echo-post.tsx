'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Archive, ArrowLeft, Bell, BellOff, FileText, GitMerge, MessageCircle, Pencil, Plus, Undo2 } from 'lucide-react';
import { manager, priorities,statuses,statusNames, type Attachment, type Board, type Comment, type Post, type Priority, type Status, type Viewer } from '../lib/echo/model';
import { day,initials,Loading,Modal,NoticeBox,RequestProblem,send,splitWords,StatusPill,useAction,useData } from './echo-ui';
import { Vote } from './echo-lists';

type Detail={post:Post;discussion:Comment[];attachments:Attachment[];merged:{id:string;title:string;version:number}[];canArchive:boolean;canManage:boolean};
type Shared={base:string;href:string;boards:Board[];viewer:Viewer|null;revision:number;refresh:()=>void;signIn:()=>void};

function Triage({post,boards,base,close,refresh}:{post:Post;boards:Board[];base:string;close:()=>void;refresh:()=>void}){
  const [version]=useState(post.version);
  const [status,setStatus]=useState<Status>(post.status);
  const [priority,setPriority]=useState<Priority>(post.priority??'normal');
  const [owner,setOwner]=useState(post.owner_id??'');
  const [category,setCategory]=useState(post.category_id??'');
  const [tags,setTags]=useState(post.tags?.join(', ')??'');
  const members=useData<Viewer[]>(base+'/staff');
  const action=useAction();
  async function save(e:FormEvent){
    e.preventDefault();
    const result=await action.run(async()=>{
      try {
        return await send(base+'/posts/'+post.id+'/triage',{version,status,priority,owner:owner||null,category:category||null,tags:splitWords(tags)});
      } catch (error) {
        if(error instanceof RequestProblem&&error.status===409)refresh();
        throw error;
      }
    });
    if(result){refresh();close();}
  }
  return <Modal title="Edit triage" description="Status and category are visible to people who can read this post." close={close}>
   <form className="form-stack" onSubmit={save}>
    <div className="form-grid">
     <label>Status<select value={status} onChange={e=>setStatus(e.target.value as Status)}>{statuses.map(s=><option value={s} key={s}>{statusNames[s]}</option>)}</select></label>
     <label>Priority<select value={priority} onChange={e=>setPriority(e.target.value as Priority)}>{priorities.map(s=><option value={s} key={s}>{s}</option>)}</select></label>
    </div>
    <label>Owner<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">Unassigned</option>{owner&&!members?.data?.some(m=>m.id===owner)&&<option value={owner}>{post.owner??'Current owner'}</option>}
     {members?.data?.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>
    <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Uncategorized</option>{boards.find(b=>b.id===post.board_id)?.categories.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
    <label>Internal tags<input value={tags} maxLength={400} onChange={e=>setTags(e.target.value)} placeholder="Comma-separated tags"/></label>
    <NoticeBox error={action.error||members?.error}/>
    <div className="form-actions"><button type="button" className="button subtle" onClick={close}>Cancel</button><button className="button primary" disabled={action.pending||!members?.data}>Save triage</button></div>
   </form>
  </Modal>;
}
function MergeDialog({post,base,close,refresh,openTarget}:{post:Post;base:string;close:()=>void;refresh:()=>void;openTarget:(id:string)=>void}){
  const [draft,setDraft]=useState('');
  const [q,setQ]=useState('');
  const [page,setPage]=useState(1);
  const [target,setTarget]=useState<Post>();
  const {data,error}=useData<{posts:Post[];total:number;pageSize:number}>(base+'/posts?'+new URLSearchParams({staff:'1',board:post.board_id,q,page:String(page)}))??{};
  const action=useAction();
  async function merge(){
    if(!target)return;
    const result=await action.run(()=>send(base+'/posts/'+post.id+'/merge',{version:post.version,target:target.id,targetVersion:target.version}));
    if(result){refresh();close();openTarget(target.id);}
  }
  return <Modal title="Merge duplicate" description="Choose the post that stays visible. Original contributions can be restored by unmerging." close={close}>
    <div className="form-stack">
      <form className="inline" onSubmit={e=>{e.preventDefault();setQ(draft);setPage(1);setTarget(undefined);}}>
        <label className="grow">Find a post<input value={draft} onChange={e=>setDraft(e.target.value)} maxLength={120}/></label><button className="button subtle">Search</button>
      </form>
      {error?<NoticeBox error={error}/>:!data?<Loading/>:<>
        <label>Keep this post<select value={target?.id??''} onChange={e=>setTarget(data.posts.find(p=>p.id===e.target.value))}><option value="">Select a post</option>
          {data.posts.filter(p=>p.id!==post.id).map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
        {data.total>data.pageSize&&<div className="inline"><button className="button subtle" disabled={page===1} onClick={()=>{setPage(page-1);setTarget(undefined);}}>Previous</button><button className="button subtle" disabled={page*data.pageSize>=data.total} onClick={()=>{setPage(page+1);setTarget(undefined);}}>Next</button></div>}
      </>}
      {target&&<p className="plain-note">“{post.title}” will point to “{target.title}”.</p>}
      <NoticeBox error={action.error}/>
      <div className="form-actions"><button className="button subtle" onClick={close}>Cancel</button><button className="button primary" disabled={!target||action.pending} onClick={merge}>Confirm merge</button></div>
    </div>
  </Modal>;
}

function CommentForm({base,post,refresh,comment,parent,internal=false,done}:{base:string;post:Post;refresh:()=>void;comment?:Comment;parent?:string;internal?:boolean;done?:()=>void}){
  const [body,setBody]=useState(comment?.body??'');
  const action=useAction();
  const label=comment?'Edit comment':parent?'Reply':internal?'Internal note':'Your comment';
  return <form className="form-stack comment-form" onSubmit={async e=>{
    e.preventDefault();
    const url=base+'/posts/'+post.id+'/comments'+(comment?'/'+comment.id:'');
    const result=await action.run(()=>send(url,comment?{body,version:comment.version}:{body,parent:parent??null,internal}),comment?'Comment updated.':'Comment saved.');
    if(result){setBody('');refresh();done?.();}
  }}>
    <label>{label}<textarea value={body} onChange={e=>setBody(e.target.value)} rows={parent||comment?2:3} required maxLength={3000} placeholder={internal?'Visible to workspace staff only':'Add to the discussion'}/></label>
    <NoticeBox error={action.error} message={action.message}/>
    <div className="form-actions">{done&&<button type="button" className="button subtle" onClick={done}>Cancel</button>}
      <button className="button primary" disabled={action.pending}>{comment?'Save comment':parent?'Post reply':internal?'Add internal note':'Post comment'}</button></div>
  </form>;
}
function Discussion({data,base,refresh,viewer,staffView,signIn}:{
 data:Detail;base:string;refresh:()=>void;viewer:Viewer|null;staffView:boolean;signIn:()=>void;
}){
  const [editing,setEditing]=useState('');
  const [reply,setReply]=useState('');
  const [internal,setInternal]=useState(false);
  const rows=data.discussion;
  const row=(c:Comment,child=false)=><article className={`comment ${child?'reply':''} ${c.internal?'internal':''}`} key={c.id}>
    <span className="avatar" aria-hidden>{initials(c.author)}</span>
    <div className="comment-content"><header><strong>{c.author}</strong><time dateTime={c.created_at}>{day(c.created_at)}</time>{c.internal&&<span className="pill neutral">Internal</span>}{c.edited_at&&<small>Edited</small>}</header>
      {editing===c.id?<CommentForm base={base} post={data.post} refresh={refresh} comment={c} done={()=>setEditing('')}/>:<p className="pre-wrap">{c.body}</p>}
      {viewer&&!data.post.archived&&editing!==c.id&&<div className="inline">{!child&&!c.parent_id&&<button className="text-button" onClick={()=>setReply(reply===c.id?'':c.id)}>Reply</button>}
        {(viewer.id===c.author_id||manager(viewer.role))&&<button className="text-button" aria-label={'Edit comment by '+c.author} onClick={()=>setEditing(c.id)}>Edit</button>}</div>}
      {reply===c.id&&<CommentForm base={base} post={data.post} refresh={refresh} parent={c.id} internal={Boolean(c.internal)} done={()=>setReply('')}/>}
    </div>
  </article>;
  return <section className="discussion content-panel"><div className="section-head"><div><h2>Discussion</h2><p>{data.post.comments} public {data.post.comments===1?'comment':'comments'}</p></div></div>
    {rows.length?<div className="comments">{rows.filter(c=>!c.parent_id||!rows.some(r=>r.id===c.parent_id)).map(c=><div key={c.id}>{row(c)}{rows.filter(r=>r.parent_id===c.id).map(r=>row(r,true))}</div>)}</div>
      :<p className="panel-padded muted">Be the first to add context.</p>}
    {!data.post.archived&&<div className="comment-compose">{viewer?<>
      {staffView&&<label className="check-label"><input type="checkbox" checked={internal} onChange={e=>setInternal(e.target.checked)}/> Staff-only note</label>}
      <CommentForm key={String(internal)} base={base} post={data.post} refresh={refresh} internal={internal}/>
    </>:<button className="button subtle" onClick={signIn}>Sign in to comment</button>}</div>}
  </section>;
}
function Attachments({data,base,refresh,viewer,staffView}:{data:Detail;base:string;refresh:()=>void;viewer:Viewer|null;staffView:boolean}){
  const [file,setFile]=useState<File>();
  const [fieldKey,setFieldKey]=useState(0);
  const action=useAction();
  async function uploadFile(e:FormEvent){
    e.preventDefault();
    if(!file)return;
    const result=await action.run(async()=>{
      if(file.size>2097152)throw new Error('Choose a file up to 2 MiB.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      const chunks:string[]=[];
      for(let i=0;i<bytes.length;i+=8192)chunks.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
      return send(base+'/posts/'+data.post.id+'/files',{name:file.name,mime:file.type,data:btoa(chunks.join(''))});
    },'Attachment saved.');
    if(result){setFile(undefined);setFieldKey(n=>n+1);refresh();}
  }
  return <section className="content-panel detail-side"><h2>Attachments</h2>
    {data.attachments.length?<ul className="file-list">{data.attachments.map(a=><li key={a.id}><a href={base+'/files/'+a.id}><FileText size={16}/><span>{a.name}</span></a><span>{Math.ceil(a.size/1024)} KB</span>
      {!data.post.archived&&viewer&&(viewer.id===a.author_id||manager(viewer.role))&&<button className="text-button" aria-label={'Remove '+a.name} onClick={async()=>{const result=await action.run(()=>send(base+'/files/'+a.id,undefined,'DELETE'),'Attachment removed.');if(result)refresh();}}>Remove</button>}</li>)}</ul>:<p className="muted">No attachments yet.</p>}
    {viewer&&!data.post.archived&&(viewer.id===data.post.author_id||staffView)&&<form className="form-stack small" onSubmit={uploadFile}>
      <label>Choose attachment<input key={fieldKey} type="file" accept="image/png,image/jpeg,application/pdf,text/plain" onChange={e=>setFile(e.target.files?.[0])}/></label>
      <small>PNG, JPEG, PDF or text · up to 2 MiB</small>
      <button className="button subtle" disabled={!file||action.pending}><Plus size={16}/> Add attachment</button>
    </form>}
    <NoticeBox error={action.error} message={action.message}/>
  </section>;
}
export function PostDetail({id,staffView,base,href,boards,viewer,revision,refresh,signIn,openPost}:Shared&{id:string;staffView:boolean;openPost:(id:string)=>void}){
  const {data,error}=useData<Detail>(base+'/posts/'+id+(staffView?'?staff=1':''),revision)??{};
  const [dialog,setDialog]=useState<'triage'|'merge'|'archive'|null>(null);
  const [undo,setUndo]=useState<{id:string;title:string;version:number}>();
  const action=useAction();
  if(error)return <><Link className="back-link" href={href+(staffView?'/staff':'')}><ArrowLeft size={17}/> Back to feedback</Link><NoticeBox error={error}/></>;
  if(!data)return <Loading/>;
  const p=data.post;
  const close=()=>{setDialog(null);setUndo(undefined);};
  return <>
    <Link className="back-link" href={href+(staffView?'/staff':'')}><ArrowLeft size={17}/> Back to feedback</Link>
    {id!==p.id&&<p className="plain-note" role="status">This duplicate now points to the original post. <Link href={href+(staffView?'/staff/post/':'/post/')+p.id}>Open the original link</Link></p>}
    <div className="detail-grid">
      <div className="detail-main">
        <section className="content-panel post-cover">
          <div className="post-kicker"><span>{p.board}</span>{p.category&&<span>{p.category}</span>}</div>
          <div className="post-title"><h1>{p.title}</h1><StatusPill status={p.status}/></div>
          <div className="author-line"><span className="avatar" aria-hidden>{initials(p.author)}</span><span><strong>{p.author}</strong> <time dateTime={p.created_at}>{day(p.created_at)}</time></span></div>
          <p className="pre-wrap post-body">{p.body}</p>
          <div className="post-actions">{p.archived?<span className="pill neutral">Archived</span>:<>
            <Vote post={p} base={base} viewer={viewer} signIn={signIn} refresh={refresh}/>
            <button className="button subtle" aria-pressed={p.following} onClick={async()=>{if(!viewer){signIn();return;}const saved=await action.run(()=>send(base+'/posts/'+p.id+'/follow',{active:!p.following}));if(saved)refresh();}}>{p.following?<BellOff size={17}/>:<Bell size={17}/>} {p.following?'Following':'Follow updates'}</button></>}
            {(data.canArchive||staffView&&data.canManage)&&<button className="button quiet" onClick={()=>setDialog('archive')}><Archive size={16}/> {p.archived?'Restore post':'Archive post'}</button>}
          </div>
          {!dialog&&!undo&&<NoticeBox error={action.error} message={action.message}/>}
        </section>
        <Discussion data={data} base={base} refresh={refresh} viewer={viewer} staffView={staffView} signIn={signIn}/>
      </div>
      <aside className="detail-aside">
      {staffView&&<section className="content-panel detail-side"><h2>Triage</h2>
        <dl><div><dt>Owner</dt><dd>{p.owner??'Unassigned'}</dd></div><div><dt>Priority</dt><dd className="capitalize">{p.priority}</dd></div><div><dt>Internal tags</dt><dd>{p.tags?.join(', ')||'None'}</dd></div></dl>
        {!p.archived&&data.canManage&&<div className="form-stack small"><button className="button subtle" onClick={()=>setDialog('triage')}><Pencil size={16}/> Edit triage</button>
          <button className="button subtle" onClick={()=>setDialog('merge')}><GitMerge size={16}/> Merge duplicate</button></div>}
        {data.merged.length>0&&<div className="merged-list"><h3>Merged feedback</h3>{data.merged.map(m=><div className="split" key={m.id}><Link href={href+'/staff/post/'+m.id}>{m.title}</Link>{data.canManage&&!p.archived&&<button className="text-button" onClick={()=>setUndo(m)} aria-label={'Unmerge '+m.title}><Undo2 size={15}/> Unmerge</button>}</div>)}</div>}
      </section>}
      <Attachments data={data} base={base} refresh={refresh} viewer={viewer} staffView={staffView}/>
      {!staffView&&<section className="content-panel detail-side"><h2><MessageCircle size={17}/> Feedback board</h2><p>{p.board}</p><Link className="button subtle" href={href}>Browse feedback</Link></section>}
      </aside>
    </div>
    {dialog==='triage'&&<Triage post={p} boards={boards} base={base} close={close} refresh={refresh}/>}
    {dialog==='merge'&&<MergeDialog post={p} base={base} close={close} refresh={refresh} openTarget={openPost}/>}
    {(dialog==='archive'||undo)&&<Modal title={undo?'Unmerge feedback':p.archived?'Restore feedback':'Archive feedback'}
      description={undo?'Restore the original post with its comments and votes.':p.archived?'The post and its original activity will be visible again to its board audience.':'The post will disappear from the board and roadmap. Its history stays available to staff.'} close={close}>
      <div className="form-stack">
       <NoticeBox error={action.error}/>
       <div className="form-actions"><button className="button subtle" onClick={close}>Cancel</button>
        <button className="button primary" disabled={action.pending} onClick={async()=>{
          const result=await action.run(()=>undo?send(base+'/posts/'+undo.id+'/unmerge',{version:undo.version,target:p.id,targetVersion:p.version}):send(base+'/posts/'+p.id+'/archive',{version:p.version,archived:!p.archived}),undo?'Duplicate restored.':p.archived?'Post restored.':'Post archived.');
          if(result){close();refresh();if(!staffView&&!undo)location.assign(href);}
        }}>{undo?'Confirm unmerge':p.archived?'Restore feedback':'Archive feedback'}</button></div>
      </div>
    </Modal>}
  </>;
}
