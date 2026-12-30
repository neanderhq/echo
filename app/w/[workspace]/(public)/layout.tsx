import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { portalCompany, portalMetadata, type PortalProps } from '../../../../lib/echo/portal-page';
import { PortalShell } from '../../../../components/portal-shell';

export const generateMetadata = portalMetadata;
export default async function PublicLayout({ children, ...props }: PortalProps & { children: ReactNode }) {
  const found = await portalCompany(props);
  if (!found) notFound();
  return <PortalShell key={found.slug} company={found}>{children}</PortalShell>;
}
