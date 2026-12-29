import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { slug } from '../../../../lib/echo/db';
import { company } from '../../../../lib/echo/portal';
import { PortalShell } from '../../../../components/portal-shell';

type Props = { params: Promise<{ workspace: string }> };
async function load({ params }: Props) {
  const { workspace } = await params;
  return slug.safeParse(workspace).success ? company(workspace) : null;
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  const found = await load(props);
  return found ? { title: found.name + ' feedback', description: `Share ideas with ${found.name}, vote on what matters and see what is coming.` } : {};
}
export default async function PublicLayout({ children, ...props }: Props & { children: ReactNode }) {
  const found = await load(props);
  if (!found) notFound();
  return <PortalShell key={found.slug} company={found}>{children}</PortalShell>;
}
