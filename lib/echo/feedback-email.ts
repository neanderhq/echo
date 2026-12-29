import { z } from 'zod';
import type { PoolClient } from 'pg';
import { absent, insist, lockFeedbackDelivery, one, Problem, requireFeedbackDeliveryLock, requireUser, transaction, uuid, validate, type Context } from './db';
import { mailConfig, sendEmail } from './mail';
import { emailHtml, type EmailBrand } from './email-content';
import { emailBrand } from './logo';
import { manager, statusNames, type Status, type StatusEmailOutcome } from './model';
import { effectiveVotes } from './feedback-read';

type Event = 'announcement' | 'reply' | 'status' | 'post' | 'assignment';
const forTeam = (event: Event) => event === 'post' || event === 'assignment';
type Job = {
  id: string; workspace_id: string; recipient_id: string; post_id: string; actor_id: string;
  event: Event; comment_id: string | null; status: Status | null; unsubscribe_key: string;
  preference_revision: number; attempts: number; state: string;
};
type Recipient = { email: string; title: string; audience: string; revision: number };

// The team added this vote and chose not to tell the customer. A vote of their own on a merged post still counts.
const quietVote = `(EXISTS(SELECT 1 FROM customer_votes added JOIN posts related ON related.id=added.post_id
    WHERE added.account_id=m.account_id AND NOT added.notify AND (related.id=p.id OR related.merged_into=p.id))
  AND NOT EXISTS(SELECT 1 FROM votes own JOIN posts related ON related.id=own.post_id
    WHERE own.account_id=m.account_id AND (related.id=p.id OR related.merged_into=p.id)
      AND NOT EXISTS(SELECT 1 FROM customer_votes added WHERE added.post_id=own.post_id AND added.account_id=own.account_id)))`;
function recipientQuery(accountFilter: string) {
  return `
    SELECT m.account_id,a.email,m.feedback_email_revision AS revision,p.title,b.audience
    FROM posts p JOIN boards b ON b.id=p.board_id
    JOIN memberships m ON m.workspace_id=p.workspace_id
    JOIN accounts a ON a.id=m.account_id
    JOIN memberships actor ON actor.workspace_id=p.workspace_id AND actor.account_id=$4
    LEFT JOIN comments c ON c.id=$5
    LEFT JOIN comments parent ON parent.id=c.parent_id
    LEFT JOIN posts comment_post ON comment_post.id=c.post_id
    WHERE p.workspace_id=$1 AND p.id=$2 AND NOT p.archived AND NOT b.archived AND p.merged_into IS NULL
      AND m.account_id<>$4 AND m.active AND actor.active
      AND CASE WHEN $3 IN ('post','assignment') THEN m.role<>'customer' ELSE m.role='customer' END
      AND a.email_verified_at IS NOT NULL AND m.feedback_email_enabled
      AND (b.audience='public' OR m.role<>'customer' OR (b.audience='custom' AND EXISTS(
        SELECT 1 FROM board_grants g WHERE g.board_id=b.id AND g.account_id=m.account_id)))
      AND ($3 IN ('status','post','assignment') OR (NOT c.internal AND c.removed_at IS NULL AND c.author_id=$4 AND NOT comment_post.archived
        AND (comment_post.id=p.id OR comment_post.merged_into=p.id)))
      AND CASE $3
        WHEN 'post' THEN actor.role='customer' AND m.role IN ('admin','manager')
        WHEN 'assignment' THEN actor.role<>'customer' AND p.owner_id=m.account_id
        WHEN 'reply' THEN NOT parent.internal AND parent.author_id=m.account_id
        WHEN 'status' THEN actor.role IN ('admin','manager') AND EXISTS(
          SELECT 1 FROM (${effectiveVotes}) voters WHERE voters.account_id=m.account_id) AND NOT ${quietVote}
        WHEN 'announcement' THEN actor.role<>'customer' AND (p.author_id=m.account_id OR EXISTS(
          SELECT 1 FROM (${effectiveVotes}) voters WHERE voters.account_id=m.account_id) AND NOT ${quietVote})
        ELSE false END
      ${accountFilter}`;
}

const customerReplyBudget = `
  WHERE (
    SELECT count(*) < 30
      AND count(*) FILTER (WHERE jobs.actor_id=$4) < 5
      AND count(*) FILTER (WHERE jobs.recipient_id=eligible.account_id) < 3
      AND count(*) FILTER (WHERE jobs.recipient_id=eligible.account_id
        AND (discussion.id=$2 OR discussion.merged_into=$2)) = 0
    FROM feedback_emails jobs
    JOIN comments reply ON reply.id=jobs.comment_id
    JOIN posts discussion ON discussion.id=reply.post_id
    WHERE jobs.workspace_id=$1 AND jobs.event='reply' AND jobs.customer_reply IS DISTINCT FROM false
      AND jobs.created_at>statement_timestamp()-interval '1 hour'
  )`;

// Everyone eligible is queued. Only the speed is limited, so one busy workspace never holds up another.
const emailsPerMinute = 20;

export async function countStatusEmailRecipients(ctx: Context, post: string) {
  const actor = requireUser(ctx);
  const row = await one<{eligibleRecipients:number}>(ctx.db, `
    SELECT count(*)::int AS "eligibleRecipients" FROM (${recipientQuery('')}) eligible
  `, [ctx.workspace.id,post,'status',actor.id,null]);
  if (!row) throw new Error('Status email preview returned no result.');
  return row;
}

export async function enqueueFeedbackEmail(ctx: Context, post: string, event: Event, key: string,
  details: { comment?: string; status?: Status }) {
  const actor = requireUser(ctx);
  const customerReply = actor.role==='customer' && event==='reply';
  const parameters = [ctx.workspace.id,post,event,actor.id,details.comment??null,key,details.status??null,customerReply];
  const recipients = recipientQuery('');
  const insert = `
    INSERT INTO feedback_emails(workspace_id,recipient_id,post_id,actor_id,event,event_key,comment_id,status,preference_revision,customer_reply,created_at)
    SELECT $1,account_id,$2,$4,$3,$6,$5,$7,revision,$8::boolean,statement_timestamp()
    FROM (${recipients}) eligible ${customerReply?customerReplyBudget:'WHERE true'}
    ON CONFLICT (post_id,event,event_key,recipient_id) DO NOTHING`;
  // An earlier status still waiting to be sent is out of date once a newer one is queued for the same person.
  if (event==='status') await ctx.db.query(`
    UPDATE feedback_emails SET state='suppressed'
    WHERE workspace_id=$1 AND post_id=$2 AND event='status' AND event_key<>$3 AND state='queued'
  `, [ctx.workspace.id,post,key]);
  // The write transaction holds the workspace lock across the customer reply budget check and insert.
  const emailQueued = (await ctx.db.query(insert, parameters)).rowCount ?? 0;
  if (event !== 'status') return {emailQueued};
  const emailOutcome: StatusEmailOutcome = emailQueued ? 'queued' : 'ineligible';
  return {emailQueued,emailOutcome};
}

/** Emails the team, unless many posts arrived in the last hour. The app still shows each one. */
export async function alertTeam(ctx: Context, post: string, event: 'post' | 'assignment', key: string) {
  if (event === 'post' && (await one<{ posts: number }>(ctx.db, `SELECT count(DISTINCT post_id)::int AS posts FROM feedback_emails
    WHERE workspace_id=$1 AND event='post' AND created_at>statement_timestamp()-interval '1 hour'`, [ctx.workspace.id]))!.posts >= 20) return 0;
  return (await enqueueFeedbackEmail(ctx, post, event, key, {})).emailQueued;
}

function available() {
  try { mailConfig(); return true; }
  catch { return false; }
}
export async function emailPreference(ctx:Context, value?:unknown) {
  const user = requireUser(ctx);
  const enabled = value === undefined ? undefined : validate(z.object({enabled:z.boolean()}).strict(),value).enabled;
  const row = await one<{enabled:boolean;verified:boolean}>(ctx.db, enabled===undefined ? `
    SELECT m.feedback_email_enabled enabled,a.email_verified_at IS NOT NULL verified
    FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=$1 AND a.id=$2
  ` : `
    UPDATE memberships m SET feedback_email_enabled=$3,
      feedback_email_revision=feedback_email_revision+CASE WHEN feedback_email_enabled<>$3 THEN 1 ELSE 0 END
    FROM accounts a WHERE m.workspace_id=$1 AND m.account_id=$2 AND a.id=m.account_id
    RETURNING m.feedback_email_enabled enabled,a.email_verified_at IS NOT NULL verified
  `,enabled===undefined?[ctx.workspace.id,user.id]:[ctx.workspace.id,user.id,enabled]);
  if(!row) throw absent();
  return {...row,available:available()};
}

export async function unsubscribeFeedbackEmail(db:PoolClient, value:unknown) {
  const {token} = validate(z.object({token:uuid}).strict(), value);
  const job = await one<Pick<Job,'workspace_id'|'recipient_id'|'preference_revision'>>(db,`
    SELECT workspace_id,recipient_id,preference_revision FROM feedback_emails
    WHERE unsubscribe_key=$1 AND state IN ('sending','accepted','uncertain')
  `,[token]);
  if(!job) throw new Problem(404,'This unsubscribe link is unavailable. Sign in to manage email settings.');
  await requireFeedbackDeliveryLock(db,job.workspace_id);
  await db.query('SELECT id FROM workspaces WHERE id=$1 FOR UPDATE',[job.workspace_id]);
  const result = await db.query(`
    UPDATE memberships
    SET feedback_email_enabled=false,feedback_email_revision=feedback_email_revision+1
    WHERE workspace_id=$1 AND account_id=$2 AND feedback_email_revision=$3 AND feedback_email_enabled
  `,[job.workspace_id,job.recipient_id,job.preference_revision]);
  return {changed:result.rowCount===1};
}

export async function emailCounts(ctx: Context, retry = false) {
  insist(manager(requireUser(ctx).role));
  if (retry) await ctx.db.query(`
    UPDATE feedback_emails SET state='queued',attempts=0,due_at=now() WHERE workspace_id=$1 AND state='failed'
  `, [ctx.workspace.id]);
  return (await ctx.db.query<{state:string;count:number}>(`
    SELECT state,count(*)::int FROM feedback_emails WHERE workspace_id=$1 GROUP BY state
  `, [ctx.workspace.id])).rows;
}

async function claim() {
  return transaction(true, async db => {
    // A process may have stopped after SES accepted it. An expired claim needs review.
    await db.query("UPDATE feedback_emails SET state='uncertain' WHERE state='sending' AND claimed_at<now()-interval '2 minutes'");
    // The window is shorter than the one-minute schedule, so each run finds the workspace free to send again.
    return one<Job>(db,`
      WITH recent AS (
        SELECT workspace_id,count(*) AS sent FROM feedback_emails
        WHERE claimed_at>now()-interval '45 seconds' GROUP BY workspace_id
      )
      UPDATE feedback_emails SET state='sending',attempts=attempts+1,claimed_at=now()
      WHERE id=(SELECT jobs.id FROM feedback_emails jobs LEFT JOIN recent USING (workspace_id)
        WHERE jobs.state='queued' AND jobs.due_at<=now() AND coalesce(recent.sent,0)<$1
        ORDER BY coalesce(recent.sent,0),jobs.due_at,jobs.id LIMIT 1 FOR UPDATE OF jobs SKIP LOCKED)
      RETURNING *
    `,[emailsPerMinute]);
  });
}

function definitiveRejection(error: unknown) {
  if (error instanceof Problem || (error instanceof Error && error.name==='CredentialsProviderError')) return 403;
  const code = (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
  return code && code>=400 && code<500 && code!==408 ? code : null;
}

function emailContent(brand:EmailBrand, action:string, title:string, url:string, unsubscribe:string) {
  const heading=title||'An update on your feedback';
  const text=brand.name+' · Feedback\n\n'+action+(title?'\n\n'+title:'')+'\n\nView feedback\n'+url+
    '\n\nUnsubscribe from feedback emails\n'+unsubscribe;
  const html=emailHtml({brand,heading,message:action,
    action:{label:'View feedback',url},footer:{label:'Unsubscribe from feedback emails',url:unsubscribe}});
  return {text,html};
}

async function deliver(job:Job, origin:string) {
  await transaction(true, async db => {
    await lockFeedbackDelivery(db,job.workspace_id);
    const workspace = await one<{slug:string;name:string}>(db,'SELECT slug,name FROM workspaces WHERE id=$1',[job.workspace_id]);
    const current = await one<{state:string}>(db,'SELECT state FROM feedback_emails WHERE id=$1 FOR UPDATE',[job.id]);
    if (!workspace || current?.state!=='sending') return;
    const person = await one<Recipient>(db,recipientQuery('AND m.account_id=$6 AND m.feedback_email_revision=$7'),
      [job.workspace_id,job.post_id,job.event,job.actor_id,job.comment_id,job.recipient_id,job.preference_revision]);
    if (!person) {
      await db.query("UPDATE feedback_emails SET state='suppressed' WHERE id=$1",[job.id]);
      return;
    }

    const url = new URL('/w/'+workspace.slug+(forTeam(job.event)?'/staff':'')+'/post/'+job.post_id,origin);
    const unsubscribe = new URL('/email/unsubscribe',origin);
    unsubscribe.hash = 'token='+job.unsubscribe_key;
    const subject = job.event==='post'?'New feedback from a customer':job.event==='assignment'?'Feedback was assigned to you':job.event==='status'?'Feedback status changed':job.event==='reply'?'New reply to your comment':'Your feedback has a new update';
    const action = job.event==='post' ? 'A customer shared a new idea.' : job.event==='assignment' ? 'You are now the owner of this feedback.' : person.audience!=='public' ? 'There is an update to a request you can access.' :
      job.status ? 'The request moved to '+statusNames[job.status]+'.' :
      job.event==='reply' ? 'Someone replied to your comment.' : 'The team posted an update.';
    const title = person.audience==='public' ? person.title : '';
    const content = emailContent(await emailBrand(db,workspace.slug),action,title,url.href,unsubscribe.href);
    let receipt: string;
    try { receipt = await sendEmail(person.email,subject,content,job.id); }
    catch (error) {
      const rejection = definitiveRejection(error);
      if (rejection===429 && job.attempts<5) {
        await db.query(`
          UPDATE feedback_emails SET state='queued',due_at=now()+make_interval(mins=>$2)
          WHERE id=$1
        `,[job.id,2**(job.attempts-1)]);
      } else {
        await db.query('UPDATE feedback_emails SET state=$2 WHERE id=$1',[job.id,rejection?'failed':'uncertain']);
      }
      return;
    }
    await db.query("UPDATE feedback_emails SET state='accepted',provider_id=$2 WHERE id=$1",[job.id,receipt]);
  });
}

export async function drainFeedbackEmail() {
  const { origin }=mailConfig();
  const started=Date.now();
  let processed=0;
  while (processed<emailsPerMinute && Date.now()-started<8000) {
    const job=await claim();
    if(!job) break;
    await deliver(job,origin);
    processed++;
  }
  return {processed};
}

/** Whether feedback email is due now or was held back by the sending speed. */
export async function feedbackEmailWaiting() {
  const row=await transaction(false,db=>one<{waiting:boolean}>(db,
    "SELECT EXISTS(SELECT 1 FROM feedback_emails WHERE state='queued' AND due_at<=now()) AS waiting"));
  return row?.waiting===true;
}
