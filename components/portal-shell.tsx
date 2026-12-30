'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Bell, BookOpen, ChevronDown, Compass, LogOut, MessageCircle } from 'lucide-react';
import type { Company } from '../lib/echo/portal';
import type { Board, Viewer, VisitorAction } from '../lib/echo/model';
import { useCustomerLink } from './customer-link';
import { Inbox } from './echo-inbox';
import { firstFeedback, PostList, Roadmap } from './echo-lists';
import { PostDetail, type Detail } from './echo-post';
import { PublicReleases } from './echo-releases';
import { Closing, preload, Empty, NoticeBox, send, useAction, useData, type Identify, type Saved, PageLoading } from './echo-ui';
import { startEmbed } from '../lib/echo/request';
import { avatarInitials, InitialsAvatar } from './initials-avatar';
import { PageEnter, SlideMark } from './motion';
import { AddressTitle, PageTitle, RecordTitleContext, useRecordTitle, type RecordTitle } from './page-title';
import { Button } from './ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';
import { VisitorConfirm } from './visitor-confirm';
import { VisitorDialog } from './visitor-dialog';

type Bootstrap = { workspace: Company; viewer: Viewer | null; boards: Board[]; email: boolean; withoutPassword: boolean };
type Portal = { base: string; href: string; embedded: boolean; /** Here by confirming an email. Invited boards need a password. */ withoutPassword: boolean; viewer: Viewer | null; boards: Board[]; revision: number; refresh: () => void; identify: Identify; openAccount: () => void; confirmed: (path: string, message: string) => void };
const PortalContext = createContext<Portal | null>(null);

/** The company's public page. It carries their name and nothing of the team app. */
export function PortalShell({ company, embedded = false, children }: { company: Company; embedded?: boolean; children: ReactNode }) {
  const base = '/api/portal/' + company.slug, href = (embedded ? '/embed/' : '/w/') + company.slug;
  // Before the first request, which already needs it.
  useState(() => { if (embedded && typeof window !== 'undefined') startEmbed(company.slug); });
  const path = usePathname(), router = useRouter();
  const [notice, setNotice] = useState<{ path: string; message: string }>();
  const [revision, setRevision] = useState(0);
  const [asking, setAsking] = useState<{ action?: VisitorAction; done?: (saved: Saved) => void }>();
  const [inbox, setInbox] = useState(false);
  const [record, setRecord] = useState<RecordTitle>({ key: '', title: '' });
  const leaving = useAction();
  const state = useData<Bootstrap>(base, revision);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const arrival = useCustomerLink(base, company.name, refresh, embedded);
  const viewer = state?.data?.viewer ?? null;
  const portal = useMemo(() => state?.data ? {
    base, href, embedded, viewer, boards: state.data.boards, withoutPassword: state.data.withoutPassword, revision, refresh,
    identify: (action: VisitorAction, done: (saved: Saved) => void) => setAsking({ action, done }),
    openAccount: () => setAsking({}),
    confirmed: (to: string, message: string) => { setNotice({ path: to, message }); refresh(); router.replace(to); },
  } : null, [base, href, embedded, viewer, state, revision, refresh, router]);
  const finished = useCallback((result: Saved) => { setAsking(undefined); refresh(); asking?.done?.(result); }, [asking, refresh]);
  const tabs = [
    { name: 'Feedback', to: href, active: path === href || path.startsWith(href + '/post/') || path.startsWith(href + '/board/'), icon: MessageCircle, data: firstFeedback(base, false) },
    { name: 'Roadmap', to: href + '/roadmap', active: path === href + '/roadmap', icon: Compass, data: base + '/roadmap?page=1' },
    { name: 'Changelog', to: href + '/changelog', active: path.startsWith(href + '/changelog'), icon: BookOpen, data: base + '/releases' },
  ];
  const place = path.slice(href.length).split('/')[1] ?? '';
  const title = (record.key === path && record.title) || (state?.error ? 'Page unavailable' : { confirm: 'Confirm your email', post: 'Post' }[place] ?? tabs.find(tab => tab.active)?.name ?? 'Page unavailable');
  return <RecordTitleContext value={setRecord}><div className="echo-app"><PageTitle page={title} of={company.name} />
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className={embedded ? 'site-header embed-bar' : 'site-header'}><div className="header-inner">
      {!embedded && <Link className="company" href={href} aria-label={company.name + ' feedback'}>
        {company.logo ? <img className="company-logo" src={company.logo} alt="" /> : <span className="company-mark" aria-hidden="true">{avatarInitials(company.name)}</span>}<strong>{company.name}</strong>
      </Link>}
      <nav className="site-nav" data-slide-track="" aria-label="Main navigation"><SlideMark className="rounded-lg bg-accent" />{tabs.map(tab => <Link prefetch href={tab.to} key={tab.name} aria-current={tab.active ? 'page' : undefined}
        onPointerEnter={() => preload(tab.data)} onFocus={() => preload(tab.data)}><tab.icon size={16} />{tab.name}</Link>)}</nav>
      <div className="account-actions">{viewer && <>
        <Button variant="ghost" size="icon" type="button" onClick={() => setInbox(true)} aria-label="Notifications"><Bell size={18} /></Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><button type="button" className="visitor-menu" aria-label={'Your menu, ' + viewer.name}>
            <InitialsAvatar id={viewer.id} name={viewer.name} size="small" /><ChevronDown aria-hidden size={16} /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel className="max-w-64 break-words">{viewer.name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={leaving.pending} onSelect={async () => { if (await leaving.run(() => send(base + '/auth/logout'))) refresh(); }}>
              <LogOut size={16} />{embedded ? 'Sign out' : 'Forget me on this browser'}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>}</div>
    </div></header>
    <main id="main-content" tabIndex={-1} className="public-main">
      <NoticeBox error={leaving.error || arrival.error} message={notice?.path === path ? notice.message : undefined} />
      {!state || arrival.working ? <PageLoading /> : state.error ? <Empty title="This page is unavailable" description={state.error} action={<Button variant="outline" onClick={refresh}>Try again</Button>} />
        : <PortalContext.Provider value={portal}><PageEnter page={path}>{children}</PageEnter></PortalContext.Provider>}
    </main>
    {arrival.question}
    <Closing>{asking && state?.data && <VisitorDialog embedded={embedded} leave={() => { setAsking(undefined); refresh(); }} base={base} company={company} email={state.data.email} action={asking.action} close={() => setAsking(undefined)} saved={finished} />}</Closing>
    <Closing>{inbox && viewer && <Inbox base={base} href={href} viewer={viewer} close={() => setInbox(false)} revision={revision} refresh={refresh} />}</Closing>
  </div></RecordTitleContext>;
}

function PortalPost({ id, portal }: { id: string; portal: Portal }) {
  const router = useRouter();
  const detail = useData<Detail>(portal.base + '/posts/' + id, portal.revision);
  useRecordTitle(usePathname(), detail?.error ? 'Post unavailable' : detail?.data?.post.title);
  return <PostDetail {...portal} detail={detail} id={id} staffView={false} openPost={next => router.push(portal.href + '/post/' + next)} />;
}

export function PortalPage({ view }: { view: string[] }) {
  const portal = useContext(PortalContext);
  const router = useRouter();
  if (!portal) return null;
  const { href, boards } = portal;
  const [area, id] = view;
  const board = area === 'board' ? boards.find(item => item.slug === id) : undefined;
  if (!area || board) return <>{board && <AddressTitle title={board.name} />}<PostList {...portal} initialBoard={board?.id} staffView={false}
    openPost={next => router.push(href + '/post/' + next)}
    navigateBoard={next => { const chosen = boards.find(item => item.id === next); router.push(chosen ? href + '/board/' + chosen.slug : href); }} /></>;
  if (area === 'post' && id) return <PortalPost key={id} id={id} portal={portal} />;
  if (area === 'confirm' && !id) return <VisitorConfirm base={portal.base} href={href} confirmed={portal.confirmed} />;
  if (area === 'roadmap' && !id) return <Roadmap {...portal} />;
  if (area === 'changelog') return <PublicReleases key={id ?? 'changelog'} {...portal} id={id} />;
  const back = <Button asChild variant="outline"><Link href={href}>See all feedback</Link></Button>;
  if (area === 'board' && (!portal.viewer || portal.withoutPassword) && !portal.embedded) return <><AddressTitle title="This board is not public" /><Empty title="This board is not public" description="If the team invited you to it, continue with your password. If you have none yet, choose “Forgot password?” there to set one."
    action={<div className="inline justify-center"><Button onClick={portal.openAccount}>Continue with a password</Button>{back}</div>} /></>;
  return <><AddressTitle title="Page unavailable" /><Empty title="Page unavailable" action={back} /></>;
}
