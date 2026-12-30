'use client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Label } from './ui/label';
import { Choice, ChoiceGroup, ChoiceItem } from './echo-choice';
import { PageHeading } from './app-shell';
import Link from 'next/link';
import { usePathname,useRouter,useSearchParams } from 'next/navigation';
import { startTransition, useOptimistic, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronUp, Download, Globe, ListFilter, LockKeyhole, MessageCircle, Plus, ShieldCheck, X } from 'lucide-react';
import { InitialsAvatar } from './initials-avatar';
import { ListCount, SearchBox } from './echo-table';
import { MultiSelect } from './multi-select';
import { feedbackViews,manager,priorities,roadmapStatuses,statuses,statusNames, type Board, type Post, type PostPage, type RoadmapPage, type Viewer } from '../lib/echo/model';
import { Closing, useLeave, useOpenForm, Empty,Loading,Modal,NoticeBox,PageNav,plainClick,preload,StatusPill,useData,useParticipation,type Identify, PageLoading, useOpening } from './echo-ui';

type Filters={q:string;board:string;category:string;status:string;sort:string;archived:string;show:string;owner:string;tag:string;priority:string};
const defaults:Filters={q:'',board:'',category:'',status:'',sort:'trending',archived:'0',show:'',owner:'',tag:'',priority:''};
const filterNames=Object.keys(defaults) as (keyof Filters)[];
const viewNames={new:'New this week',reply:'Needs a reply',active:'Open ideas'};

export function boardIcon(board:Board,size=15){return board.audience==='public'?<Globe size={size}/>:board.audience==='staff'?<LockKeyhole size={size}/>:<ShieldCheck size={size}/>;}
/** The first request of the feedback list, so it can be loaded ahead. */
export const firstFeedback=(base:string,staffView:boolean)=>base+'/posts?sort=trending&archived=0&page=1'+(staffView?'&staff=1':'');
export function BoardList({boards,selected,choose}:{boards:Board[];selected:string;choose:(id:string)=>void}){
  return <Choice quiet label="Board" value={selected} onValueChange={choose}>
    <ChoiceItem value="">All boards</ChoiceItem>
    {boards.map(b=><ChoiceItem key={b.id} value={b.id}>{b.audience!=='public'&&boardIcon(b)}{b.name}</ChoiceItem>)}
  </Choice>;
}
export function CreatePost({base,href,boards,board,viewer,identify,close,refresh,onOpen,inPlace}:{inPlace?:boolean;viewer:Viewer|null;identify?:Identify;base:string;href:string;boards:Board[];board:string;close:()=>void;refresh:()=>void;onOpen:(id:string)=>void}){
  const [selected,setSelected]=useState(board||boards.find(b=>b.audience==='public')?.id||boards[0]?.id||'');
  const [title,setTitle]=useState('');
  const [body,setBody]=useState('');
  const [category,setCategory]=useState('');
  const [key]=useState(()=>crypto.randomUUID());
  const current=boards.find(b=>b.id===selected);
  const suggestions=useData<PostPage>(title.trim().length>=4 && selected?base+'/posts?'+new URLSearchParams({q:title.trim().slice(0,100), board:selected, similar:'1'}):null);
  const action=useParticipation(base,viewer,identify);
  const {leave,question}=useLeave(Boolean(title.trim()||body.trim()),close);
  function submit(event:FormEvent){
    event.preventDefault();
    void action.submit({kind:'post',board:selected,title,body,category:category||null,key},saved=>{refresh();if(!inPlace||!saved.id)close();if(saved.id)onOpen(saved.id);});
  }
  return <Modal drawer title="Share feedback" description="Tell us what you want to do and what’s getting in the way." close={leave} asks>{question}
    <form className="form-stack" onSubmit={submit}>
      <Choice label="Board" required value={selected} onValueChange={next=>{setSelected(next);setCategory('');}}>
        {boards.map(b=><ChoiceItem key={b.id} value={b.id}>{b.name}{b.audience==='public'?'':' · restricted'}</ChoiceItem>)}</Choice>
      <Label>Title<Input required minLength={4} maxLength={120} placeholder="A short, specific title" value={title} onChange={e=>setTitle(e.target.value)}/></Label>
      {suggestions?.data?.posts.length ? <div className="suggestions"><strong>Similar feedback</strong>{suggestions.data.posts.slice(0,3).map(p=><Link href={href+'/post/'+p.id} key={p.id}>{p.title} <ArrowUpRight size={13}/></Link>)}</div>:null}
      <Label>Details<Textarea rows={5} minLength={10} maxLength={6000} required placeholder="What would help, and why?" value={body} onChange={e=>setBody(e.target.value)}/></Label>
      <Choice label="Category" value={category} onValueChange={next=>setCategory(next)}><ChoiceItem value="">Uncategorized</ChoiceItem>{current?.categories.map(c=><ChoiceItem value={c.id} key={c.id}>{c.name}</ChoiceItem>)}</Choice>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><Button type="button" variant="outline" onClick={leave}>Cancel</Button>
      <Button disabled={action.pending||!selected}>{action.pending?'Posting…':'Create post'}</Button></div>
    </form>
  </Modal>;
}
/** A square with the arrow over the number. `inline` puts them side by side, as high as the buttons next to it. */
export function Vote({post,base,viewer,identify,refresh,inline=false}:{inline?:boolean;post:Pick<Post,'id'|'title'|'votes'|'voted'>;base:string;viewer:Viewer|null;identify?:Identify;refresh:()=>void}){
  const action=useParticipation(base,viewer,identify);
  return <div className="vote-wrap"><Button variant="outline" className={`vote ${inline?'vote-inline':'vote-square'} ${post.voted?'voted':''}`} type="button" disabled={action.pending}
    aria-pressed={post.voted} aria-label={`${post.voted?'Remove vote':'Vote'} for ${post.title}, ${post.votes} votes`}
    onClick={()=>void action.submit({kind:'vote',post:post.id},refresh,!post.voted)}>
    {post.voted?<Check aria-hidden size={17}/>:<ChevronUp aria-hidden size={17}/>}<span>{post.votes}</span></Button>
    {action.error&&<span className="vote-error" role="alert">{action.error}</span>}</div>;
}
export function PostList({base,href,boards,viewer,staffView,revision,refresh,identify,openPost,initialBoard,navigateBoard}:{
 base:string;href:string;boards:Board[];viewer:Viewer|null;staffView:boolean;revision:number;refresh:()=>void;identify?:Identify;openPost:(id:string)=>void;initialBoard?:string;navigateBoard?:(id:string)=>void;
}){
  // Filters live in the address, so Back, reload and shared links keep them.
  const initial=initialBoard?{...defaults,board:initialBoard}:defaults;
  const query=useSearchParams().toString(), path=usePathname(), router=useRouter();
  // The next address counts at once, so two quick choices never undo each other.
  const [current,setCurrent]=useOptimistic(query);
  const saved=new URLSearchParams(current);
  const filter={...initial};
  for(const name of filterNames)filter[name]=saved.get(name)??initial[name];
  const page=Math.max(1,Number.parseInt(saved.get('page')??'')||1);
  // The box follows the address (Back, a shared link), but not the searches it asked for itself: someone may still be typing.
  const [text,setText]=useState(filter.q);
  const [shown,setShown]=useState(filter.q);
  const [asked,setAsked]=useState<string[]>([]);
  if(shown!==filter.q){
    setShown(filter.q);
    if(asked.includes(filter.q))setAsked(asked.slice(asked.indexOf(filter.q)+1));
    else{setAsked([]);setText(filter.q);}
  }
  const typing=useRef<number>(undefined);
  useEffect(()=>()=>window.clearTimeout(typing.current),[]);
  function show(next:Filters,nextPage=1,replace=false){
    window.clearTimeout(typing.current);
    const address=new URLSearchParams();
    for(const name of filterNames)if(next[name]!==initial[name])address.set(name,next[name]);
    if(nextPage>1)address.set('page',String(nextPage));
    if(next.q!==filter.q)setAsked([...asked,next.q]);
    // A search still on its way does not close a post that was opened meanwhile.
    const open=staffView&&new URLSearchParams(location.search).get('post');
    if(open)address.set('post',open);
    const to=path+(address.size?'?'+address:'');
    startTransition(()=>{setCurrent(address.toString());if(replace)router.replace(to,{scroll:false});else router.push(to,{scroll:nextPage!==page});});
  }
  function search(value:string){
    setText(value);
    window.clearTimeout(typing.current);
    typing.current=window.setTimeout(()=>show({...filter,q:value},1,true),250);
  }
  const [creating,setCreating]=useOpenForm('new-post');
  const [filterOpen,setFilterOpen]=useState(false);
  const [retry,setRetry]=useState(0);
  const params=new URLSearchParams({sort:filter.sort,archived:filter.archived,page:String(page)});
  const members=useData<Viewer[]>(staffView?base+'/staff':null)?.data, tagsInUse=useData<string[]>(staffView?base+'/tags':null,revision)?.data;
  for(const key of ['q','board','status','category','show','owner','tag','priority'] as const)if(filter[key])params.set(key,filter[key]);
  if(staffView)params.set('staff','1');
  const {data,error}=useData<PostPage>(base+'/posts?'+params,revision+retry)??{};
  const selected=boards.find(b=>b.id===filter.board);
  const narrowed=Boolean(filter.q.trim() || filter.status || filter.category || filter.archived==='1' || filter.show || filter.owner || filter.tag || filter.priority || page>1);
  const emptyDescription=staffView
    ? boards.length ? 'Customer requests will appear here as they arrive.' : viewer?.role==='admin' ? 'Feedback is collected on boards. Create the first one to start.' : 'There is no board yet. An admin can create one.'
    : !boards.length ? 'Nothing is open for feedback yet. Please come back soon.'
    : selected ? 'Use New post to share the first request on this board.' : 'Use New post to share the first request.';
  const set=(change:Partial<Filters>)=>show({...filter,q:text,...change});
  const title=(value:string)=>value[0].toUpperCase()+value.slice(1);
  const chips:[string,Partial<Filters>][]=[];
  if(filter.sort!==defaults.sort)chips.push(['Sort: '+(filter.sort==='top'?'Top voted':'Newest'),{sort:defaults.sort}]);
  if(filter.category)chips.push(['Category: '+(boards.flatMap(b=>b.categories).find(c=>c.id===filter.category)?.name??'Unavailable'),{category:''}]);
  if(filter.owner)chips.push(['Owner: '+(filter.owner==='none'?'Unassigned':members?.find(m=>m.id===filter.owner)?.name??'…'),{owner:''}]);
  if(filter.priority)chips.push(['Priority: '+title(filter.priority),{priority:''}]);
  if(filter.tag)chips.push(['Tag: '+filter.tag,{tag:''}]);
  if(filter.show)chips.push([viewNames[filter.show as keyof typeof viewNames]??filter.show,{show:''}]);
  if(filter.archived==='1')chips.push(['Archived',{archived:'0'}]);
  const inUse=chips.length;
  // While someone searches, the rows of the same view stay until the new ones arrive.
  const scope=[base,filter.board,filter.category,filter.status,filter.sort,filter.archived,filter.show,filter.owner,filter.tag,filter.priority].join('|');
  const [last,setLast]=useState<{scope:string;data:PostPage}>();
  if(data&&last?.data!==data)setLast({scope,data});
  const list=data??(last?.scope===scope?last.data:undefined);
  const opening=useOpening(data||error);
  function choose(id:string){window.clearTimeout(typing.current);if(navigateBoard){navigateBoard(id);return;}set({board:id,category:''});}
  function apply(event:FormEvent){event.preventDefault();show({...filter,q:text},1,true);}
  function clear(){setText('');show({...initial,board:filter.board});}
  const csv=new URLSearchParams(params);csv.delete('staff');csv.delete('page');
  const create=<Button disabled={!boards.length} onClick={()=>setCreating(true)}><Plus size={16}/> New post</Button>;
  return <>
    {staffView?<PageHeading title="Feedback" description="Review and organize what customers are asking for.">
      {manager(viewer?.role)&&<Button asChild variant="outline"><a href={base+'/export?'+csv}><Download size={16}/> Export CSV</a></Button>}{(!list||narrowed||list.total>0)&&create}
    </PageHeading>:<section className="hero"><div className="hero-content">
      <h1>Help shape what’s next.</h1><p>Share an idea, vote for what matters, and see what we’re building.</p>
      </div>{boards.length>0&&create}</section>}
    <div className="feedback-list">
      {!staffView&&<h2 className="sr-only">{selected?.name??'All feedback'}</h2>}
      {selected?.description&&<p className="muted">{selected.description}</p>}
        <form className="filter-bar" aria-label="Feedback filters" onSubmit={apply}>
          <SearchBox label="Search feedback" value={text} onChange={search}/>
          <MultiSelect label="Status" all="All statuses" many="statuses" options={statuses.map(value=>({value,label:statusNames[value]}))} value={filter.status?filter.status.split(','):[]} onChange={next=>set({status:next.join(',')})}/>
          {boards.length>1&&<BoardList boards={boards} selected={filter.board} choose={choose}/>}
          <Button variant="outline" type="button" className="filter-more" aria-expanded={filterOpen} onClick={()=>setFilterOpen(!filterOpen)}><ListFilter size={16}/> Filters{inUse>0&&<span className="filter-count">{inUse}</span>}</Button>
          {filterOpen&&<div className="filter-extra">
            <Choice label="Sort" value={filter.sort} onValueChange={next=>set({sort:next})}><ChoiceItem value="trending">Trending</ChoiceItem><ChoiceItem value="top">Top voted</ChoiceItem><ChoiceItem value="newest">Newest</ChoiceItem></Choice>
            <Choice label="Category" value={filter.category} onValueChange={next=>set({category:next})}><ChoiceItem value="">All categories</ChoiceItem>{(selected?[selected]:boards).map(b=><ChoiceGroup key={b.id} label={b.name}>{b.categories.map(c=><ChoiceItem value={c.id} key={c.id}>{c.name}</ChoiceItem>)}</ChoiceGroup>)}</Choice>
            {staffView&&<Choice label="Owner" value={filter.owner} onValueChange={next=>set({owner:next})}><ChoiceItem value="">Anyone</ChoiceItem><ChoiceItem value="none">Unassigned</ChoiceItem>{members?.map(m=><ChoiceItem key={m.id} value={m.id}><InitialsAvatar id={m.id} name={m.name} size="tiny"/>{m.id===viewer?.id?m.name+' (you)':m.name}</ChoiceItem>)}</Choice>}
            {staffView&&<Choice label="Priority" value={filter.priority} onValueChange={next=>set({priority:next})}><ChoiceItem value="">Any priority</ChoiceItem>{priorities.map(p=><ChoiceItem key={p} value={p}>{title(p)}</ChoiceItem>)}</Choice>}
            {staffView&&<Choice label="Tag" value={filter.tag} onValueChange={next=>set({tag:next})}><ChoiceItem value="">Any tag</ChoiceItem>{[...new Set([...(tagsInUse??[]),...(filter.tag?[filter.tag]:[])])].map(t=><ChoiceItem key={t} value={t}>{t}</ChoiceItem>)}</Choice>}
            {staffView&&<Choice label="Show" value={filter.show} onValueChange={next=>set({show:next})}><ChoiceItem value="">All feedback</ChoiceItem>{feedbackViews.map(view=><ChoiceItem key={view} value={view}>{viewNames[view]}</ChoiceItem>)}</Choice>}
            {staffView&&<Choice label="Visibility" value={filter.archived} onValueChange={next=>set({archived:next})}><ChoiceItem value="0">Active</ChoiceItem><ChoiceItem value="1">Archived</ChoiceItem></Choice>}
          </div>}
          {inUse>0&&<ul className="filter-chips" aria-label="Filters in use">{chips.map(([label,change])=><li key={label}><button type="button" aria-label={'Remove filter '+label} onClick={()=>set(change)}><span>{label}</span><X size={14} aria-hidden/></button></li>)}
            <li><Button type="button" variant="ghost" size="sm" onClick={clear}>Clear filters</Button></li></ul>}
        </form>
      <section className="content-panel" aria-busy={!data&&!error}>
        {error?<div className="panel-padded"><NoticeBox error={error}/><Button variant="outline" onClick={()=>setRetry(n=>n+1)}>Try again</Button></div>:opening?<PageLoading/>:!list?<Loading/>:!list.posts.length?(narrowed
          ? <Empty title="No matching feedback" description="Try another search or clear your filters."
              action={<Button variant="outline" onClick={clear}>Clear filters</Button>}/>
          : <Empty icon={<MessageCircle size={18}/>} title="No feedback yet" description={emptyDescription} action={!staffView?undefined:boards.length>0?create:viewer?.role==='admin'?<Button asChild><Link href={href+'/staff/settings/boards'}>Go to boards</Link></Button>:undefined}/>)
          :<div className="post-list">
          {list.posts.map(p=><article key={p.id} className="post-row">
            <Vote post={p} base={base} viewer={viewer} identify={identify} refresh={refresh}/>
            <div className="post-summary"><PostHeading staff={staffView}><Link href={href+(staffView?'/staff/post/':'/post/')+p.id} {...(staffView?{
                onPointerEnter:()=>preload(base+'/posts/'+p.id+'?staff=1'),
                onClick:(event:MouseEvent)=>{if(plainClick(event)){event.preventDefault();openPost(p.id);}}}:{})}>{p.title}</Link></PostHeading>
              <p>{p.body}</p><div className="post-meta"><span>{p.board}</span>{p.category&&<span>{p.category}</span>}<span><MessageCircle size={13}/> {p.comments}</span>{staffView&&p.owner&&<span className="person"><InitialsAvatar id={p.owner_id} name={p.owner} size="tiny"/>{p.owner}</span>}</div></div>
            <div className="post-status"><StatusPill status={p.status}/>{staffView&&p.archived&&<small>Archived</small>}</div>
          </article>)}
        </div>}
        {list&&<PageNav page={page} total={list.total} size={list.pageSize} change={next=>show({...filter,q:text},next)}/>}
      </section>
      {list&&list.posts.length>0&&<ListCount total={list.total} one="result" many="results" q={filter.q}/>}
    </div>
    <Closing>{creating&&boards.length>0&&<CreatePost viewer={viewer} identify={identify} base={base} href={href} boards={boards} board={filter.board} refresh={refresh} close={()=>setCreating(false)} onOpen={openPost} inPlace={staffView}/>}</Closing>
  </>;
}

export function Roadmap({base,href,boards,viewer,revision,refresh,identify}:{base:string;href:string;boards:Board[];viewer:Viewer|null;revision:number;refresh:()=>void;identify?:Identify}){
  // The address keeps the board and page, so reload, Back and a shared link show the same roadmap.
  const query=useSearchParams(), path=usePathname(), router=useRouter();
  const wanted=query.get('board'), board=boards.some(b=>b.id===wanted)?wanted!:'', page=Math.max(1,Number.parseInt(query.get('page')??'')||1);
  const show=(nextBoard:string,nextPage=1)=>{
    const address=new URLSearchParams();
    if(nextBoard)address.set('board',nextBoard);
    if(nextPage>1)address.set('page',String(nextPage));
    router.push(path+(address.size?'?'+address:''),{scroll:nextPage!==page});
  };
  const params=new URLSearchParams({page:String(page)});
  if(board)params.set('board',board);
  const {data,error}=useData<RoadmapPage>(base+'/roadmap?'+params,revision)??{};
  const opening=useOpening(data||error);
  const largestColumn=Math.max(...roadmapStatuses.map(status=>data?.statusTotals[status]??0));
  return <><section className="hero"><div className="hero-content"><h1>From idea to shipped.</h1><p>Follow the ideas moving through the product team.</p></div></section>
  <div className="section-head roadmap-head"><div><h2>What we’re working on</h2><p>Updates appear as each idea moves forward.</p></div><Choice label="Board" value={board} onValueChange={next=>show(next)}><ChoiceItem value="">All boards</ChoiceItem>{boards.map(b=><ChoiceItem key={b.id} value={b.id}>{b.name}</ChoiceItem>)}</Choice></div>
  <NoticeBox error={error}/>
  {opening?<PageLoading/>:!data&&!error?<Loading/>:<div className="roadmap-grid">{roadmapStatuses.map(s=>{
    const posts=data?.posts.filter(p=>p.status===s)??[];
    const total=data?.statusTotals[s]??0;
    return <section key={s} className="roadmap-column"><header><StatusPill status={s}/><span>{total}</span></header>
    {posts.length?posts.map(p=><article className="roadmap-card" key={p.id}><Vote post={p} base={base} viewer={viewer} refresh={refresh} identify={identify}/>
      <div><Link href={href+'/post/'+p.id}>{p.title}</Link><p>{p.board}</p></div></article>):<p className="column-empty">{total?'No feedback on this page.':'No feedback here yet.'}</p>}
    </section>;
  })}</div>}
  {data&&<PageNav page={page} total={largestColumn} size={data.pageSize} change={next=>show(board,next)}/>}
  </>;
}

function PostHeading({staff,children}:{staff:boolean;children:ReactNode}){
  return staff?<h2>{children}</h2>:<h3>{children}</h3>;
}
