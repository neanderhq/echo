import { notFound } from 'next/navigation';
import { PortalPage } from '../../../../../components/portal-shell';

export default async function Page({ params }: { params: Promise<{ view?: string[] }> }) {
  const { view = [] } = await params;
  if (view.length > 2) notFound();
  return <PortalPage view={view} />;
}
