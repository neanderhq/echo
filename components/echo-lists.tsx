'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { ArrowUpRight, ChevronUp, Download, Filter, Globe, LockKeyhole, MessageCircle, Plus, Search, ShieldCheck } from 'lucide-react';
import { statuses,statusNames, type Board, type Post, type Status, type Viewer } from '../lib/echo/model';
import { day,Empty,Loading,Modal,NoticeBox,PageNav,send,StatusPill,useAction,useData } from './echo-ui';

type Filters={q:string;board:string;category:string;status:string;sort:string;archived:string};
const defaults:Filters={q:'',board:'',category:'',status:'',sort:'trending',archived:'0'};
type List={posts:Post[];total:number;page:number;pageSize:number};

function boardIcon(board:Board){return board.audience==='public'?<Globe size={15}/>:board.audience==='staff'?<LockKeyhole size={15}/>:<ShieldCheck size={15}/>;}
export function BoardList({boards,selected,choose}:{boards:Board[];selected:string;choose:(id:string)=>void}){
  return <nav className="board-nav" aria-label="Feedback boards">
    <h2>Boards</h2>
    <button className={selected?'':'selected'} onClick={()=>choose('')} aria-pressed={!selected}><MessageCircle size={15}/><span>All feedback</span><small>{boards.reduce((n,b)=>n+b.total,0)}</small></button>
    {boards.map(b=><button key={b.id} className={selected===b.id?'selected':''} onClick={()=>choose(b.id)} aria-pressed={selected===b.id}>
      {boardIcon(b)}<span>{b.name}</span><small>{b.total}</small></button>)}
  </nav>;
}
export function CreatePost({base,href,boards,board,close,refresh,onOpen}:{base:string;href:string;boards:Board[];board:string;close:()=>void;refresh:()=>void;onOpen:(id:string)=>void}){
  const [selected,setSelected]=useState(board||boards.find(b=>b.audience==='public')?.id||boards[0]?.id||'');
  const [title,setTitle]=useState('');
  const [body,setBody]=useState('');
  const [category,setCategory]=useState('');
  const [key]=useState(()=>crypto.randomUUID());
  const current=boards.find(b=>b.id===selected);
  const suggestions=useData<List>(title.trim().length>=4 && selected?base+'/posts?'+new URLSearchParams({q:title.trim().slice(0,100), board:selected}):null);
  const action=useAction();
  async function submit(event:FormEvent){
    event.preventDefault();
    const result=await action.run(()=>send<{id:string}>(base+'/posts',{board:selected,title,body,category:category||null,key}));
    if(result){refresh();close();onOpen(result.id);}
  }
  return <Modal title="Share feedback" description="Tell us what you want to do and what’s getting in the way." close={close}>
    <form className="form-stack" onSubmit={submit}>
      <label>Board<select required value={selected} onChange={e=>{setSelected(e.target.value);setCategory('');}}>
        {boards.map(b=><option key={b.id} value={b.id}>{b.name}{b.audience==='public'?'':' · restricted'}</option>)}</select></label>
      <label>Title<input required minLength={4} maxLength={120} placeholder="A short, specific title" value={title} onChange={e=>setTitle(e.target.value)}/></label>
      {suggestions?.data?.posts.length ? <div className="suggestions"><strong>Similar feedback</strong>{suggestions.data.posts.slice(0,3).map(p=><Link href={href+'/post/'+p.id} key={p.id}>{p.title} <ArrowUpRight size={13}/></Link>)}</div>:null}
      <label>Details<textarea rows={5} minLength={10} maxLength={6000} required placeholder="What would help, and why?" value={body} onChange={e=>setBody(e.target.value)}/></label>
      <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Uncategorized</option>{current?.categories.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><button type="button" className="button subtle" onClick={close}>Cancel</button>
      <button className="button primary" disabled={action.pending||!selected}>{action.pending?'Posting…':'Create post'}</button></div>
    </form>
  </Modal>;
}
export function Vote({post,base,viewer,signIn,refresh}:{post:Post;base:string;viewer:Viewer|null;signIn:()=>void;refresh:()=>void}){
  const action=useAction();
  return <div className="vote-wrap"><button className={`vote ${post.voted?'voted':''}`} type="button" disabled={action.pending}
    aria-pressed={post.voted} aria-label={`${post.voted?'Remove vote':'Vote'} for ${post.title}, ${post.votes} votes`}
    onClick={async()=>{if(!viewer){signIn();return;}const result=await action.run(()=>send(base+'/posts/'+post.id+'/vote',{active:!post.voted}));if(result)refresh();}}>
    <ChevronUp size={17}/><span>{post.votes}</span></button>
    {action.error&&<span className="vote-error" role="alert">{action.error}</span>}</div>;
}
export function PostList({base,href,boards,viewer,staffView,revision,refresh,signIn,openPost,initialBoard,navigateBoard}:{
 base:string;href:string;boards:Board[];viewer:Viewer|null;staffView:boolean;revision:number;refresh:()=>void;signIn:()=>void;openPost:(id:string,staffView?:boolean)=>void;initialBoard?:string;navigateBoard?:(id:string)=>void;
}){
  const initial=initialBoard?{...defaults,board:initialBoard}:defaults;
  const [draft,setDraft]=useState<Filters>(initial);
  const [filter,setFilter]=useState<Filters>(initial);
  const [page,setPage]=useState(1);
  const [creating,setCreating]=useState(false);
  const [filterOpen,setFilterOpen]=useState(false);
  const [retry,setRetry]=useState(0);
  const params=new URLSearchParams({sort:filter.sort,archived:filter.archived,page:String(page)});
  for(const key of ['q','board','status','category'] as const)if(filter[key])params.set(key,filter[key]);
  if(staffView)params.set('staff','1');
  const {data,error}=useData<List>(base+'/posts?'+params,revision+retry)??{};
  const selected=boards.find(b=>b.id===filter.board);
  const board=boards.find(b=>b.id===draft.board);
  function choose(id:string){if(navigateBoard){navigateBoard(id);return;}const next={...draft,board:id,category:''};setDraft(next);setFilter(next);setPage(1);}
  function apply(event:FormEvent){event.preventDefault();setFilter(draft);setPage(1);}
  function clear(){setDraft(initial);setFilter(initial);setPage(1);}
  const csv=new URLSearchParams(params);csv.delete('staff');csv.delete('page');
  return <>
    {!staffView&&<section className="hero"><div className="hero-content">
      <p className="eyebrow">THE FEEDBACK HUB</p><h1>Help shape what’s next.</h1><p>Share an idea, vote for what matters, and see what we’re building.</p>
      </div><div className="hero-decoration" aria-hidden><span/><span/><span/></div></section>}
    <div className={staffView?'workspace-list':'board-layout'}>
      <BoardList boards={boards} selected={filter.board} choose={choose}/>
      <section className="content-panel">
        <header className="section-head"><div><h2>{staffView?'Feedback inbox':selected?.name??'All feedback'}</h2><p>{staffView?'Review and organize what customers are asking for.':selected?.description??'Explore ideas from the community.'}</p></div>
          <div className="inline">{staffView&&['admin','manager'].includes(viewer?.role??'')&&<a className="button subtle" href={base+'/export?'+csv}><Download size={16}/> CSV</a>}
            <button className="button primary" disabled={!boards.length} onClick={()=>viewer?setCreating(true):signIn()}><Plus size={18}/> New post</button></div></header>
        <form className="filter-bar" aria-label="Feedback filters" onSubmit={apply}>
          <label className="searchbox"><Search size={17}/><span className="sr-only">Search feedback</span><input type="search" value={draft.q} maxLength={120} placeholder="Search feedback" onChange={e=>setDraft({...draft,q:e.target.value})}/></label>
          <button className="button subtle" type="button" aria-expanded={filterOpen} onClick={()=>setFilterOpen(!filterOpen)}><Filter size={16}/> Filters</button>
          <button className="button subtle" type="submit">Apply</button>
          {filterOpen&&<div className="filter-extra">
            <label>Sort<select value={draft.sort} onChange={e=>setDraft({...draft,sort:e.target.value})}><option value="trending">Trending</option><option value="top">Top voted</option><option value="newest">Newest</option></select></label>
            <label>Status<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value})}><option value="">All statuses</option>{statuses.map(s=><option key={s} value={s}>{statusNames[s]}</option>)}</select></label>
            <label>Category<select value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}><option value="">All categories</option>{(board?[board]:boards).map(b=><optgroup key={b.id} label={b.name}>{b.categories.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</optgroup>)}</select></label>
            {staffView&&<label>Visibility<select value={draft.archived} onChange={e=>setDraft({...draft,archived:e.target.value})}><option value="0">Active</option><option value="1">Archived</option></select></label>}
            <button type="button" className="button quiet" onClick={clear}>Clear filters</button>
          </div>}
        </form>
        {data&&<div className="result-meta" aria-live="polite">{data.total} {data.total===1?'result':'results'}{filter.q&&<> for “{filter.q}”</>}</div>}
        {error?<div className="panel-padded"><NoticeBox error={error}/><button className="button subtle" onClick={()=>setRetry(n=>n+1)}>Try again</button></div>:!data?<Loading/>:!data.posts.length?<Empty title="No matching feedback" description="Try a different search or clear your filters." action={<button className="button subtle" onClick={clear}>Clear filters</button>}/>:<div className="post-list">
          {data.posts.map(p=><article key={p.id} className="post-row">
            <Vote post={p} base={base} viewer={viewer} signIn={signIn} refresh={refresh}/>
            <div className="post-summary"><h3><Link href={href+(staffView?'/staff/post/':'/post/')+p.id}>{p.title}</Link></h3>
              <p>{p.body}</p><div className="post-meta"><span>{p.board}</span>{p.category&&<span>{p.category}</span>}<span><MessageCircle size={13}/> {p.comments}</span>{staffView&&p.owner&&<span>{p.owner}</span>}</div></div>
            <div className="post-status"><StatusPill status={p.status}/>{staffView&&p.archived&&<small>Archived</small>}</div>
          </article>)}
        </div>}
        {data&&<PageNav page={page} total={data.total} size={data.pageSize} change={setPage}/>}
      </section>
    </div>
    {creating&&<CreatePost base={base} href={href} boards={boards} board={filter.board} refresh={refresh} close={()=>setCreating(false)} onOpen={id=>openPost(id,staffView)}/>}
  </>;
}

const columns:Status[]=['review','planned','progress','complete'];
export function Roadmap({base,href,boards,viewer,revision,refresh,signIn}:{base:string;href:string;boards:Board[];viewer:Viewer|null;revision:number;refresh:()=>void;signIn:()=>void}){
  const [board,setBoard]=useState('');
  const {data,error}=useData<List>(base+'/roadmap'+(board?'?board='+board:''),revision)??{};
  return <><section className="hero roadmap-hero"><div className="hero-content"><p className="eyebrow">PRODUCT ROADMAP</p><h1>From idea to shipped.</h1><p>Follow the ideas moving through the product team.</p></div><div className="hero-decoration" aria-hidden><span/><span/><span/></div></section>
  <div className="section-head roadmap-head"><div><h2>What we’re working on</h2><p>Updates appear as each idea moves forward.</p></div><label>Board<select value={board} onChange={e=>setBoard(e.target.value)}><option value="">All accessible boards</option>{boards.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label></div>
  <NoticeBox error={error}/>
  {!data&&!error?<Loading/>:<div className="roadmap-grid">{columns.map(s=>{
    const posts=data?.posts.filter(p=>p.status===s)??[];
    return <section key={s} className="roadmap-column"><header><StatusPill status={s}/><span>{posts.length}</span></header>
    {posts.length?posts.map(p=><article className="roadmap-card" key={p.id}><Vote post={p} base={base} viewer={viewer} refresh={refresh} signIn={signIn}/>
      <div><Link href={href+'/post/'+p.id}>{p.title}</Link><p>{p.board}</p></div></article>):<p className="column-empty">No feedback here yet.</p>}
    </section>;
  })}</div>}</>;
}
export function DateText({value}:{value:string}){return <time dateTime={value}>{day(value)}</time>;}
