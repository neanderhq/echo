'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Plus, Search, Shield, Users } from 'lucide-react';
import { audiences, roles, type Activity, type Audience, type Board, type Member, type Role } from '../lib/echo/model';
import { InviteTeammate, PendingInvitations } from './echo-invitations';
import { day,Empty,initials,Loading,Modal,NoticeBox,PageNav,send,useAction,useData } from './echo-ui';

type MemberList={members:Member[];total:number;page:number;pageSize:number};
const audienceNames:Record<Audience,string>={public:'Public',staff:'Staff only',custom:'By invitation'};
function BoardEditor({board,base,close,refresh}:{board?:Board;base:string;close:()=>void;refresh:()=>void}){
  const [name,setName]=useState(board?.name??'');
  const [slug,setSlug]=useState(board?.slug??'');
  const [description,setDescription]=useState(board?.description??'');
  const [audience,setAudience]=useState<Audience>(board?.audience??'staff');
  const action=useAction();
  async function save(e:FormEvent){
    e.preventDefault();
    const body={name,slug,description,audience};
    const result=await action.run(()=>send(base+'/boards'+(board?'/'+board.id:''),board?{...body,version:board.version}:body));
    if(result){refresh();close();}
  }
  return <Modal title={board?'Edit board':'New board'} description="Choose who can read this board and participate." close={close}>
    <form className="form-stack" onSubmit={save}>
      <label>Name<input required maxLength={72} value={name} onChange={e=>{
        setName(e.target.value);if(!board)setSlug(e.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,46));
      }}/></label>
      <label>Board slug<input required pattern={"[a-z0-9][a-z0-9\\-]{1,45}"} maxLength={46} value={slug} onChange={e=>setSlug(e.target.value)}/></label>
      <label>Description<textarea maxLength={500} rows={3} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <label>Audience<select value={audience} onChange={e=>setAudience(e.target.value as Audience)}>{audiences.map(a=><option key={a} value={a}>{audienceNames[a]}</option>)}</select></label>
      <p className="field-help">{audience==='public'?'Anyone can read the board. An account is required to contribute.':audience==='staff'?'Workspace staff can read and contribute.':'Staff and individually granted workspace accounts can read and contribute.'}</p>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><button type="button" className="button subtle" onClick={close}>Cancel</button><button className="button primary" disabled={action.pending}>Save board</button></div>
    </form>
  </Modal>;
}
function Categories({board,base,refresh,close}:{board:Board;base:string;refresh:()=>void;close:()=>void}){
  const [name,setName]=useState('');
  const action=useAction();
  return <Modal title="Board categories" description={board.name} close={close}>
    <form className="form-stack" onSubmit={async e=>{
      e.preventDefault();
      const result=await action.run(()=>send(base+'/boards/'+board.id+'/categories',{name,version:board.version}),'Category added.');
      if(result){setName('');refresh();}
    }}>
      {board.categories.length>0&&<div className="inline">{board.categories.map(c=><span key={c.id} className="pill neutral">{c.name}</span>)}</div>}
      <label>Category name<input required maxLength={50} value={name} onChange={e=>setName(e.target.value)}/></label>
      <NoticeBox error={action.error} message={action.message}/>
      <div className="form-actions"><button type="button" className="button subtle" onClick={close}>Done</button><button className="button primary" disabled={action.pending}>Add category</button></div>
    </form>
  </Modal>;
}
function Grants({board,base,revision,refresh,close}:{board:Board;base:string;revision:number;refresh:()=>void;close:()=>void}){
  const [draft,setDraft]=useState('');
  const [q,setQ]=useState('');
  const [page,setPage]=useState(1);
  const [account,setAccount]=useState('');
  const action=useAction();
  const grantList=useData<{id:string;name:string}[]>(base+'/boards/'+board.id+'/grants',revision);
  const team=useData<MemberList>(base+'/members?'+new URLSearchParams({q,page:String(page),kind:'customer'}),revision);
  async function change(target:string,active:boolean){
    const result=await action.run(()=>send(base+'/boards/'+board.id+'/grants',{account:target,active,version:board.version}),active?'Access granted.':'Access revoked.');
    if(result){setAccount('');refresh();}
  }
  return <Modal title="Manage board access" description={board.name} close={close}><div className="form-stack">
    {!grantList?.data&&!grantList?.error?<Loading/>:grantList?.data?.length?<ul className="compact-list">{grantList.data.map(person=><li key={person.id}><span>{person.name}</span><button type="button" className="text-button" aria-label={'Revoke '+person.name} disabled={action.pending} onClick={()=>change(person.id,false)}>Revoke</button></li>)}</ul>:<p className="muted">No individual grants.</p>}
    <form className="inline" onSubmit={e=>{e.preventDefault();setQ(draft);setPage(1);setAccount('');}}>
      <label className="grow">Find a customer<input value={draft} onChange={e=>setDraft(e.target.value)} maxLength={100}/></label><button className="button subtle">Search</button>
    </form>
    {team?.data&&<><label>Customer<select value={account} onChange={e=>setAccount(e.target.value)}><option value="">Select a customer</option>
      {team.data.members.filter(m=>m.active&&!grantList?.data?.some(p=>p.id===m.id)).map(m=><option key={m.id} value={m.id}>{m.name} · {m.email}</option>)}</select></label>
      <PageNav page={page} size={team.data.pageSize} total={team.data.total} change={p=>{setPage(p);setAccount('');}}/></>}
    <NoticeBox error={action.error||grantList?.error||team?.error} message={action.message}/>
    <div className="form-actions"><button className="button subtle" onClick={close}>Done</button><button className="button primary" disabled={!account||action.pending} onClick={()=>change(account,true)}>Grant access</button></div>
  </div></Modal>;
}
function ShareBoard({href,close}:{href:string;close:()=>void}){
  const url = new URL(href,location.origin).href;
  const action=useAction();
  return <Modal title="Share feedback board" description="Put this link in your product or help center so customers can share feedback." close={close}>
    <div className="form-stack">
      <label>Board link<input type="url" value={url} readOnly onFocus={e=>e.target.select()}/></label>
      <NoticeBox error={action.error} message={action.message}/>
      <div className="form-actions"><Link className="button subtle" href={href}>Open board</Link>
        <button className="button primary" onClick={()=>void action.run(async()=>{
          if(!navigator.clipboard)throw new Error('Select the link to copy it.');
          await navigator.clipboard.writeText(url);
          return true;
        },'Board link copied.')}>Copy link</button></div>
    </div>
  </Modal>;
}

export function BoardsSettings({base,href,boards,revision,refresh}:{base:string;href:string;boards:Board[];revision:number;refresh:()=>void}){
  const [mode,setMode]=useState<{kind:'new'|'edit'|'categories'|'grants'|'share';id?:string}>();
  const board=boards.find(b=>b.id===mode?.id);
  const close=()=>setMode(undefined);
  return <section className="content-panel">
    <header className="section-head"><div><h1>Boards</h1><p>Manage where feedback goes and who can see it.</p></div><button className="button primary" onClick={()=>setMode({kind:'new'})}><Plus size={18}/> New board</button></header>
    {boards.length?<div className="settings-list">{boards.map(b=><article className="setting-row" key={b.id}>
      <div className="setting-icon"><Shield size={20}/></div><div className="grow"><h3>{b.name}</h3><p>{b.description||'No description'} · {b.total} posts</p><span className="pill neutral">{audienceNames[b.audience]}</span></div>
      <div className="inline"><button className="button subtle" onClick={()=>setMode({kind:'edit',id:b.id})} aria-label={'Edit '+b.name}>Edit</button>
       {b.audience==='public'&&<button className="button subtle" aria-label={'Share '+b.name} onClick={()=>setMode({kind:'share',id:b.id})}>Share</button>}
       <button className="button subtle" onClick={()=>setMode({kind:'categories',id:b.id})} aria-label={'Categories for '+b.name}>Categories</button>
       {b.audience==='custom'&&<button className="button subtle" onClick={()=>setMode({kind:'grants',id:b.id})} aria-label={'Access for '+b.name}>Access</button>}</div>
    </article>)}</div>:<Empty title="No boards yet" description="Create a board to start receiving feedback."/>}
    {(mode?.kind==='new'||mode?.kind==='edit'&&board)&&<BoardEditor board={board} base={base} close={close} refresh={refresh}/>}
    {mode?.kind==='categories'&&board&&<Categories board={board} base={base} close={close} refresh={refresh}/>}
    {mode?.kind==='share'&&board&&<ShareBoard href={href+'/board/'+board.slug} close={close}/>}
    {mode?.kind==='grants'&&board&&<Grants board={board} base={base} revision={revision} close={close} refresh={refresh}/>}
  </section>;
}
function MemberEditor({m,base,refresh,close}:{m:Member;base:string;refresh:()=>void;close:()=>void}){
  const [role,setRole]=useState<Role>(m.role);
  const [active,set]=useState(m.active);
  const action=useAction();
  return <Modal title="Edit member" description={m.name+' · '+m.email} close={close}>
    <form className="form-stack" onSubmit={async e=>{e.preventDefault();const changed=await action.run(()=>send(base+'/members/'+m.id,{role,active,version:m.version}));if(changed){refresh();close();}}}>
      <label>Role<select value={role} onChange={e=>setRole(e.target.value as Role)}>{roles.map(r=><option value={r} key={r}>{r[0].toUpperCase()+r.slice(1)}</option>)}</select></label>
      <label className="check-label"><input type="checkbox" checked={active} onChange={e=>set(e.target.checked)}/> Active membership</label>
      {!active&&<p className="field-help">Existing sessions lose access when this change is saved.</p>}
      <NoticeBox error={action.error}/>
      <div className="form-actions"><button type="button" className="button subtle" onClick={close}>Cancel</button><button className="button primary" disabled={action.pending}>Save member</button></div>
    </form>
  </Modal>;
}
export function PeopleSettings({base,revision,refresh,invitationsEnabled}:{base:string;revision:number;refresh:()=>void;invitationsEnabled:boolean}){
  const [draft,setDraft]=useState('');
  const [q,setQ]=useState('');
  const [kind,setKind]=useState('staff');
  const [page,setPage]=useState(1);
  const [selected,setSelected]=useState<Member>();
  const [inviting,setInviting]=useState(false);
  const [inviteSent,setInviteSent]=useState(false);
  const {data,error}=useData<MemberList>(base+'/members?'+new URLSearchParams({q,page:String(page),kind}),revision)??{};
  return <section className="content-panel"><header className="section-head"><div><h1>People</h1><p>Review members and manage workspace access.</p></div>{invitationsEnabled?<button className="button primary" onClick={()=>{setInviteSent(false);setInviting(true);}}><Plus size={17}/> Invite teammate</button>:
    <span className="setting-icon"><Users size={20}/></span>}</header>
    <form className="filter-bar" onSubmit={e=>{e.preventDefault();setQ(draft);setPage(1);}}>
      <label className="searchbox"><Search size={16}/><span className="sr-only">Search people</span><input type="search" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Name or email" maxLength={100}/></label>
      <label className="inline"><span>Group</span><select value={kind} onChange={e=>{setKind(e.target.value);setPage(1);}}><option value="staff">Staff</option><option value="customer">Customers</option><option value="all">Everyone</option></select></label><button className="button subtle">Search</button>
    </form>
    {error?<NoticeBox error={error}/>:!data?<Loading/>:<>
     <p className="result-meta" aria-live="polite">{data.total} {data.total===1?'member':'members'}</p>
     {data.members.length?<div className="settings-list">{data.members.map(m=><article className="setting-row" key={m.id}><span className="avatar" aria-hidden>{initials(m.name)}</span><div className="grow"><h3>{m.name}</h3><p>{m.email}</p></div><span className="pill neutral capitalize">{m.active?m.role:'Inactive'}</span>
      <button className="button subtle" aria-label={'Edit '+m.name} onClick={()=>setSelected(m)}>Edit</button></article>)}</div>:<Empty title="No matching members"/>}
     <PageNav page={data.page} size={data.pageSize} total={data.total} change={setPage}/>
    </>}
    <NoticeBox message={inviteSent?'Invitation sent.':undefined}/>
    {invitationsEnabled&&<PendingInvitations base={base} revision={revision} refresh={refresh}/>}
    {inviting&&<InviteTeammate base={base} close={()=>setInviting(false)} sent={()=>{setInviting(false);setInviteSent(true);refresh();}}/>}
    {selected&&<MemberEditor m={selected} base={base} refresh={refresh} close={()=>setSelected(undefined)}/>}
  </section>;
}
export function ActivityPage({base,revision}:{base:string;revision:number}){
  const [page,setPage]=useState(1);
  const {data,error}=useData<{activity:Activity[];total:number;page:number;pageSize:number}>(base+'/activity?page='+page,revision)??{};
  return <section className="content-panel"><header className="section-head"><div><h1>Activity</h1><p>Changes made by the product team.</p></div></header>
  {error?<NoticeBox error={error}/>:!data?<Loading/>:data.activity.length?<><div className="settings-list">{data.activity.map(entry=><article className="setting-row" key={entry.id}><span className="avatar" aria-hidden>{initials(entry.actor)}</span>
   <div className="grow"><h3>{entry.action}</h3><p>{entry.actor}</p></div><time dateTime={entry.at}>{day(entry.at)}</time></article>)}</div>
   <PageNav page={page} size={data.pageSize} total={data.total} change={setPage}/></>:<Empty title="No staff activity yet"/>}
  </section>;
}
