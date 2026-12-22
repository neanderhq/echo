'use client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Dialog, DialogTrigger, DialogContent, DialogTitle } from './ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useContext,useId,useState,type FormEvent } from 'react';
import { Activity, ArrowDownWideNarrow, ArrowUpRight, Bell, BookOpen, Compass, ChevronDown, LayoutGrid, LogIn, LogOut, MessageCircle, Menu, PanelLeftClose, PanelLeftOpen, LoaderCircle, Users } from 'lucide-react';
import { manager,staff,type Board,type Notice,type Viewer } from '../lib/echo/model';
import {AuthDialog,EchoMark,day,Empty,initials,Loading,Modal,NoticeBox,RequestProblem,send,useAction,useData} from './echo-ui';
import {Prioritization} from './echo-prioritization';
import {PostList,Roadmap} from './echo-lists';
import {PostDetail,type Detail} from './echo-post';
import {ActivityPage,BoardsSettings,PeopleSettings} from './echo-settings';
import {PublicReleases,StaffReleases} from './echo-releases';
import { FeedbackEmailDelivery, FeedbackEmailPreference } from './echo-email';
import {EmailLinkForm} from './echo-onboarding';

import { SidebarContext } from './echo-sidebar-state';

type Bootstrap={workspace:{slug:string;name:string};viewer:Viewer|null;boards:Board[];verifiedSignup:boolean};
function Authentication({base,close,refresh,workspace,board,verified,allowSignup}:{
  base:string;close:()=>void;refresh:()=>void;workspace:string;board?:string;verified:boolean;allowSignup:boolean;
}){
  const [mode,setMode]=useState<'signin'|'signup'|'reset'|'sign-in'>('signin');
  const signup=mode==='signup';
  const emailMode=mode==='reset'||mode==='sign-in'?mode:signup&&verified?'customer':undefined;
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const action=useAction();
  const save=async(e:FormEvent)=>{
    e.preventDefault();
    const data=await action.run(()=>send(base+'/auth/'+(signup?'signup':'login'),signup?{name,email,password}:{email,password}));
    if(data){refresh();close();}
  };
  function switchMode(next:typeof mode){action.setError('');setPassword('');setMode(next);}
  const passwordId=useId();
  return <AuthDialog title={mode==='reset'?'Reset your password':mode==='sign-in'?'Sign in by email':signup?'Create an account':'Welcome back'}
    description={mode==='reset'?'We’ll send a link to reset your password.':mode==='sign-in'?'Use a sign-in link sent to your verified email.':signup?'Create a customer account to share feedback and vote.':'Sign in to vote, comment and follow updates.'} close={close}>
    {emailMode?<EmailLinkForm mode={emailMode} workspace={workspace} board={emailMode==='customer'?board:undefined}
      initialEmail={email} back={()=>switchMode('signin')}/>:<form className="form-stack" onSubmit={save}>
      {signup&&<Label>Full name<Input autoComplete="name" value={name} onChange={e=>setName(e.target.value)} maxLength={80} required/></Label>}
      <Label>Email<Input autoComplete="email" type="email" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254}/></Label>
      <div className="auth-field">
        <div className="auth-label-row"><Label htmlFor={passwordId}>Password</Label>
          {verified&&!signup&&<button className="auth-link" type="button" onClick={()=>switchMode('reset')}>Forgot your password?</button>}</div>
        <Input id={passwordId} type="password" autoComplete={signup?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)} minLength={signup?12:undefined} maxLength={128} required/>
      </div>
      <NoticeBox error={action.error}/>
      <Button className="auth-submit" disabled={action.pending} aria-busy={action.pending}>{action.pending&&<LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none"/>}{signup?'Create customer account':'Sign in'}</Button>
      {verified&&!signup&&<Button variant="outline" type="button" onClick={()=>switchMode('sign-in')}>Sign in by email</Button>}
      {(allowSignup||signup)&&<div className="auth-alt"><Button variant="secondary" type="button" onClick={()=>switchMode(signup?'signin':'signup')}>
        {signup?'Already have an account? Sign in':'New to Neander Customer Feedback? Create an account'}</Button></div>}
    </form>}
  </AuthDialog>;
}
function Brand({href}:{href:string}){
  return <Link className="brand" href={href} aria-label="Neander Customer Feedback feedback home">
    <EchoMark/><strong data-ui="brand-name">Neander Customer Feedback</strong>
  </Link>;
}
function Inbox({base,href,close,revision,refresh,viewer}:{base:string;href:string;close:()=>void;revision:number;refresh:()=>void;viewer:Viewer}){
  const state=useData<Notice[]>(base+'/notices',revision);
  const [showDelivery,setShowDelivery]=useState(false);
  const action=useAction();
  const markRead=(id:string)=>action.run(async()=>{
    try {
      await send(base+'/notices/'+id);
    } catch(error) {
      if(!(error instanceof RequestProblem) || error.status!==404) throw error;
    }
    refresh();
  });
  return <Modal title="Notifications" description="Updates from the feedback you follow and assignments you receive." close={close}>
  <div className="form-stack">
    <NoticeBox error={state?.error||action.error}/>
    {!state?<Loading/>:state.data?.length?<ul className="notifications">{state.data.map(n=><li key={n.id} className={n.read_at?'':'unread'}>
      <div><Link href={href+'/post/'+n.post_id} onClick={close}>{n.title}</Link><p>{n.event==='status'?'Status changed':n.event==='comment'?'New comment':'Assigned to you'} · {day(n.created_at)}</p></div>
      {!n.read_at&&<Button variant="link" className="inline-action" disabled={action.pending} onClick={()=>markRead(n.id)}>Mark read</Button>}
    </li>)}</ul>:!state.error&&<Empty title="You’re all caught up" description="Updates you can access will appear here."/>}
    {viewer.role==='customer'&&<FeedbackEmailPreference base={base}/>}
    {manager(viewer.role)&&<>
      <Button variant="outline" type="button" aria-expanded={showDelivery} onClick={()=>setShowDelivery(value=>!value)}>View email delivery</Button>
      {showDelivery&&<FeedbackEmailDelivery base={base}/>}
    </>}
  </div>
  </Modal>;
}
export function EchoShell({slug,view}:{slug:string;view:string[]}){
  const base='/api/echo/'+slug, href='/w/'+slug;
  const [revision,setRevision]=useState(0);
  const [auth,setAuth]=useState(false);
  const [inbox,setInbox]=useState(false);
  const router=useRouter();
  const action=useAction();
  const state=useData<Bootstrap>(base,revision);
  const viewer=state?.data?.viewer??null, boards=state?.data?.boards??[];
  const [area,sub,id]=view;
  const staffView=area==='staff';
  const boardRoute=area==='board'&&sub;
  const board=boardRoute?boards.find(item=>item.slug===sub):undefined;
  const feedbackView=!area||area==='post'||Boolean(boardRoute);
  const verified=state?.data?.verifiedSignup??false;
  const allowSignup=boardRoute?board?.audience==='public':boards.some(b=>b.audience==='public');
  function refresh(){setRevision(n=>n+1);}
  function signIn(){setAuth(true);}
  function openPost(id:string,staffMode=staffView){router.push(href+(staffMode?'/staff/post/':'/post/')+id);}
  const common={base,href,viewer,boards,revision,refresh,signIn};

  const tabs=[
    {name:'Feedback',to:href,active:feedbackView,icon:MessageCircle},
    {name:'Roadmap',to:href+'/roadmap',active:area==='roadmap',icon:Compass},
    {name:'Changelog',to:href+'/changelog',active:area==='changelog',icon:BookOpen},
  ];
  const staffTabs=[
    {name:'Feedback',suffix:'',match:!sub||sub==='post',icon:MessageCircle,enabled:true},
    {name:'Prioritization',suffix:'/prioritization',match:sub==='prioritization',icon:ArrowDownWideNarrow,enabled:true},
    {name:'Releases',suffix:'/releases',match:sub==='releases',icon:BookOpen,enabled:manager(viewer?.role)},
    {name:'Boards',suffix:'/boards',match:sub==='boards',icon:LayoutGrid,enabled:viewer?.role==='admin'},
    {name:'People',suffix:'/people',match:sub==='people',icon:Users,enabled:viewer?.role==='admin'},
    {name:'Activity',suffix:'/activity',match:sub==='activity',icon:Activity,enabled:manager(viewer?.role)},
  ];
  const [collapsed,setCollapsed]=useContext(SidebarContext);
  const [drawer,setDrawer]=useState(false);
  const showStaff=staffView&&staff(viewer?.role);
  const section=staffTabs.find(tab=>tab.enabled&&tab.match);
  const postId=showStaff&&sub==='post'?id:area==='post'?sub:undefined;
  const detail=useData<Detail>(postId&&state?.data?base+'/posts/'+postId+(showStaff?'?staff=1':''):null,revision);
  const destinations=<nav aria-label="Staff navigation">
    {staffTabs.filter(tab=>tab.enabled).map(tab=><Link key={tab.name} href={href+'/staff'+tab.suffix}
      onClick={()=>setDrawer(false)} title={tab.name} aria-label={tab.name} aria-current={tab.match?'page':undefined}>
      <tab.icon size={16}/><span>{tab.name}</span></Link>)}
    <Link className="staff-portal" href={href} title="Open portal" aria-label="Open portal"><ArrowUpRight size={16}/><span>Open portal</span></Link>
  </nav>;
  let content;
  if(!state)content=<Loading/>;
  else if(state.error)content=<Empty title="Workspace unavailable" description={state.error} action={<Button variant="outline" onClick={refresh}>Try again</Button>}/>;
  else if(staffView && !staff(viewer?.role))content=<Empty title="Staff access required" description="Use an active workspace staff account to continue."
    action={viewer?<Button asChild variant="outline"><Link href={href}>Back to portal</Link></Button>:<Button onClick={signIn}>Sign in</Button>}/>;
  else if(staffView){
    if(sub==='post'&&id)content=<PostDetail detail={detail} key={id} id={id} staffView {...common} openPost={openPost}/>;
    else if(!sub)content=<PostList staffView {...common} openPost={openPost}/>;
    else if(sub==='prioritization')content=<Prioritization base={base} href={href} canWrite={manager(viewer?.role)}/>;
    else if(sub==='releases'&&manager(viewer?.role))content=<StaffReleases {...common}/>;
    else if(sub==='boards'&&viewer?.role==='admin')content=<BoardsSettings {...common}/>;
    else if(sub==='people'&&viewer?.role==='admin')content=<PeopleSettings {...common} invitationsEnabled={verified}/>;
    else if(sub==='activity'&&manager(viewer?.role))content=<ActivityPage {...common}/>;
    else content=<Empty title="This staff page is unavailable" action={<Button asChild variant="outline"><Link href={href+'/staff'}>Back to staff workspace</Link></Button>}/>;
  } else {
    if(!area||board)content=<PostList key={board?.id??'all'} initialBoard={board?.id} staffView={false} {...common} openPost={openPost}
      navigateBoard={id=>{const next=boards.find(b=>b.id===id);router.push(next?href+'/board/'+next.slug:href);}}/>;
    else if(boardRoute)content=<Empty title="Board unavailable" description="Sign in if you have access to this board."
      action={viewer?<Button asChild variant="outline"><Link href={href}>Back to feedback</Link></Button>:<Button onClick={signIn}>Sign in</Button>}/>;
    else if(area==='post'&&sub)content=<PostDetail detail={detail} key={sub} id={sub} staffView={false} {...common} openPost={openPost}/>;
    else if(area==='roadmap')content=<Roadmap {...common}/>;
    else if(area==='changelog')content=<PublicReleases key={sub??'changelog'} {...common} id={sub}/>;
    else content=<Empty title="Page unavailable" action={<Button asChild variant="outline"><Link href={href}>Back to feedback</Link></Button>}/>;
  }
  return <div className={staffView?'echo-app staff-app':'echo-app'}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="site-header" data-ui="shell-header"><div className="header-inner">
      {showStaff&&<Dialog open={drawer} onOpenChange={setDrawer}>
        <DialogTrigger asChild><Button variant="ghost" size="icon" className="staff-menu" aria-label="Open staff navigation"><Menu/></Button></DialogTrigger>
        <DialogContent className="staff-drawer translate-x-0 translate-y-0"><DialogTitle className="sr-only">Staff workspace</DialogTitle>
          <div className="drawer-brand"><Brand href={href}/></div>
          <div className="staff-side">{destinations}</div>
        </DialogContent>
      </Dialog>}
      {showStaff?<div className="staff-brand" data-rail={collapsed}>
        <button type="button" data-ui="rail-toggle" title={collapsed?'Expand sidebar':'Collapse sidebar'} aria-label={collapsed?'Expand sidebar':'Collapse sidebar'} aria-expanded={!collapsed}
          onClick={()=>setCollapsed(!collapsed)} className="staff-toggle">
          {collapsed?<><EchoMark/><PanelLeftOpen size={16}/></>:<PanelLeftClose size={16}/>}
        </button>
        <Brand href={href}/>
      </div>:<Brand href={href}/>}
      {showStaff&&<nav className="staff-location" aria-label="Breadcrumb">
        <Link className="workspace-crumb" href={href}>{state?.data?.workspace.name}</Link>
        <span aria-hidden>/</span>
        {postId&&section?<><Link href={href+'/staff'+section.suffix}>{section.name}</Link><span aria-hidden>/</span>
          <span aria-current="page">{detail?.data?.post.title??'Post'}</span></>:
          <span aria-current="page">{section?.name??'Unavailable'}</span>}
      </nav>}
      {!staffView&&<nav className="site-nav" aria-label="Portal navigation">{tabs.map(tab=><Link href={tab.to} key={tab.name} aria-current={tab.active?'page':undefined}><tab.icon size={16}/>{tab.name}</Link>)}</nav>}
      <div className="account-actions">{viewer?<>
        <Button variant="ghost" size="icon" type="button" onClick={()=>setInbox(true)} aria-label="Notifications"><Bell size={18}/></Button>
        <DropdownMenu modal={false}><DropdownMenuTrigger asChild>
          <button type="button" className="account-avatar" data-ui="account" aria-label={'Account menu for '+viewer.name}>
            <span className="avatar" data-ui="avatar">{initials(viewer.name)}</span><ChevronDown aria-hidden size={16}/>
          </button>
        </DropdownMenuTrigger><DropdownMenuContent align="end">
          <DropdownMenuLabel className="max-w-64 break-all">{viewer.name}
            <div className="font-normal text-muted-foreground">{state?.data?.workspace.name}</div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator/>
          <DropdownMenuItem disabled={action.pending} onSelect={async()=>{if(await action.run(()=>send(base+'/auth/logout'))){refresh();if(staffView)router.push(href);}}}><LogOut size={17}/>Sign out</DropdownMenuItem>
        </DropdownMenuContent></DropdownMenu>
      </>:<Button variant="outline" onClick={signIn}><LogIn size={16}/> Sign in</Button>}</div>
    </div></header>
    <div className={staffView?'staff-layout':'public-layout'} data-rail={showStaff&&collapsed}>
      {showStaff&&<aside className="staff-side" aria-label="Staff workspace">{destinations}</aside>}
      <main id="main-content" tabIndex={-1} className={staffView?'staff-main':'public-main'}><NoticeBox error={action.error}/>{content}</main>
    </div>
    {!staffView&&<footer className="site-footer"><span>Neander Customer Feedback · {state?.data?.workspace.name??'Feedback workspace'}</span>{staff(viewer?.role)&&<Link href={href+'/staff'}>Staff workspace <ArrowUpRight size={14}/></Link>}</footer>}
    {auth&&state?.data&&<Authentication base={base} workspace={slug} board={board?.slug} verified={verified} allowSignup={allowSignup}
      refresh={refresh} close={()=>setAuth(false)}/>}
    {inbox&&viewer&&<Inbox base={base} href={href} viewer={viewer} close={()=>setInbox(false)} revision={revision} refresh={refresh}/>}
  </div>;
}
