import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { slug } from '../../../../lib/echo/db';
import { TeamApp } from '../../../../components/team-app';

export default async function TeamLayout({ children, params }: { children: ReactNode; params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  if (!slug.safeParse(workspace).success) notFound();
  return <TeamApp key={workspace} slug={workspace}>{children}</TeamApp>;
}
