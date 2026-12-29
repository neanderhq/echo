'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { Activity, ArrowDownWideNarrow, ArrowUpRight, Bell, BookOpen, Building2, LayoutDashboard, LayoutGrid, MessageCircle, Share2, Users } from 'lucide-react';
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
import { ProductIcon, productName } from './shell';
import { AccountPage } from './team-account';
import { SharePage } from './team-share';
import { TeamSignIn } from './team-sign-in';
import { Button } from './ui/button';

type Bootstrap = { workspace: { slug: string; name: string }; viewer: Viewer | null; boards: Board[]; verifiedSignup: boolean; logo: string | null };
type Team = { base: string; href: string; workspace: string; logo: string | null; viewer: Viewer; boards: Board[]; allBoards: Board[]; email: boolean; revision: number; refresh: () => void; nameRecord: (title: string) => void };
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
  if (viewer.role === 'admin') manage.push({ label: 'Company', href: home + '/company', icon: Building2 }, { label: 'Boards', href: home + '/boards', icon: LayoutGrid }, { label: 'People', href: home + '/people', icon: Users }, { label: 'Share', href: home + '/share', icon: Share2 });
  if (manager(viewer.role)) manage.push({ label: 'Activity', href: home + '/activity', icon: Activity });
  return { workspace, manage };
}

/** Stays mounted across the team's pages, so the sidebar never reloads. */
// The first request of each team page, loaded while the pointer or keyboard is on its link.
function loadAhead(href: string) {
  const [, slug, page = ''] = /^\/w\/([^/]+)\/staff(?:\/([a-z]+))?$/.exec(href) ?? [];
  if (!slug) return;
  const base = '/api/echo/' + slug;
  const first: Record<string, string> = {
    '': base + '/dashboard', feedback: firstFeedback(base, true), prioritization: base + '/prioritization?q=&page=1',
    releases: base + '/releases?staff=1', people: base + '/members?q=&page=1&kind=staff', activity: base + '/activity?page=1', share: base + '/customer-signin',
  };
  if (first[page]) preload(first[page]);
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
  const [record, setRecord] = useState({ path: '', title: '' });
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
  const nameRecord = useCallback((title: string) => setRecord({ path, title }), [path]);
  const viewer = state?.data?.viewer;
  const team = useMemo(() => state?.data && viewer ? {
    base, href, workspace: state.data.workspace.name, logo: state.data.logo, viewer, boards: state.data.boards.filter(board => !board.archived), allBoards: state.data.boards, email: state.data.verifiedSignup, revision, refresh, nameRecord,
  } : null, [base, href, state, viewer, revision, refresh, nameRecord]);

  if (!state) return <AppLoader mark={<ProductIcon className="size-5 text-[var(--product-mark)]" />} label="Loading workspace" />;
  if (state.error) return <main className="grid min-h-dvh place-items-center">
    <Empty title="Workspace unavailable" description={state.error} action={<div className="inline justify-center"><Button variant="outline" onClick={refresh}>Try again</Button><Button asChild variant="outline"><Link href="/">Go to sign in</Link></Button></div>} /></main>;
  if (!team || !staff(viewer?.role)) {
    return <TeamSignIn workspace={slug} workspaceName={state.data?.workspace.name} email={Boolean(state.data?.verifiedSignup)} onSignedIn={refresh} />;
  }
  const pages = pagesFor(home, team.viewer);
  const post = path.startsWith(home + '/post/');
  const section = post ? pages.workspace[1] : [...pages.workspace, ...pages.manage].find(page => page.href === path);
  const own = path === home + '/account';
  const crumbs = [{ label: section?.label ?? (own ? 'Your account' : 'Page unavailable'), href: section?.href }];
  if (post) crumbs.push({ label: record.path === path ? record.title : 'Post', href: undefined });
  return (
    <TeamContext.Provider value={team}>
      <AppShell link={TeamLink} brand={{ name: productName, href: home, mark: <ProductIcon aria-hidden="true" /> }}
        workspace={{ name: team.workspace, logo: team.logo }}
        groups={[{ caption: 'Workspace', items: pages.workspace }]} manage={pages.manage.length ? pages.manage : undefined}
        account={{
          page: { href: home + '/account', label: 'Your account' },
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
        <PageEnter page={path}><NoticeBox error={action.error} />{children}</PageEnter>
      </AppShell>
      <Closing>{inbox && <Inbox base={base} href={home} viewer={team.viewer} close={() => setInbox(false)} revision={revision} refresh={refresh} />}</Closing>
    </TeamContext.Provider>
  );
}

function TeamPost({ id, team }: { id: string; team: Team }) {
  const router = useRouter();
  const { nameRecord } = team;
  const detail = useData<Detail>(team.base + '/posts/' + id + '?staff=1', team.revision);
  const title = detail?.data?.post.title;
  useEffect(() => { if (title) nameRecord(title); }, [title, nameRecord]);
  return <PostDetail {...team} detail={detail} id={id} staffView openPost={next => router.push(team.href + '/staff/post/' + next)} />;
}

export function TeamPage({ view }: { view: string[] }) {
  const team = useContext(TeamContext);
  const router = useRouter();
  if (!team) return null;
  const { base, href, viewer } = team;
  const [area, id, extra] = view;
  if (area === 'post' && id && !extra) return <TeamPost key={id} id={id} team={team} />;
  if (!area) return <Dashboard {...team} />;
  if (!id) {
    if (area === 'account') return <AccountPage base={base} viewer={viewer} refresh={team.refresh} />;
    if (area === 'feedback') return <PostList {...team} staffView openPost={next => router.push(href + '/staff/post/' + next)} />;
    if (area === 'prioritization') return <Prioritization base={base} href={href} canWrite={manager(viewer.role)} />;
    if (area === 'releases' && manager(viewer.role)) return <StaffReleases {...team} />;
    if (area === 'boards' && viewer.role === 'admin') return <BoardsSettings {...team} boards={team.allBoards} />;
    if (area === 'company' && viewer.role === 'admin') return <CompanySettings {...team} />;
    if (area === 'people' && viewer.role === 'admin') return <PeopleSettings {...team} invitationsEnabled={team.email} />;
    if (area === 'share' && viewer.role === 'admin') return <SharePage {...team} />;
    if (area === 'activity' && manager(viewer.role)) return <ActivityPage {...team} />;
  }
  return <Empty title="This page is unavailable" description="It does not exist, or your role cannot open it."
    action={<Button asChild variant="outline"><Link href={href + '/staff'}>Back to dashboard</Link></Button>} />;
}
