'use client';
import Link from 'next/link';
import { ChevronUp } from 'lucide-react';
import type { Post } from '../lib/echo/model';
import { PageHeading, PanelHeading } from './app-shell';
import { Empty, NoticeBox, StatusPill, day, useData } from './echo-ui';
import { InitialsAvatar } from './initials-avatar';
import { PageSkeleton, Shimmer } from './motion';
import { Button } from './ui/button';

type Summary = { posts: Post[]; total: number };
type Overview = { reply: Summary; recent: Summary; top: Summary };

function Panel({ title, description, summary, all, href, votes = false }: {
  title: string; description: string; summary: Summary; all: string; href: string; votes?: boolean;
}) {
  // A section with nothing in it only adds noise.
  if (!summary.total) return null;
  return (
    <section data-panel="" className="dashboard-panel">
      <PanelHeading title={<>{title}<span className="panel-count">{summary.total}</span></>} description={description}>
        <Button asChild variant="outline"><Link href={all} aria-label={'View all: ' + title}>View all</Link></Button>
      </PanelHeading>
      <ul data-panel-list="">{summary.posts.map(post => <li key={post.id}>
        {votes ? <span className="vote-count" aria-label={post.votes + ' votes'}><ChevronUp aria-hidden="true" size={14} />{post.votes}</span>
          : <InitialsAvatar id={post.author_id} name={post.author} size="small" />}
        <div className="grow"><Link className="row-title" href={href + '/staff/post/' + post.id}>{post.title}</Link>
          <p>{votes ? post.board : `${post.author} · ${post.board} · ${day(post.created_at)}`}</p></div>
        <StatusPill status={post.status} />
      </li>)}</ul>
    </section>
  );
}

export function Dashboard({ base, href, revision }: { base: string; href: string; revision: number }) {
  const { data, error } = useData<Overview>(base + '/dashboard', revision) ?? {};
  const list = href + '/staff/feedback';
  return <>
    <PageHeading title="Dashboard" description="What customers are asking for, and who is waiting to hear from you." />
    {error ? <NoticeBox error={error} /> : !data ? <PageSkeleton label="Loading dashboard">
      <Shimmer className="h-72 rounded-xl" />
    </PageSkeleton> : !data.top.total && !data.recent.total ? <section data-panel="">
      <Empty title="No feedback yet" description="Share your public page, and new ideas will show up here."
        action={<Button asChild><a href={href} target="_blank" rel="noreferrer">Open public page</a></Button>} /></section> : <>
      <Panel title="Needs a reply" description="Open ideas where a customer had the last word." summary={data.reply} href={href}
        all={list + '?show=reply&sort=newest'} />
      <div className="dashboard-pair" data-single={!data.recent.total || !data.top.total || undefined}>
        <Panel title="New posts" description="Shared in the last 7 days." summary={data.recent} href={href}
          all={list + '?show=new&sort=newest'} />
        <Panel title="Top-voted ideas" description="Still open, most votes first." summary={data.top} href={href} votes
          all={list + '?show=active&sort=top'} />
      </div>
    </>}
  </>;
}
