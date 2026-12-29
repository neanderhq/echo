import { redirect } from 'next/navigation';
import { TeamPage } from '../../../../../components/team-app';

// Pages that moved into Settings. Old links and bookmarks still open them.
const moved: Record<string, string> = { settings: 'profile', account: 'profile', company: 'company', boards: 'boards', share: 'share', activity: 'activity' };

export default async function Page({ params, searchParams }: { params: Promise<{ workspace: string; view?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { workspace, view = [] } = await params;
  if (view.length === 1 && Object.hasOwn(moved, view[0])) {
    const query = new URLSearchParams(Object.entries(await searchParams).flatMap(([name, value]) => [value ?? []].flat().map(item => [name, item])));
    const section = view[0] === 'account' && query.get('open') === 'change-password' ? 'password' : moved[view[0]];
    redirect(`/w/${encodeURIComponent(workspace)}/staff/settings/${section}${query.size ? '?' + query : ''}`);
  }
  return <TeamPage view={view} />;
}
