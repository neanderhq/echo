'use client';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Label } from './ui/label';
import { Choice, ChoiceItem } from './echo-choice';
import { Cell, ListCount, ListTable, MainCell, MenuCell, Row, SearchBox } from './echo-table';
import { DropdownMenuItem, DropdownMenuSeparator } from './ui/dropdown-menu';
import { useRecordTitle } from './page-title';
import { PageHeading } from './app-shell';
import { SlideMark } from './motion';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import { ArrowLeft, ArrowUpRight, BookOpen, EyeOff, FileText, Pencil, Plus, Rocket, Trash2 } from 'lucide-react';
import {releaseKinds,type Post,type Release,type ReleaseKind} from '../lib/echo/model';
import { Closing,useLeave,useOpenForm,When,Empty,Loading,Modal,NoticeBox,send,splitWords,StatusBadge,useAction,useData} from './echo-ui';

function ReleaseCard({entry,href,detail=false}:{entry:Release;href:string;detail?:boolean}){
  return <article className="release-card content-panel"><header className="inline">
    <Badge variant="secondary" className="capitalize">{entry.kind}</Badge>{entry.labels.map(label=><Badge variant="outline" className="whitespace-normal" key={label}>{label}</Badge>)}
    {entry.published_at&&<When at={entry.published_at}/>}
  </header>
  {detail?<h1>{entry.title}</h1>:<h2><Link href={href+'/changelog/'+entry.id}>{entry.title}</Link></h2>}
  <div className="markdown"><ReactMarkdown skipHtml allowedElements={['p','h1','h2','h3','h4','ul','ol','li','strong','em','code','pre','blockquote','a','hr','br']} unwrapDisallowed>{entry.body}</ReactMarkdown></div>
  {entry.links.length>0&&<div className="release-links"><strong>Related feedback</strong>{entry.links.map(p=><Link href={href+'/post/'+p.id} key={p.id}>{p.title}<ArrowUpRight size={14}/></Link>)}</div>}
  </article>;
}
export function PublicReleases({base,href,id,revision}:{base:string;href:string;id?:string;revision:number}){
  const {data,error,retry}=useData<Release|Release[]>(base+'/releases'+(id?'/'+id:''),revision)??{};
  useRecordTitle(usePathname(),!id?'':error?'Update unavailable':data&&!Array.isArray(data)?data.title:'');
  const [q,setQ]=useState('');
  const list=Array.isArray(data)?data.filter(entry=>[entry.title,entry.body,...entry.labels].join(' ').toLowerCase().includes(q.trim().toLowerCase())):[];
  return id?<div className="release-layout"><Link className="back-link" href={href+'/changelog'}><ArrowLeft size={17}/> Back to changelog</Link>
    {error?<NoticeBox error={error} retry={retry}/>:!data?<Loading/>:!Array.isArray(data)&&<ReleaseCard entry={data} href={href} detail/>}</div>:
  <><section className="hero release-hero"><div className="hero-content"><h1>Good things shipped.</h1><p>The latest improvements, fixes and new features.</p></div></section>
  <div className="release-layout"><div className="filter-bar"><SearchBox label="Search updates" value={q} onChange={setQ}/></div>
    {error?<NoticeBox error={error} retry={retry}/>:!data?<Loading/>:list.length?list.map(entry=><ReleaseCard key={entry.id} entry={entry} href={href}/>):<Empty title={q?'No matching updates':'No updates yet'} description={q?'Try another search.':'Published updates will appear here.'}/>}</div></>;
}
function ReleaseEditor({entry,base,href,close,refresh}:{entry?:Release;base:string;href:string;close:()=>void;refresh:()=>void}){
  const [title,setTitle]=useState(entry?.title??'');
  const [body,setBody]=useState(entry?.body??'');
  const [kind,setKind]=useState<ReleaseKind>(entry?.kind??'new');
  const [labels,setLabels]=useState(entry?.labels.join(', ')??'');
  const [links,setLinks]=useState(entry?.links??[]);
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  const [preview,setPreview]=useState(false);
  const action=useAction();
  const changed=title!==(entry?.title??'')||body!==(entry?.body??'')||labels!==(entry?.labels.join(', ')??'')||kind!==(entry?.kind??'new')||links.map(l=>l.id).join()!==(entry?.links??[]).map(l=>l.id).join();
  const {leave,question}=useLeave(changed,close);
  const choices=useData<{posts:Post[]}>(open&&search.trim()?base+'/release-options?'+new URLSearchParams({q:search}):null);
  async function save(e:FormEvent){
    e.preventDefault();
    const value={title,body,kind,labels:splitWords(labels),posts:links.map(l=>l.id)};
    const result=await action.run(()=>send(base+'/releases'+(entry?'/'+entry.id:''),entry?{...value,version:entry.version}:value));
    if(result){refresh();close();}
  }
  return <Modal drawer title={entry?'Edit release':'New release'} description="Review the entry as customers will see it before publishing." close={leave} asks>{question}
    <form className="form-stack" onSubmit={save}>
      <div className="board-tabs justify-self-start" role="group" aria-label="View" data-slide-track=""><SlideMark className="rounded-md bg-[var(--segment-active)] shadow-sm"/><Button type="button" variant="ghost" aria-pressed={!preview} onClick={()=>setPreview(false)}>Edit</Button><Button type="button" variant="ghost" aria-pressed={preview} onClick={()=>setPreview(true)}>Preview</Button></div>
      {preview?<ReleaseCard entry={{id:entry?.id??'',title:title||'Untitled release',body,kind,labels:splitWords(labels),published_at:entry?.published_at??null,version:entry?.version??0,links}} href={href} detail/>:<>
        <Label>Release title<Input required minLength={4} maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></Label>
        <Label>Release notes<Textarea required minLength={10} maxLength={12000} rows={7} value={body} onChange={e=>setBody(e.target.value)} /></Label>
        <p className="field-help">Markdown supports headings, lists, links and code.</p>
        <div className="form-grid"><Choice label="Type" value={kind} onValueChange={next=>setKind(next as ReleaseKind)}>{releaseKinds.map(k=><ChoiceItem value={k} key={k}>{k[0].toUpperCase()+k.slice(1)}</ChoiceItem>)}</Choice>
        <Label>Labels<Input value={labels} onChange={e=>setLabels(e.target.value)} placeholder="Comma-separated labels" maxLength={200}/></Label></div>
        <div className="form-stack small">
          <Button type="button" variant="outline" onClick={()=>setOpen(!open)} aria-expanded={open}><Plus size={15}/> Link public feedback</Button>
          {links.length>0&&<ul className="compact-list">{links.map(p=><li key={p.id}><span>{p.title}</span><Button type="button" variant="link" className="inline-action" aria-label={'Remove link to '+p.title} onClick={()=>setLinks(links.filter(x=>x.id!==p.id))}>Remove</Button></li>)}</ul>}
          {open&&<><div className="inline"><Label className="grow">Find public feedback<Input value={query} onChange={e=>setQuery(e.target.value)} maxLength={120}/></Label>
            <Button type="button" variant="outline" onClick={()=>setSearch(query)}>Find</Button></div>
            <NoticeBox error={choices?.error}/>
            {choices?.data&&(choices.data.posts.length?<div className="suggestions">{choices.data.posts.map(p=><Button type="button" variant="link" className="inline-action" key={p.id} disabled={links.some(x=>x.id===p.id)||links.length>=12} onClick={()=>setLinks([...links,{id:p.id,title:p.title}])}>{p.title}</Button>)}</div>:<p>No matching public posts.</p>)}</>}
        </div>
      </>}
      <NoticeBox error={action.error}/>
      <div className="form-actions"><Button type="button" variant="outline" onClick={leave}>Cancel</Button>
      <Button disabled={action.pending||preview}>{entry?.published_at?'Save update':'Save draft'}</Button></div>
    </form>
  </Modal>;
}
export function StaffReleases({base,href,revision,refresh}:{base:string;href:string;revision:number;refresh:()=>void}){
  const {data,error,retry}=useData<Release[]>(base+'/releases?staff=1',revision)??{};
  const [editor,setEditor]=useState<Release>();
  const [creating,setCreating]=useOpenForm('new-release');
  const [publication,setPublication]=useState<Release>();
  const [deleting,setDeleting]=useState<Release>();
  const action=useAction();
  const create=<Button onClick={()=>setCreating(true)}><Plus size={16}/> New release</Button>;
  return <><PageHeading title="Releases" description="Write and publish updates for your customers.">{Boolean(data?.length)&&create}</PageHeading>
  {error?<NoticeBox error={error} retry={retry}/>:!data?<section className="content-panel"><Loading/></section>:!data.length?<section className="content-panel"><Empty icon={<BookOpen size={18}/>} title="No releases yet" description="Tell customers what you shipped. A draft stays private until you publish it." action={create}/></section>:<><ListTable label="Releases" columns={['Release',{label:'Type',wide:true},'Status',{label:'Published',wide:true},{label:'Actions',hidden:true}]}>{data.map(entry=><Row key={entry.id}>
    <MainCell media={<span data-row-icon=""><FileText/></span>} title={entry.title} open={()=>setEditor(entry)} note={entry.labels.length>0?entry.labels.join(', '):<span className="phone-only capitalize">{entry.kind}</span>}/>
    <Cell wide><span className="capitalize">{entry.kind}</span></Cell>
    <Cell>{entry.published_at?<StatusBadge tone="success">Published</StatusBadge>:<StatusBadge>Draft</StatusBadge>}</Cell>
    <Cell wide>{entry.published_at?<When at={entry.published_at}/>:undefined}</Cell>
    <MenuCell name={entry.title}><DropdownMenuItem onSelect={()=>setEditor(entry)}><Pencil/> Edit</DropdownMenuItem>
      {entry.published_at&&<DropdownMenuItem asChild><Link href={href+'/changelog/'+entry.id} target="_blank"><ArrowUpRight/> View on public page</Link></DropdownMenuItem>}
      <DropdownMenuItem onSelect={()=>{action.setError('');setPublication(entry);}}>{entry.published_at?<><EyeOff/> Unpublish</>:<><Rocket/> Publish</>}</DropdownMenuItem>
      {!entry.published_at&&<><DropdownMenuSeparator/><DropdownMenuItem variant="destructive" onSelect={()=>{action.setError('');setDeleting(entry);}}><Trash2/> Delete</DropdownMenuItem></>}</MenuCell>
  </Row>)}</ListTable><div className="list-end"><ListCount total={data.length} one="release" many="releases"/></div></>}
  {!publication&&!deleting&&<NoticeBox message={action.message}/>}
  <Closing>{(creating||editor)&&<ReleaseEditor entry={creating?undefined:editor} base={base} href={href} close={()=>{setEditor(undefined);if(creating)setCreating(false);}} refresh={refresh}/>}</Closing>
  <Closing>{publication&&<Modal question title={publication.published_at?'Unpublish release':'Publish release'} description={publication.title} close={()=>setPublication(undefined)}><div className="form-stack">
    <p>{publication.published_at?'This entry will disappear from the public changelog. It stays here as a draft, which you can edit or delete.':'The entry will appear on the public changelog with today’s publication date.'}</p>
    <NoticeBox error={action.error}/><div className="form-actions"><Button variant="outline" onClick={()=>setPublication(undefined)}>Cancel</Button>
      <Button disabled={action.pending} onClick={async()=>{const result=await action.run(()=>send(base+'/releases/'+publication.id+'/publication',{version:publication.version,published:!publication.published_at}),publication.published_at?'Release returned to draft.':'Release published.');if(result){refresh();setPublication(undefined);}}}><Rocket size={16}/> {publication.published_at?'Confirm unpublish':'Publish now'}</Button></div>
  </div></Modal>}</Closing>
  <Closing>{deleting&&<Modal question title="Delete this release?" description="It cannot be restored." close={()=>setDeleting(undefined)}><div className="form-stack">
    <blockquote className="confirm-quote"><strong>{deleting.title}</strong></blockquote>
    <p className="field-help">The release and its notes are deleted. {deleting.links.length>0&&'Linked feedback posts stay as they are. '}The activity log keeps the title.</p>
    <NoticeBox error={action.error}/><div className="form-actions"><Button variant="outline" onClick={()=>setDeleting(undefined)}>Cancel</Button>
      <Button variant="destructive" disabled={action.pending} onClick={async()=>{const result=await action.run(()=>send(base+'/releases/'+deleting.id+'/delete',{version:deleting.version}),'Release deleted.');refresh();if(result)setDeleting(undefined);}}>{action.pending?'Deleting…':'Delete release'}</Button></div>
  </div></Modal>}</Closing>
  </>;
}
