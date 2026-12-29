import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { portalCompany, portalMetadata, type PortalProps } from '../../../lib/echo/portal-page';
import { PortalShell } from '../../../components/portal-shell';

export const generateMetadata = portalMetadata;
/** The public page inside the client's own website. */
export default async function EmbedLayout({ children, ...props }: PortalProps & { children: ReactNode }) {
  const found = await portalCompany(props);
  if (!found) notFound();
  return <PortalShell key={found.slug} company={found} embedded>{children}</PortalShell>;
}
