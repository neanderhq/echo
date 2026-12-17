'use client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Label } from './ui/label';
import { Choice, ChoiceGroup, ChoiceItem } from './echo-choice';
import Link from 'next/link';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronUp, Download, Filter, Globe, LockKeyhole, MessageCircle, Plus, Search, ShieldCheck } from 'lucide-react';
import { roadmapStatuses,statuses,statusNames, type Board, type Post, type RoadmapPage, type Viewer } from '../lib/echo/model';
import { day,Empty,Loading,Modal,NoticeBox,PageNav,send,StatusPill,useAction,useData } from './echo-ui';

type Filters={q:string;board:string;category:string;status:string;sort:string;archived:string};
const defaults:Filters={q:'',board:'',category:'',status:'',sort:'trending',archived:'0'};
type List={posts:Post[];total:number;page:number;pageSize:number};

function boardIcon(board:Board){return board.audience==='public'?<Globe size={15}/>:board.audience==='staff'?<LockKeyhole size={15}/>:<ShieldCheck size={15}/>;}
export function BoardList({boards,selected,choose}:{boards:Board[];selected:string;choose:(id:string)=>void}){
  return <nav className="board-nav" aria-label="Feedback boards">
    <h2>Boards</h2>
    <Button variant="ghost" className={selected?'':'selected'} onClick={()=>choose('')} aria-pressed={!selected}><MessageCircle size={15}/><span>All feedback</span><small>{boards.reduce((n,b)=>n+b.total,0)}</small></Button>
    {boards.map(b=><Button variant="ghost" key={b.id} className={selected===b.id?'selected':''} onClick={()=>choose(b.id)} aria-pressed={selected===b.id}>
      {boardIcon(b)}<span>{b.name}</span><small>{b.total}</small></Button>)}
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
      <Choice label="Board" required value={selected} onValueChange={next=>{setSelected(next);setCategory('');}}>
        {boards.map(b=><ChoiceItem key={b.id} value={b.id}>{b.name}{b.audience==='public'?'':' · restricted'}</ChoiceItem>)}</Choice>
      <Label>Title<Input required minLength={4} maxLength={120} placeholder="A short, specific title" value={title} onChange={e=>setTitle(e.target.value)}/></Label>
      {suggestions?.data?.posts.length ? <div className="suggestions"><strong>Similar feedback</strong>{suggestions.data.posts.slice(0,3).map(p=><Link href={href+'/post/'+p.id} key={p.id}>{p.title} <ArrowUpRight size={13}/></Link>)}</div>:null}
      <Label>Details<Textarea rows={5} minLength={10} maxLength={6000} required placeholder="What would help, and why?" value={body} onChange={e=>setBody(e.target.value)}/></Label>
      <Choice label="Category" value={category} onValueChange={next=>setCategory(next)}><ChoiceItem value="">Uncategorized</ChoiceItem>{current?.categories.map(c=><ChoiceItem value={c.id} key={c.id}>{c.name}</ChoiceItem>)}</Choice>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><Button type="button" variant="outline" onClick={close}>Cancel</Button>
      <Button disabled={action.pending||!selected}>{action.pending?'Posting…':'Create post'}</Button></div>
    </form>
  </Modal>;
}
export function Vote({post,base,viewer,signIn,refresh}:{post:Pick<Post,'id'|'title'|'votes'|'voted'>;base:string;viewer:Viewer|null;signIn:()=>void;refresh:()=>void}){
  const action=useAction();
  return <div className="vote-wrap"><Button variant="outline" className={`vote ${post.voted?'voted':''}`} type="button" disabled={action.pending}
    aria-pressed={post.voted} aria-label={`${post.voted?'Remove vote':'Vote'} for ${post.title}, ${post.votes} votes`}
    onClick={async()=>{if(!viewer){signIn();return;}const result=await action.run(()=>send(base+'/posts/'+post.id+'/vote',{active:!post.voted}));if(result)refresh();}}>
    {post.voted?<Check aria-hidden size={17}/>:<ChevronUp aria-hidden size={17}/>}<span>{post.votes}</span></Button>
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
  const narrowed=Boolean(filter.q.trim() || filter.status || filter.category || filter.archived==='1' || page>1);
  const emptyDescription=staffView
    ? 'Customer requests will appear here as they arrive.'
    : selected ? 'Use New post to share the first request on this board.' : 'Use New post to share the first request.';
  const board=boards.find(b=>b.id===draft.board);
  function choose(id:string){if(navigateBoard){navigateBoard(id);return;}const next={...draft,board:id,category:''};setDraft(next);setFilter(next);setPage(1);}
  function apply(event:FormEvent){event.preventDefault();setFilter(draft);setPage(1);}
  function clear(){setDraft(initial);setFilter(initial);setPage(1);}
  const csv=new URLSearchParams(params);csv.delete('staff');csv.delete('page');
  return <>
    {!staffView&&<section className="hero"><div className="hero-content">
      <p className="eyebrow">Feedback hub</p><h1>Help shape what’s next.</h1><p>Share an idea, vote for what matters, and see what we’re building.</p>
      </div></section>}
    <div className={staffView?'workspace-list':'board-layout'}>
      <BoardList boards={boards} selected={filter.board} choose={choose}/>
      <section className="content-panel">
        <header className="section-head"><div>{staffView?<h1>Feedback inbox</h1>:<h2>{selected?.name??'All feedback'}</h2>}<p>{staffView?'Review and organize what customers are asking for.':selected?.description??'Explore ideas from the community.'}</p></div>
          <div className="inline">{staffView&&['admin','manager'].includes(viewer?.role??'')&&<Button asChild variant="outline"><a href={base+'/export?'+csv}><Download size={16}/> CSV</a></Button>}
            <Button disabled={!boards.length} onClick={()=>viewer?setCreating(true):signIn()}><Plus size={18}/> New post</Button></div></header>
        <form className="filter-bar" aria-label="Feedback filters" onSubmit={apply}>
          <Label className="searchbox"><Search size={17}/><span className="sr-only">Search feedback</span><Input type="search" value={draft.q} maxLength={120} placeholder="Search feedback" onChange={e=>setDraft({...draft,q:e.target.value})}/></Label>
          <Button variant="outline" type="button" aria-expanded={filterOpen} onClick={()=>setFilterOpen(!filterOpen)}><Filter size={16}/> Filters</Button>
          <Button variant="outline" type="submit">Apply</Button>
          {filterOpen&&<div className="filter-extra">
            <Choice label="Sort" value={draft.sort} onValueChange={next=>setDraft({...draft,sort:next})}><ChoiceItem value="trending">Trending</ChoiceItem><ChoiceItem value="top">Top voted</ChoiceItem><ChoiceItem value="newest">Newest</ChoiceItem></Choice>
            <Choice label="Status" value={draft.status} onValueChange={next=>setDraft({...draft,status:next})}><ChoiceItem value="">All statuses</ChoiceItem>{statuses.map(s=><ChoiceItem key={s} value={s}>{statusNames[s]}</ChoiceItem>)}</Choice>
            <Choice label="Category" value={draft.category} onValueChange={next=>setDraft({...draft,category:next})}><ChoiceItem value="">All categories</ChoiceItem>{(board?[board]:boards).map(b=><ChoiceGroup key={b.id} label={b.name}>{b.categories.map(c=><ChoiceItem value={c.id} key={c.id}>{c.name}</ChoiceItem>)}</ChoiceGroup>)}</Choice>
            {staffView&&<Choice label="Visibility" value={draft.archived} onValueChange={next=>setDraft({...draft,archived:next})}><ChoiceItem value="0">Active</ChoiceItem><ChoiceItem value="1">Archived</ChoiceItem></Choice>}
            <Button type="button" variant="ghost" onClick={clear}>Clear filters</Button>
          </div>}
        </form>
        {data&&<div className="result-meta" aria-live="polite">{data.total} {data.total===1?'result':'results'}{filter.q&&<> for “{filter.q}”</>}</div>}
        {error?<div className="panel-padded"><NoticeBox error={error}/><Button variant="outline" onClick={()=>setRetry(n=>n+1)}>Try again</Button></div>:!data?<Loading/>:!data.posts.length?(narrowed
          ? <Empty title="No matching feedback" description="Try a different search or clear your filters."
              action={<Button variant="outline" onClick={clear}>Clear filters</Button>}/>
          : <Empty title="No feedback yet" description={emptyDescription}/>)
          :<div className="post-list">
          {data.posts.map(p=><article key={p.id} className="post-row">
            <Vote post={p} base={base} viewer={viewer} signIn={signIn} refresh={refresh}/>
            <div className="post-summary"><PostHeading staff={staffView}><Link href={href+(staffView?'/staff/post/':'/post/')+p.id}>{p.title}</Link></PostHeading>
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

export function Roadmap({base,href,boards,viewer,revision,refresh,signIn}:{base:string;href:string;boards:Board[];viewer:Viewer|null;revision:number;refresh:()=>void;signIn:()=>void}){
  const [board,setBoard]=useState('');
  const [page,setPage]=useState(1);
  const params=new URLSearchParams({page:String(page)});
  if(board)params.set('board',board);
  const {data,error}=useData<RoadmapPage>(base+'/roadmap?'+params,revision)??{};
  const largestColumn=Math.max(...roadmapStatuses.map(status=>data?.statusTotals[status]??0));
  return <><section className="hero"><div className="hero-content"><p className="eyebrow">Product roadmap</p><h1>From idea to shipped.</h1><p>Follow the ideas moving through the product team.</p></div></section>
  <div className="section-head roadmap-head"><div><h2>What we’re working on</h2><p>Updates appear as each idea moves forward.</p></div><Choice label="Board" value={board} onValueChange={next=>{setBoard(next);setPage(1);}}><ChoiceItem value="">All accessible boards</ChoiceItem>{boards.map(b=><ChoiceItem key={b.id} value={b.id}>{b.name}</ChoiceItem>)}</Choice></div>
  <NoticeBox error={error}/>
  {!data&&!error?<Loading/>:<div className="roadmap-grid">{roadmapStatuses.map(s=>{
    const posts=data?.posts.filter(p=>p.status===s)??[];
    const total=data?.statusTotals[s]??0;
    return <section key={s} className="roadmap-column"><header><StatusPill status={s} variant="outline"/><span>{total}</span></header>
    {posts.length?posts.map(p=><article className="roadmap-card" key={p.id}><Vote post={p} base={base} viewer={viewer} refresh={refresh} signIn={signIn}/>
      <div><Link href={href+'/post/'+p.id}>{p.title}</Link><p>{p.board}</p></div></article>):<p className="column-empty">{total?'No feedback on this page.':'No feedback here yet.'}</p>}
    </section>;
  })}</div>}
  {data&&<PageNav page={page} total={largestColumn} size={data.pageSize} change={setPage}/>}
  </>;
}
export function DateText({value}:{value:string}){return <time dateTime={value}>{day(value)}</time>;}

function PostHeading({staff,children}:{staff:boolean;children:ReactNode}){
  return staff?<h2>{children}</h2>:<h3>{children}</h3>;
}
