'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { Activity, ArrowDownWideNarrow, ArrowUpRight, Bell, BookOpen, Building2, CircleUserRound, KeyRound, LayoutDashboard, LayoutGrid, MessageCircle, Settings, Share2, Users } from 'lucide-react';
import { manager, staff, type Board, type Viewer } from '../lib/echo/model';
import { AppShell, type Destination } from './app-shell';
import { CompanySettings } from './team-company';
import { Dashboard } from './team-dashboard';
import { firstFeedback, PostList } from './echo-lists';
import { Inbox } from './echo-inbox';
import { PostDetail, type Detail } from './echo-post';
import { Prioritization } from './echo-prioritization';
import { StaffReleases } from './echo-releases';
import { ActivityPage, BoardsSettings, PeopleSettings } from './echo-settings';
import { Closing, Empty, NoticeBox, preload, send, useAction, useData } from './echo-ui';
import { AppLoader, PageEnter } from './motion';
import { PageTitle, RecordTitleContext, useRecordTitle, type RecordTitle } from './page-title';
import { ProductIcon, productName } from './shell';
import { NotificationsPage, PasswordPage, ProfilePage } from './team-account';
import { SharePage } from './team-share';
import { TeamSignIn } from './team-sign-in';
import { Button } from './ui/button';

type Bootstrap = { workspace: { slug: string; name: string }; viewer: Viewer | null; boards: Board[]; verifiedSignup: boolean; logo: string | null };
type Team = { base: string; href: string; workspace: string; logo: string | null; viewer: Viewer; boards: Board[]; allBoards: Board[]; email: boolean; revision: number; refresh: () => void };
const TeamContext = createContext<Team | null>(null);
const roleNames = { admin: 'Admin', manager: 'Manager', contributor: 'Contributor', customer: 'Customer' };

function pagesFor(home: string, viewer: Viewer) {
  const workspace: Destination[] = [
    { label: 'Dashboard', href: home, icon: LayoutDashboard },
    { label: 'Feedback', href: home + '/feedback', icon: MessageCircle },
    { label: 'Prioritization', href: home + '/prioritization', icon: ArrowDownWideNarrow },
  ];
  const manage: Destination[] = [];
  if (manager(viewer.role)) workspace.push({ label: 'Releases', href: home + '/releases', icon: BookOpen });
  if (viewer.role === 'admin') manage.push({ label: 'People', href: home + '/people', icon: Users });
  const at = home + '/settings/';
  manage.push({ label: 'Settings', href: at + 'profile', icon: Settings });
  const settings: { caption: string; items: Destination[] }[] = [{ caption: 'You', items: [
    { label: 'Profile', href: at + 'profile', icon: CircleUserRound }, { label: 'Password', href: at + 'password', icon: KeyRound }, { label: 'Notifications', href: at + 'notifications', icon: Bell },
  ] }];
  const shared: Destination[] = [];
  if (viewer.role === 'admin') shared.push({ label: 'Company', href: at + 'company', icon: Building2 }, { label: 'Boards', href: at + 'boards', icon: LayoutGrid }, { label: 'Share', href: at + 'share', icon: Share2 });
  if (manager(viewer.role)) shared.push({ label: 'Activity', href: at + 'activity', icon: Activity });
  if (shared.length) settings.push({ caption: 'Workspace', items: shared });
  return { workspace, manage, settings };
}

/** What a page is called before it is known who is asking. */
function pageNames(home: string): Record<string, string> {
  const { workspace, manage, settings } = pagesFor(home, { role: 'admin' } as Viewer);
  return Object.fromEntries([...workspace, ...manage, ...settings.flatMap(group => group.items)].map(page => [page.href, page.label]));
}
/** Stays mounted across the team's pages, so the sidebar never reloads. */
// The first request of each team page, loaded while the pointer or keyboard is on its link.
function loadAhead(href: string) {
  const [, slug, page = ''] = /^\/w\/([^/]+)\/staff(?:\/(?:settings\/)?([a-z]+))?$/.exec(href) ?? [];
  if (!slug) return;
  const base = '/api/echo/' + slug;
  const first: Record<string, string> = {
    '': base + '/dashboard', feedback: firstFeedback(base, true), prioritization: base + '/prioritization?q=&page=1',
    releases: base + '/releases?staff=1', people: base + '/members?q=&page=1&kind=staff', activity: base + '/activity?page=1', share: base + '/customer-signin', notifications: base + '/email-preference',
  };
  if (first[page]) preload(first[page]);
}
/** On a phone the settings menu scrolls sideways, so the open page is brought into view. */
function showCurrent(nav: HTMLElement | null) {
  const link = nav?.querySelector<HTMLElement>('[aria-current]');
  if (nav && link && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2;
}
function TeamLink(props: ComponentProps<typeof Link>) {
  const ahead = () => loadAhead(String(props.href));
  // Loaded in advance, so a click shows the next page without waiting for the server.
  return <Link {...props} prefetch onPointerEnter={ahead} onFocus={ahead} />;
}

export function TeamApp({ slug, children }: { slug: string; children: ReactNode }) {
  const base = '/api/echo/' + slug, href = '/w/' + slug, home = href + '/staff';
  const path = usePathname();
  const router = useRouter();
  const [revision, setRevision] = useState(0);
  const [record, setRecord] = useState<RecordTitle>({ key: '', title: '' });
  const search = useSearchParams();
  const [inbox, setInbox] = useState(false);
  const action = useAction();
  const state = useData<Bootstrap>(base, revision);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  // The bell keeps up with new posts while the page stays open.
  const [look, setLook] = useState(0);
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') setLook(n => n + 1); };
    const timer = window.setInterval(again, 60_000);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, []);
  const unread = useData<{ unread: number }>(state?.data?.viewer && staff(state.data.viewer.role) ? base + '/notices/unread' : null, revision + look)?.data?.unread ?? 0;
  const viewer = state?.data?.viewer;
  const team = useMemo(() => state?.data && viewer ? {
    base, href, workspace: state.data.workspace.name, logo: state.data.logo, viewer, boards: state.data.boards.filter(board => !board.archived), allBoards: state.data.boards, email: state.data.verifiedSignup, revision, refresh,
  } : null, [base, href, state, viewer, revision, refresh]);

  const openPost = path === home + '/feedback' ? postIn(search) : path.startsWith(home + '/post/') ? path.slice(home.length + 6) : '';
  const named = openPost && record.key === openPost ? record.title : '';
  if (!state) return <><PageTitle page={named || pageNames(home)[path]} /><AppLoader mark={<ProductIcon className="size-5 text-[var(--product-mark)]" />} label="Loading workspace" /></>;
  if (state.error) return <main className="grid min-h-dvh place-items-center"><PageTitle page="Workspace unavailable" />
    <Empty title="Workspace unavailable" description={state.error} action={<div className="inline justify-center"><Button variant="outline" onClick={refresh}>Try again</Button><Button asChild variant="outline"><Link href="/">Go to sign in</Link></Button></div>} /></main>;
  if (!team || !staff(viewer?.role)) {
    return <TeamSignIn workspace={slug} workspaceName={state.data?.workspace.name} email={Boolean(state.data?.verifiedSignup)} onSignedIn={refresh} />;
  }
  const pages = pagesFor(home, team.viewer);
  const post = path.startsWith(home + '/post/');
  const inSettings = path.startsWith(home + '/settings/'), settingsPage = pages.settings.flatMap(group => group.items).find(page => page.href === path);
  const section = post ? pages.workspace[1] : inSettings ? pages.manage.at(-1) : [...pages.workspace, ...pages.manage].find(page => page.href === path);
  const group = inSettings ? { label: 'Settings', href: section?.href } : { label: pages.workspace.includes(section!) ? 'Workspace' : 'Manage', href: undefined };
  const page = inSettings ? settingsPage : section;
  const crumbs = page ? [group, { label: page.label, href: page.href }] : [{ label: 'Page unavailable', href: undefined }];
  if (post) crumbs.push({ label: named || 'Post', href: undefined });
  const title = named || (post ? 'Post' : page?.label ?? 'Page unavailable');
  return (
    <TeamContext.Provider value={team}><RecordTitleContext value={setRecord}><PageTitle page={title} />
      <AppShell link={TeamLink} brand={{ name: productName, href: home, mark: <ProductIcon aria-hidden="true" /> }}
        workspace={{ name: team.workspace, logo: team.logo }}
        groups={[{ caption: 'Workspace', items: pages.workspace }]} manage={pages.manage}
        account={{
          id: team.viewer.id, name: team.viewer.name, role: roleNames[team.viewer.role], email: team.viewer.email ?? '', signingOut: action.pending,
          signOut: async () => { if (await action.run(() => send(base + '/auth/logout'))) router.push('/'); },
        }}
        current={section?.href ?? ''} crumbs={crumbs}
        headerEnd={<div className="team-header-end">
          <button type="button" data-side-icon="" className="bell" aria-label="Notifications" aria-describedby="unread-notices" onClick={() => setInbox(true)}><Bell aria-hidden="true" />{unread > 0 && <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}</button>
          <span id="unread-notices" className="sr-only">{unread ? unread + ' unread' : 'No unread notifications'}</span>
          <Button asChild variant="outline" className="public-page-link"><a href={href} target="_blank" rel="noreferrer">
            <span>Public page</span><ArrowUpRight aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a></Button>
        </div>}>
        <PageEnter page={inSettings ? home + '/settings' : path}><NoticeBox error={action.error} />
          {inSettings ? <div className="settings-layout">
            <nav ref={showCurrent} aria-label="Settings" data-stick="" className="settings-nav">{pages.settings.map(({ caption, items }) => <div key={caption} role="group" aria-label={caption}><p>{caption}</p>
              {items.map(({ label, href: to, icon: Glyph }) => <TeamLink key={to} href={to} aria-current={to === path ? 'page' : undefined}><Glyph aria-hidden="true" />{label}</TeamLink>)}</div>)}</nav>
            <div className="settings-page"><PageEnter page={path}>{children}</PageEnter></div>
          </div> : children}</PageEnter>
      </AppShell>
      <Closing>{inbox && <Inbox base={base} href={home} viewer={team.viewer} close={() => setInbox(false)} revision={revision} refresh={refresh} />}</Closing>
    </RecordTitleContext></TeamContext.Provider>
  );
}

function TeamPost({ id, team, openPost, close }: { id: string; team: Team; openPost?: (id: string) => void; close?: () => void }) {
  const router = useRouter();
  const detail = useData<Detail>(team.base + '/posts/' + id + '?staff=1', team.revision);
  useRecordTitle(id, detail?.error ? 'Post unavailable' : detail?.data?.post.title);
  return <PostDetail {...team} detail={detail} id={id} staffView drawer={close && { close }} openPost={openPost ?? (next => router.push(team.href + '/staff/post/' + next))} />;
}

/** The post that is open over the feedback list. */
function postIn(search: { get: (name: string) => string | null }) {
  const id = search.get('post') ?? '';
  return /^[0-9a-f-]{36}$/i.test(id) ? id : '';
}
/** The feedback list. A post opens over it, and the address keeps both: the filters and the open post. */
function FeedbackPage({ team }: { team: Team }) {
  const open = postIn(useSearchParams());
  function go(id: string) {
    const next = new URLSearchParams(location.search), wrote = next.get('open') === 'new-post';
    next.delete('open');
    if (id) next.set('post', id); else next.delete('post');
    const to = location.pathname + (next.size ? '?' + next : '');
    // Only the address changes, so the drawer opens at once. A finished form leaves the history.
    if (id && !wrote) window.history.pushState(null, '', to); else window.history.replaceState(null, '', to);
  }
  return <><PostList {...team} staffView openPost={go} />
    <Closing>{open && <TeamPost id={open} team={team} openPost={go} close={() => go('')} />}</Closing></>;
}

export function TeamPage({ view }: { view: string[] }) {
  const team = useContext(TeamContext);
  if (!team) return null;
  const { base, href, viewer } = team;
  const [area, id, extra] = view[0] === 'settings' ? [view.slice(0, 2).join('/'), view[2], view[3]] : view;
  if (area === 'post' && id && !extra) return <TeamPost key={id} id={id} team={team} />;
  if (!area) return <Dashboard {...team} />;
  if (!id) {
    if (area === 'settings/profile') return <ProfilePage base={base} viewer={viewer} refresh={team.refresh} />;
    if (area === 'settings/password') return <PasswordPage base={base} viewer={viewer} />;
    if (area === 'settings/notifications') return <NotificationsPage base={base} viewer={viewer} />;
    if (area === 'feedback') return <FeedbackPage team={team} />;
    if (area === 'prioritization') return <Prioritization base={base} href={href} canWrite={manager(viewer.role)} />;
    if (area === 'releases' && manager(viewer.role)) return <StaffReleases {...team} />;
    if (area === 'settings/boards' && viewer.role === 'admin') return <BoardsSettings {...team} boards={team.allBoards} />;
    if (area === 'settings/company' && viewer.role === 'admin') return <CompanySettings {...team} />;
    if (area === 'people' && viewer.role === 'admin') return <PeopleSettings {...team} invitationsEnabled={team.email} />;
    if (area === 'settings/share' && viewer.role === 'admin') return <SharePage {...team} />;
    if (area === 'settings/activity' && manager(viewer.role)) return <ActivityPage {...team} />;
  }
  return <Empty title="This page is unavailable" description="It does not exist, or your role cannot open it."
    action={<Button asChild variant="outline"><Link href={href + '/staff'}>Back to dashboard</Link></Button>} />;
}
