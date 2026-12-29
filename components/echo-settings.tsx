'use client';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Label } from './ui/label';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu';
import { Checkbox } from './ui/checkbox';
import { Choice, ChoiceItem } from './echo-choice';
import { PageHeading } from './app-shell';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Archive, ArrowDown, ArrowUp, Ban, ImageIcon, MoreHorizontal, Plus, Search, Tags, Trash2, Undo2 } from 'lucide-react';
import { boardIcon } from './echo-lists';
import { audiences, roles, raisesRole, type Activity, type Audience, type Board, type Member, type Role } from '../lib/echo/model';
import { InitialsAvatar } from './initials-avatar';
import { InviteTeammate, PendingInvitations } from './echo-invitations';
import { Closing, day,Empty,Loading,Modal,NoticeBox,PageNav,RequestProblem,send,useAction,useData,useOpenForm } from './echo-ui';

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
  return <Modal drawer title={board?'Edit board':'New board'} description="Choose who can read this board and participate." close={close}>
    <form className="form-stack" onSubmit={save}>
      <Label>Name<Input required maxLength={72} value={name} onChange={e=>{
        setName(e.target.value);if(!board)setSlug(e.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,46));
      }}/></Label>
      <Label>Board slug<Input required pattern={"[a-z0-9][a-z0-9\\-]{1,45}"} maxLength={46} value={slug} onChange={e=>setSlug(e.target.value)}/></Label>
      <Label>Description<Textarea maxLength={500} rows={3} value={description} onChange={e=>setDescription(e.target.value)}/></Label>
      <Choice label="Audience" value={audience} onValueChange={next=>setAudience(next as Audience)}>{audiences.map(a=><ChoiceItem key={a} value={a}>{audienceNames[a]}</ChoiceItem>)}</Choice>
      <p className="field-help">{audience==='public'?'Anyone can read the board. People confirm their email when they first take part.':audience==='staff'?'Workspace staff can read and contribute.':'Staff and individually granted workspace accounts can read and contribute.'}</p>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><Button type="button" variant="outline" onClick={close}>Cancel</Button><Button disabled={action.pending}>Save board</Button></div>
    </form>
  </Modal>;
}
function Categories({board,base,refresh,close}:{board:Board;base:string;refresh:()=>void;close:()=>void}){
  const [name,setName]=useState('');
  const [renaming,setRenaming]=useState<{id:string;name:string}>();
  const [removing,setRemoving]=useState<string>();
  const [moveTo,setMoveTo]=useState('');
  const action=useAction();
  const url=base+'/boards/'+board.id+'/categories', gone=board.categories.find(c=>c.id===removing), count=gone?.posts??0;
  return <Modal title="Board categories" description={board.name} close={close}>
    <div className="form-stack">
      {board.categories.length>0?<ul className="category-list">{board.categories.map(c=><li key={c.id}>{renaming?.id===c.id?
        <form className="inline" onSubmit={async (event:FormEvent)=>{
          event.preventDefault();
          if(renaming.name.trim()===c.name){setRenaming(undefined);return;}
          if(await action.run(()=>send(url+'/'+c.id,{name:renaming.name,version:board.version}),'Category renamed.')){setRenaming(undefined);refresh();}
        }}><Input className="grow" aria-label={'New name for '+c.name} value={renaming.name} onChange={e=>setRenaming({id:c.id,name:e.target.value})} required maxLength={50} autoFocus/>
          <Button type="button" variant="outline" onClick={()=>setRenaming(undefined)}>Cancel</Button><Button disabled={action.pending}>Save</Button></form>:
        <><span className="grow">{c.name}</span><small>{c.posts??0} {c.posts===1?'post':'posts'}</small>
          <Button type="button" variant="link" className="inline-action" aria-label={'Rename '+c.name} onClick={()=>setRenaming({id:c.id,name:c.name})}>Rename</Button>
          <Button type="button" variant="link" className="inline-action text-destructive" aria-label={'Remove '+c.name} onClick={()=>{setMoveTo('');setRemoving(c.id);}}>Remove</Button></>}</li>)}</ul>
        :<p className="muted">No categories yet.</p>}
      <form className="inline" onSubmit={async (e:FormEvent)=>{
        e.preventDefault();
        const result=await action.run(()=>send(url,{name,version:board.version}),'Category added.');
        if(result){setName('');refresh();}
      }}>
        <Label className="grow">New category<Input required maxLength={50} value={name} onChange={e=>setName(e.target.value)}/></Label><Button variant="outline" disabled={action.pending}>Add</Button>
      </form>
      {!gone&&<NoticeBox error={action.error} message={action.message}/>}
      <div className="form-actions"><Button type="button" variant="outline" onClick={close}>Done</Button></div>
    </div>
    <Closing>{gone&&<Modal title={'Remove '+gone.name+'?'} description={count?`${count} ${count===1?'post uses':'posts use'} this category. No post is deleted.`:'No posts use this category.'} close={()=>setRemoving(undefined)}>
      <div className="form-stack">
        {count>0&&<Choice label="Move these posts to" value={moveTo} onValueChange={setMoveTo}><ChoiceItem value="">Uncategorized</ChoiceItem>{board.categories.filter(c=>c.id!==gone.id).map(c=><ChoiceItem key={c.id} value={c.id}>{c.name}</ChoiceItem>)}</Choice>}
        <NoticeBox error={action.error}/>
        <div className="form-actions"><Button variant="outline" onClick={()=>setRemoving(undefined)}>Cancel</Button>
          <Button variant="destructive" disabled={action.pending} onClick={async()=>{
            if(await action.run(()=>send(url+'/'+gone.id,{remove:true,moveTo:moveTo||null,version:board.version}),'Category removed.')){setRemoving(undefined);refresh();}
          }}>Remove category</Button></div>
      </div>
    </Modal>}</Closing>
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
    {!grantList?.data&&!grantList?.error?<Loading/>:grantList?.data?.length?<ul className="compact-list">{grantList.data.map(person=><li key={person.id}><span>{person.name}</span><Button type="button" variant="link" className="inline-action" aria-label={'Revoke '+person.name} disabled={action.pending} onClick={()=>change(person.id,false)}>Revoke</Button></li>)}</ul>:<p className="muted">No individual grants.</p>}
    <form className="inline" onSubmit={e=>{e.preventDefault();setQ(draft);setPage(1);setAccount('');}}>
      <Label className="grow">Find a customer<Input value={draft} onChange={e=>setDraft(e.target.value)} maxLength={100}/></Label><Button variant="outline">Search</Button>
    </form>
    {team?.data&&<><Choice label="Customer" value={account} onValueChange={next=>setAccount(next)}><ChoiceItem value="">Select a customer</ChoiceItem>
      {team.data.members.filter(m=>m.active&&!grantList?.data?.some(p=>p.id===m.id)).map(m=><ChoiceItem key={m.id} value={m.id}>{m.name} · {m.email}</ChoiceItem>)}</Choice>
      <PageNav page={page} size={team.data.pageSize} total={team.data.total} change={p=>{setPage(p);setAccount('');}}/></>}
    <NoticeBox error={action.error||grantList?.error||team?.error} message={action.message}/>
    <div className="form-actions"><Button variant="outline" onClick={close}>Done</Button><Button disabled={!account||action.pending} onClick={()=>change(account,true)}>Grant access</Button></div>
  </div></Modal>;
}
function ShareBoard({href,close}:{href:string;close:()=>void}){
  const url = new URL(href,location.origin).href;
  const action=useAction();
  return <Modal title="Share feedback board" description="Put this link in your product or help center so customers can share feedback." close={close}>
    <div className="form-stack">
      <Label>Board link<Input type="url" value={url} readOnly onFocus={e=>e.target.select()}/></Label>
      <NoticeBox error={action.error} message={action.message}/>
      <div className="form-actions"><Button asChild variant="outline"><Link href={href} target="_blank">Open board</Link></Button>
        <Button onClick={()=>void action.run(async()=>{
          if(!navigator.clipboard)throw new Error('Select the link to copy it.');
          await navigator.clipboard.writeText(url);
          return true;
        },'Board link copied.')}>Copy link</Button></div>
    </div>
  </Modal>;
}

function CompanyLogo({base,logo:shown,refresh}:{base:string;logo:string|null;refresh:()=>void}){
  const action=useAction();
  async function save(file:File|null){
    const saved=await action.run(async()=>{
      let logo=null;
      if(file){
        if(file.size>200*1024)throw new Error('Choose a PNG or JPEG image up to 200 KB.');
        const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=()=>reject(new Error('The image could not be read.'));reader.readAsDataURL(file);});
        logo={mime:file.type,data};
      }
      return send(base+'/logo',{logo});
    },file?'Logo saved.':'Logo removed. Your initials are shown instead.');
    if(saved)refresh();
  }
  return <section className="content-panel"><article className="setting-row">
    {shown?<img className="company-logo" src={shown} alt="Current logo"/>:<div className="setting-icon"><ImageIcon size={20}/></div>}
    <div className="grow"><h2>Company logo</h2><p>Shown at the top of your public page. PNG or JPEG, up to 200 KB.</p><NoticeBox error={action.error} message={action.message}/></div>
    <div className="inline"><Button asChild variant="outline"><label className="cursor-pointer">{action.pending?'Saving…':shown?'Replace':'Upload'}
      <input className="sr-only" type="file" accept="image/png,image/jpeg" disabled={action.pending} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void save(file);}}/></label></Button>
      {shown&&<Button variant="outline" disabled={action.pending} onClick={()=>void save(null)}>Remove logo</Button>}</div>
  </article></section>;
}
export function BoardsSettings({base,href,logo,boards,revision,refresh}:{base:string;href:string;logo:string|null;boards:Board[];revision:number;refresh:()=>void}){
  const [mode,setMode]=useState<{kind:'edit'|'categories'|'grants'|'share'|'archive';id?:string}>();
  const board=boards.find(b=>b.id===mode?.id);
  const [creating,setCreating]=useOpenForm('new-board');
  const close=()=>{setMode(undefined);if(creating)setCreating(false);};
  const active=boards.filter(b=>!b.archived), archived=boards.filter(b=>b.archived);
  const action=useAction();
  async function move(b:Board,by:-1|1){
    const order=active.map(item=>item.id), from=order.indexOf(b.id);
    order.splice(from,1);order.splice(from+by,0,b.id);
    if(await action.run(()=>send(base+'/boards/order',{boards:order})))refresh();
  }
  async function putAway(b:Board,away:boolean){
    if(await action.run(()=>send(base+'/boards/'+b.id+'/archive',{archived:away,version:b.version}),away?`${b.name} is archived.`:`${b.name} is back, with its posts.`)){setMode(undefined);refresh();}
  }
  return <><PageHeading title="Boards" description="Manage where feedback goes and who can see it."><Button onClick={()=>setCreating(true)}><Plus size={16}/> New board</Button></PageHeading>
    <section className="content-panel">
    {active.length?<div className="settings-list">{active.map((b,index)=><article className="setting-row" key={b.id}>
      <div className="setting-icon">{boardIcon(b,20)}</div><div className="grow"><h2>{b.name}</h2><p>{b.description||'No description'} · {b.total} {b.total===1?'post':'posts'}</p><Badge variant="secondary">{audienceNames[b.audience]}</Badge></div>
      <div className="inline"><Button variant="outline" onClick={()=>setMode({kind:'edit',id:b.id})} aria-label={'Edit '+b.name}>Edit</Button>
       {b.audience==='public'&&<Button variant="outline" aria-label={'Share '+b.name} onClick={()=>setMode({kind:'share',id:b.id})}>Share</Button>}
       {b.audience==='custom'&&<Button variant="outline" onClick={()=>setMode({kind:'grants',id:b.id})} aria-label={'Access for '+b.name}>Access</Button>}
       <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={'More actions for '+b.name}><MoreHorizontal size={16}/></Button></DropdownMenuTrigger>
         <DropdownMenuContent align="end"><DropdownMenuItem onSelect={()=>setMode({kind:'categories',id:b.id})}><Tags/> Categories</DropdownMenuItem>
           <DropdownMenuItem disabled={!index||action.pending} onSelect={()=>void move(b,-1)}><ArrowUp/> Move up</DropdownMenuItem>
           <DropdownMenuItem disabled={index===active.length-1||action.pending} onSelect={()=>void move(b,1)}><ArrowDown/> Move down</DropdownMenuItem>
           <DropdownMenuItem onSelect={()=>setMode({kind:'archive',id:b.id})}><Archive/> Archive</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
    </article>)}</div>:<Empty title="No boards yet" description="Create a board to start receiving feedback."/>}
    </section>
    {mode?.kind!=='archive'&&(action.error||action.message)&&<NoticeBox error={action.error} message={action.message}/>}
    {archived.length>0&&<section className="content-panel" aria-label="Archived boards"><div className="settings-list">{archived.map(b=><article className="setting-row" key={b.id}>
      <div className="setting-icon"><Archive size={20}/></div><div className="grow"><h2>{b.name}</h2><p>Archived · {b.total} {b.total===1?'post':'posts'}, hidden from customers</p></div>
      <Button variant="outline" aria-label={'Restore '+b.name} disabled={action.pending} onClick={()=>void putAway(b,false)}>Restore</Button>
    </article>)}</div></section>}
    <CompanyLogo base={base} logo={logo} refresh={refresh}/>
    <Closing>{(creating||mode?.kind==='edit'&&board)&&<BoardEditor board={creating?undefined:board} base={base} close={close} refresh={refresh}/>}</Closing>
    <Closing>{mode?.kind==='categories'&&board&&<Categories board={board} base={base} close={close} refresh={refresh}/>}</Closing>
    <Closing>{mode?.kind==='archive'&&board&&!board.archived&&<Modal title={'Archive '+board.name+'?'} description={`Customers can no longer open this board${board.total?` or its ${board.total} ${board.total===1?'post':'posts'}`:''}, and links to them stop working.`} close={close}>
      <div className="form-stack"><p className="field-help">Nothing is deleted and nobody is told. The team still finds the posts under Filters, Visibility, Archived. Restoring the board brings them back with their votes and comments.</p>
        <NoticeBox error={action.error}/><div className="form-actions"><Button variant="outline" onClick={close}>Cancel</Button><Button disabled={action.pending} onClick={()=>void putAway(board,true)}>Archive board</Button></div></div>
    </Modal>}</Closing>
    <Closing>{mode?.kind==='share'&&board&&<ShareBoard href={href+'/board/'+board.slug} close={close}/>}</Closing>
    <Closing>{mode?.kind==='grants'&&board&&<Grants board={board} base={base} revision={revision} close={close} refresh={refresh}/>}</Closing>
  </>;
}
function MemberEditor({m,base,refresh,close}:{m:Member;base:string;refresh:()=>void;close:()=>void}){
  const [role,setRole]=useState<Role>(m.role);
  const [active,set]=useState(m.active||Boolean(m.pendingSignIn));
  const [confirmVerified,setConfirmVerified]=useState(false);
  const [confirmSignIn,setConfirmSignIn]=useState(false);
  const [password,setPassword]=useState('');
  const action=useAction();
  const protectedAccount=m.legacyCustomer||(m.scopedCustomer&&Boolean(m.replacement));
  const assignStaff=protectedAccount&&role!=='customer'&&(raisesRole(m.role,role)||(!m.active&&active));
  const requiresVerified=active&&(assignStaff||(!m.legacyCustomer&&!m.scopedCustomer&&Boolean(m.replacement)));
  const inactiveStaff=assignStaff&&!active;
  function resetConfirmation(){setConfirmVerified(false);setConfirmSignIn(false);setPassword('');}
  async function save(e:FormEvent){
    e.preventDefault();
    const changed=await action.run(async()=>{
      try {
        return await send(base+'/members/'+m.id,{
          role,active,version:m.version,password:confirmSignIn?password:undefined,
          replacementAccount:requiresVerified&&confirmVerified?m.replacement?.id:undefined,
        });
      } catch(error){
        if(error instanceof RequestProblem&&error.status===428)setConfirmSignIn(true);
        setPassword('');
        throw error;
      }
    });
    if(changed){refresh();close();}
  }
  return <Modal title="Edit member" description={m.name+' · '+m.email} close={close}>
    <form className="form-stack" onSubmit={save}>
      <Choice label="Role" value={role} onValueChange={next=>{setRole(next as Role);resetConfirmation();}}>{roles.map(r=><ChoiceItem value={r} key={r}>{r[0].toUpperCase()+r.slice(1)}</ChoiceItem>)}</Choice>
      <Label className="check-label min-h-11"><Checkbox checked={active} onCheckedChange={checked=>{set(checked===true);resetConfirmation();}}/> Active membership</Label>
      {requiresVerified&&m.replacement&&<Label className="check-label"><Checkbox checked={confirmVerified} onCheckedChange={checked=>setConfirmVerified(checked===true)}/><span className="break-all">{assignStaff?'Assign staff access to ':'Restore access to '}{m.replacement.email}</span></Label>}
      {requiresVerified&&!m.replacement&&<p className="field-help">A verified account is required to assign staff access.</p>}
      {inactiveStaff&&<p className="field-help">Keep an inactive legacy membership as a customer.</p>}
      {active&&m.pendingSignIn&&<p className="field-help">This member gets access after signing in with their own password.</p>}
      {!active&&m.active&&<p className="field-help">Existing sessions lose access when this change is saved.</p>}
      {confirmSignIn&&<Label>Your current password<Input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} autoFocus required maxLength={128}/></Label>}
      <NoticeBox error={action.error}/>
      <div className="form-actions"><Button type="button" variant="outline" onClick={close}>Cancel</Button><Button disabled={action.pending||inactiveStaff||(confirmSignIn&&!password)||Boolean(requiresVerified&&(!m.replacement||!confirmVerified))}>Save member</Button></div>
    </form>
  </Modal>;
}
const amount=(n:number,name:string)=>n+' '+name+(n===1?'':'s');
function BlockCustomer({m,base,refresh,close}:{m:Member;base:string;refresh:()=>void;close:()=>void}){
  const action=useAction();
  return <Modal title={'Block '+m.name+'?'} description="They can no longer post, comment, vote or follow, and get no more emails from this workspace." close={close}>
    <div className="form-stack"><p className="field-help">They are signed out now and can still read the public page. What they wrote and their votes stay. They are not told, and you can unblock them at any time.</p>
      <NoticeBox error={action.error}/><div className="form-actions"><Button variant="outline" onClick={close}>Cancel</Button>
        <Button variant="destructive" disabled={action.pending} onClick={async()=>{if(await action.run(()=>send(base+'/members/'+m.id,{role:m.role,active:false,version:m.version}))){refresh();close();}}}>Block customer</Button></div></div>
  </Modal>;
}
function EraseCustomer({m,base,refresh,close}:{m:Member;base:string;refresh:()=>void;close:()=>void}){
  const [content,setContent]=useState('keep');
  const address=m.email.replace(/^retired:[^:]+:/,'');
  const [email,setEmail]=useState('');
  const action=useAction();
  const {data,error,retry}=useData<{posts:number;comments:number;files:number;votes:number}>(base+'/members/'+m.id+'/content')??{};
  return <Modal drawer title="Delete customer data" description={m.name+' · '+address} close={close}>
    <form className="form-stack" onSubmit={async (e:FormEvent)=>{e.preventDefault();if(await action.run(()=>send(base+'/members/'+m.id+'/erase',{email,content}))){refresh();close();}}}>
      {error?<NoticeBox error={error} retry={retry}/>:!data?<Loading/>:<>
        <p>{amount(data.posts,'post')}, {amount(data.comments,'comment')}, {amount(data.votes,'vote')} and {amount(data.files,'file')}.</p>
        <Choice label="Their posts, comments and votes" value={content} onValueChange={setContent}><ChoiceItem value="keep">Keep them without the name</ChoiceItem><ChoiceItem value="delete">Delete them too</ChoiceItem></Choice>
        <p className="field-help">{content==='keep'?'They show as “Deleted customer” and vote totals stay the same.':'Their posts go with the votes and comments of others on them. Their comments and votes elsewhere are removed, so totals go down.'}</p>
        <p className="field-help">In both cases their name, email address, sign-in, uploaded files and waiting emails are deleted. Names that people typed into other text stay. If they come back later, they start as a new customer. To keep someone out, block them instead.</p>
        <p><strong>This cannot be undone.</strong></p>
        <Label>Type {address} to confirm<Input value={email} onChange={e=>setEmail(e.target.value)} autoComplete="off" maxLength={254} required/></Label>
        <NoticeBox error={action.error}/></>}
      <div className="form-actions"><Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button variant="destructive" disabled={!data||action.pending||email.trim().toLowerCase()!==address}>Delete customer data</Button></div>
    </form>
  </Modal>;
}
export function PeopleSettings({base,revision,refresh,invitationsEnabled}:{base:string;revision:number;refresh:()=>void;invitationsEnabled:boolean}){
  const [draft,setDraft]=useState('');
  const [q,setQ]=useState('');
  const typing=useRef<number>(undefined);
  useEffect(()=>()=>window.clearTimeout(typing.current),[]);
  const find=(value:string)=>{window.clearTimeout(typing.current);setQ(value);setPage(1);};
  const [kind,setKind]=useState('staff');
  const [page,setPage]=useState(1);
  const [selected,setSelected]=useState<Member>();
  const [blocking,setBlocking]=useState<Member>();
  const [erasing,setErasing]=useState<Member>();
  const unblock=useAction();
  const [inviting,setInviting]=useState(false);
  const [inviteSent,setInviteSent]=useState(false);
  const {data,error,retry}=useData<MemberList>(base+'/members?'+new URLSearchParams({q,page:String(page),kind}),revision)??{};
  return <><PageHeading title="People" description="Review members and manage workspace access.">{invitationsEnabled&&<Button onClick={()=>{setInviteSent(false);setInviting(true);}}><Plus size={16}/> Invite teammate</Button>}</PageHeading>
    <section className="content-panel">
    <form className="filter-bar" onSubmit={e=>{e.preventDefault();find(draft);}}>
      <Label className="searchbox"><Search size={16}/><span className="sr-only">Search people</span><Input type="search" value={draft} onChange={e=>{const value=e.target.value;setDraft(value);window.clearTimeout(typing.current);typing.current=window.setTimeout(()=>find(value),250);}} placeholder="Name or email" maxLength={100}/></Label>
      <Choice label="Group" value={kind} onValueChange={next=>{setKind(next);setPage(1);}}><ChoiceItem value="staff">Staff</ChoiceItem><ChoiceItem value="customer">Customers</ChoiceItem><ChoiceItem value="all">Everyone</ChoiceItem></Choice>
    </form>
    {error?<NoticeBox error={error} retry={retry}/>:!data?<Loading/>:<>
     <p className="result-meta" aria-live="polite">{data.total} {data.total===1?'member':'members'}</p>
     {data.members.length?<div className="settings-list">{data.members.map(m=><article className="setting-row" key={m.id}><InitialsAvatar id={m.id} name={m.name}/><div className="grow"><h2>{m.name}</h2><p className="max-sm:truncate" title={m.email}>{m.email}{m.legacyCustomer?' · Legacy workspace account':''}</p></div><Badge variant="secondary" className="capitalize">{m.active?m.role:m.pendingSignIn?'Pending sign-in':m.role==='customer'?'Blocked':'Inactive'}</Badge>
      <Button variant="outline" aria-label={'Edit '+m.name} onClick={()=>setSelected(m)}>Edit</Button>
      {m.role==='customer'&&<DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={'More actions for '+m.name}><MoreHorizontal size={16}/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
        {m.active?<DropdownMenuItem onSelect={()=>setBlocking(m)}><Ban/> Block</DropdownMenuItem>:!m.pendingSignIn&&!m.replacement&&<DropdownMenuItem disabled={unblock.pending} onSelect={()=>void unblock.run(()=>send(base+'/members/'+m.id,{role:m.role,active:true,version:m.version}),m.name+' can take part again.').then(done=>{if(done)refresh();})}><Undo2/> Unblock</DropdownMenuItem>}
        <DropdownMenuItem variant="destructive" onSelect={()=>setErasing(m)}><Trash2/> Delete customer data</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}</article>)}</div>:<Empty title="No matching members"/>}
     <PageNav page={data.page} size={data.pageSize} total={data.total} change={setPage}/>
    </>}
    <NoticeBox error={unblock.error} message={unblock.message||(inviteSent?'Invitation sent.':undefined)}/>
    {invitationsEnabled&&<PendingInvitations base={base} revision={revision} refresh={refresh}/>}
    </section>
    <Closing>{inviting&&<InviteTeammate base={base} close={()=>setInviting(false)} sent={()=>{setInviting(false);setInviteSent(true);refresh();}}/>}</Closing>
    <Closing>{blocking&&<BlockCustomer m={blocking} base={base} refresh={refresh} close={()=>setBlocking(undefined)}/>}</Closing>
    <Closing>{erasing&&<EraseCustomer m={erasing} base={base} refresh={refresh} close={()=>setErasing(undefined)}/>}</Closing>
    <Closing>{selected&&<MemberEditor m={selected} base={base} refresh={refresh} close={()=>setSelected(undefined)}/>}</Closing>
  </>;
}
// Records written before these actions had readable names.
const earlierNames:Record<string,string>={'invitation.create':'Invited a teammate','invitation.cancel':'Cancelled an invitation'};
export function ActivityPage({base,revision}:{base:string;revision:number}){
  const [page,setPage]=useState(1);
  const {data,error,retry}=useData<{activity:Activity[];total:number;page:number;pageSize:number}>(base+'/activity?page='+page,revision)??{};
  return <><PageHeading title="Activity" description="Changes made by the product team."/><section className="content-panel">
  {error?<NoticeBox error={error} retry={retry}/>:!data?<Loading/>:data.activity.length?<><div className="settings-list">{data.activity.map(entry=><article className="setting-row" key={entry.id}><InitialsAvatar name={entry.actor}/>
   <div className="grow"><h2>{earlierNames[entry.action]??entry.action}</h2><p>{entry.actor}</p></div><time dateTime={entry.at}>{day(entry.at)}</time></article>)}</div>
   <PageNav page={page} size={data.pageSize} total={data.total} change={setPage}/></>:<Empty title="No team activity yet"/>}
  </section></>;
}
