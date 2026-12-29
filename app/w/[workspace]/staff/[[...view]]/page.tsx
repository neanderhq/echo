import { TeamPage } from '../../../../../components/team-app';

export default async function Page({ params }: { params: Promise<{ view?: string[] }> }) {
  return <TeamPage view={(await params).view ?? []} />;
}
