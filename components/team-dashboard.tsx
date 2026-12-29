'use client';
import Link from 'next/link';
import { ChevronUp, Lightbulb, MessageCircleReply, TrendingUp, type LucideIcon } from 'lucide-react';
import type { Post } from '../lib/echo/model';
import { PageHeading, PanelHeading } from './app-shell';
import { Empty, NoticeBox, StatusPill, day, useData } from './echo-ui';
import { InitialsAvatar } from './initials-avatar';
import { PageSkeleton, Shimmer } from './motion';
import { Button } from './ui/button';

type Summary = { posts: Post[]; total: number };
type Overview = { reply: Summary; recent: Summary; top: Summary };

function Metric({ label, value, href, icon: Icon, tone }: { label: string; value: number; href: string; icon: LucideIcon; tone: string }) {
  return <Link href={href} data-panel="" className="metric"><span>{label}<Icon data-widget-icon={tone} aria-hidden="true" size={16} /></span><strong>{value}</strong></Link>;
}
function Panel({ title, description, summary, empty, all, href, votes = false }: {
  title: string; description: string; summary: Summary; empty: string; all: string; href: string; votes?: boolean;
}) {
  return (
    <section data-panel="" className="dashboard-panel">
      <PanelHeading title={title} description={description}>
        {summary.total > 0 && <Button asChild variant="outline"><Link href={all} aria-label={'View all: ' + title}>View all</Link></Button>}
      </PanelHeading>
      {summary.posts.length ? <ul data-panel-list="">{summary.posts.map(post => <li key={post.id}>
        {votes ? <span className="vote-count" aria-label={post.votes + ' votes'}><ChevronUp aria-hidden="true" size={14} />{post.votes}</span>
          : <InitialsAvatar id={post.author_id} name={post.author} size="small" />}
        <div className="grow"><Link className="row-title" href={href + '/staff/post/' + post.id}>{post.title}</Link>
          <p>{votes ? post.board : `${post.author} · ${post.board} · ${day(post.created_at)}`}</p></div>
        <StatusPill status={post.status} />
      </li>)}</ul> : <p className="panel-empty">{empty}</p>}
    </section>
  );
}

export function Dashboard({ base, href, revision }: { base: string; href: string; revision: number }) {
  const { data, error } = useData<Overview>(base + '/dashboard', revision) ?? {};
  const list = href + '/staff/feedback';
  return <>
    <PageHeading title="Dashboard" description="What customers are asking for, and who is waiting to hear from you." />
    {error ? <NoticeBox error={error} /> : !data ? <PageSkeleton label="Loading dashboard">
      <div className="metrics">{[0, 1, 2].map(n => <Shimmer key={n} className="h-24 rounded-xl" />)}</div>
      <Shimmer className="h-72 rounded-xl" />
    </PageSkeleton> : !data.top.total && !data.recent.total ? <section data-panel="">
      <Empty title="No feedback yet" description="Share your public page, and new ideas will show up here."
        action={<Button asChild><a href={href} target="_blank" rel="noreferrer">Open public page</a></Button>} /></section> : <>
      <div className="metrics">
        <Metric label="Needs a reply" value={data.reply.total} href={list + '?show=reply&sort=newest'} icon={MessageCircleReply} tone="attention" />
        <Metric label="New this week" value={data.recent.total} href={list + '?show=new&sort=newest'} icon={Lightbulb} tone="work" />
        <Metric label="Open ideas" value={data.top.total} href={list + '?show=active&sort=top'} icon={TrendingUp} tone="complete" />
      </div>
      <Panel title="Needs a reply" description="Open ideas where a customer had the last word." summary={data.reply} href={href}
        all={list + '?show=reply&sort=newest'} empty="Every open idea has an answer from the team." />
      <div className="dashboard-pair">
        <Panel title="New posts" description="Shared in the last 7 days." summary={data.recent} href={href}
          all={list + '?show=new&sort=newest'} empty="Nothing new this week." />
        <Panel title="Top-voted ideas" description="Still open, most votes first." summary={data.top} href={href} votes
          all={list + '?show=active&sort=top'} empty="No open ideas." />
      </div>
    </>}
  </>;
}
