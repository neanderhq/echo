import type { Metadata } from 'next';
import { slug } from './db';
import { company } from './portal';

export type PortalProps = { params: Promise<{ workspace: string }> };
export async function portalCompany({ params }: PortalProps) {
  const { workspace } = await params;
  return slug.safeParse(workspace).success ? company(workspace) : null;
}
export async function portalMetadata(props: PortalProps): Promise<Metadata> {
  const found = await portalCompany(props);
  return found ? { title: found.name + ' feedback', description: `Share ideas with ${found.name}, vote on what matters and see what is coming.`,
    // Customers see the company, so its logo stands in the tab once there is one.
    ...(found.logo && { icons: { icon: [{ url: found.logo }], apple: [{ url: found.logo }] } }) } : {};
}
