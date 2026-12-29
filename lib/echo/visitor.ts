import { randomBytes, randomInt } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { demoAccountKey, digest, emailAddress, legacyAccountKey, portalSurface, startSession } from './auth';
import { absent, one, Problem, validate, word, type Context } from './db';
import { canonical, getBoard } from './feedback-read';
import { comment, createPost, feedbackPreference, visitorActionInput } from './feedback-write';
import { mailConfig } from './mail';
import { budgetTransaction, issue, limitCustomerMail, reserveAccountAttempt, send, tokenInput } from './onboarding';
import type { Viewer, VisitorAction } from './model';
import { transaction } from './db';

type Workspace = Context['workspace'];
type Link = { id: string; email: string; action: VisitorAction };

const identifyInput = z.object({ email: emailAddress, action: visitorActionInput }).strict();
// A link carries its whole proof. An embedded page keeps half of it and asks for the code from the email.
const linkProof = z.object({ token: tokenInput, name: word('Name', 80).optional() }).strict();
const codeProof = z.object({ request: tokenInput, code: z.string().regex(/^\d{8}$/, 'Enter the 8 digits from the email.'), name: word('Name', 80).optional() }).strict();
async function readProof(value: unknown) {
  const entered = typeof value === 'object' && value !== null && 'code' in value;
  if (!entered) return validate(linkProof, value);
  const { request, code, name } = validate(codeProof, value);
  // Counted before the code is looked at, and kept when it is wrong.
  await budgetTransaction(db => reserveAccountAttempt(db, 'visitor-code:' + request, 10));
  return { token: request + ':' + code, name };
}
const purposes = { vote: 'add your vote', follow: 'follow this idea', post: 'share your idea', comment: 'add your comment' };

export async function workspaceFor(db: PoolClient, slug: string, lock = false) {
  const workspace = await one<Workspace>(db, 'SELECT id,slug,name FROM workspaces WHERE slug=$1' + (lock ? ' FOR UPDATE' : ''), [slug]);
  if (!workspace) throw absent();
  return workspace;
}

/** Sends a confirmation link. The answer is the same whether or not the address is known. */
export async function requestVisitorLink(slug: string, value: unknown, embedded = false) {
  mailConfig();
  const { email, action } = validate(identifyInput, value);
  const request = embedded ? randomBytes(32).toString('base64url') : undefined;
  const code = embedded ? String(randomInt(1e8)).padStart(8, '0') : undefined;
  const { workspace, link } = await budgetTransaction(async db => {
    const workspace = await workspaceFor(db, slug);
    const ctx: Context = { db, workspace, viewer: null, access: 'public' };
    if (action.kind === 'post') await getBoard(ctx, action.board);
    else await canonical(ctx, action.post);
    await limitCustomerMail(db, workspace.id);
    return { workspace, link: await issue(db, 'visitor', email, workspace.id, { action, ...(embedded ? { token: request + ':' + code } : {}) }) };
  });
  // What the visitor wrote stays out of the email, so nobody can use it to send text to strangers.
  await send(link, `Confirm your email address to ${purposes[action.kind]} on the ${workspace.name} feedback page. ${embedded ? 'Type this code there. It works once and' : 'This link'} is valid for 30 minutes.`, workspace, code);
  return { sent: true, request };
}

async function openLink(db: PoolClient, workspace: Workspace, token: string, lock = false) {
  const link = await one<Link>(db, `
    SELECT id,email,visitor_action AS action FROM onboarding_links
    WHERE token_hash=$1 AND kind='visitor' AND workspace_id=$2 AND expires_at>now() AND used_at IS NULL AND revoked_at IS NULL
  ` + (lock ? ' FOR UPDATE' : ''), [digest(token), workspace.id]);
  if (!link) throw new Problem(410, token.includes(':') ? 'This code is wrong or has expired. Check the email or ask for a new one.' : 'This link has expired or was already used. Go back to the page and try again.');
  return link;
}

/**
 * The person behind a confirmed mailbox. An account they already use here is reused, so they keep one vote.
 * It is never marked as verified and never gains access: a visitor only takes part in public boards.
 */
export async function findVisitor(db: PoolClient, workspace: Workspace, email: string) {
  const { rows } = await db.query<{ id: string; name: string; verified: boolean; member: boolean; staff: boolean; active: boolean; pending: boolean }>(`
    SELECT a.id,a.name,a.email=$2 AND a.email_verified_at IS NOT NULL AS verified,
      m.account_id IS NOT NULL AS member,coalesce(m.role<>'customer',false) AS staff,coalesce(m.active,false) AS active,coalesce(m.pending_signin,false) AS pending
    FROM accounts a LEFT JOIN memberships m ON m.account_id=a.id AND m.workspace_id=$1 AND m.onboarding_replaced_at IS NULL
    WHERE (a.email=$2 AND (a.email_verified_at IS NOT NULL OR m.account_id IS NOT NULL))
      OR (m.account_id IS NOT NULL AND (a.email IN ($3,$4) OR a.email='retired:' || a.id::text || ':' || $2))
    ORDER BY verified DESC,(a.email=$3) DESC,a.id
  `, [workspace.id, email, demoAccountKey(workspace.id, email), legacyAccountKey(email)]);
  const members = rows.filter(row => row.member);
  const active = members.find(row => row.active);
  // Confirming an address must not lift a suspension.
  const blocked = members.some(row => !row.active && !row.pending) || (members.length > 0 && !active);
  return { blocked, staff: rows.some(row => row.staff), member: active, account: rows.find(row => row.verified) };
}

export async function inspectVisitorLink(slug: string, value: unknown) {
  const { token } = await readProof(value);
  return transaction(false, async db => {
    const workspace = await workspaceFor(db, slug);
    const { email, action } = await openLink(db, workspace, token);
    const { member, account } = await findVisitor(db, workspace, email);
    const title = action.kind === 'post' ? action.title :
      (await one<{ title: string }>(db, 'SELECT title FROM posts WHERE id=$1 AND workspace_id=$2', [action.post, workspace.id]))?.title;
    return { email, needsName: !member && !account, kind: action.kind, title: title ?? '',
      text: action.kind === 'post' || action.kind === 'comment' ? action.body : null };
  });
}

async function createVisitor(db: PoolClient, email: string, name: string | undefined) {
  const label = validate(word('Name', 80), name);
  // An unconfirmed account of another workspace keeps its password and memberships under its own key.
  if (await one(db, 'SELECT 1 FROM accounts WHERE email=$1', [legacyAccountKey(email)]) && await one(db, 'SELECT 1 FROM accounts WHERE email=$1', [email])) {
    throw new Problem(409, 'We could not use this address. Try another one.');
  }
  await db.query('UPDATE accounts SET email=$2 WHERE email=$1 AND email_verified_at IS NULL', [email, legacyAccountKey(email)]);
  return (await one<{ id: string; name: string }>(db,
    'INSERT INTO accounts(email,name,email_verified_at) VALUES ($1,$2,now()) RETURNING id,name', [email, label]))!;
}

async function finish(ctx: Context, action: VisitorAction): Promise<{ id?: string; emailQueued?: number; staffEmailCapped?: boolean }> {
  const { kind, ...input } = action;
  if (kind === 'post') return createPost(ctx, input);
  const { post, ...details } = input as Exclude<VisitorAction, { kind: 'post' }>;
  if (kind === 'comment') return { ...await comment(ctx, post, undefined, { ...details, internal: false }), id: post };
  await feedbackPreference(ctx, post, kind, { active: true });
  return { id: post };
}

/** Uses the link once, does what the visitor started and remembers them on this browser. */
export async function confirmVisitor(req: Request, slug: string, value: unknown) {
  const { token, name } = await readProof(value);
  const email = await budgetTransaction(async db => {
    const link = await openLink(db, await workspaceFor(db, slug), token);
    await reserveAccountAttempt(db, 'visitor-confirm:' + token, 10);
    return link.email;
  });
  return transaction(true, async db => {
    // The same order as every other use of an email link: mailbox, workspace, link.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 208472))', [email]);
    const workspace = await workspaceFor(db, slug, true);
    const link = await openLink(db, workspace, token, true);
    const found = await findVisitor(db, workspace, email);
    if (found.blocked) throw new Problem(403, `This address cannot take part here. Contact ${workspace.name} for help.`);
    const person = found.member ?? found.account ?? await createVisitor(db, email, name);
    if (!found.member) await db.query("INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,'customer')", [workspace.id, person.id]);
    await db.query('UPDATE onboarding_links SET used_at=now(),visitor_action=NULL WHERE id=$1', [link.id]);

    const viewer: Viewer = { id: person.id, name: person.name, role: 'customer' };
    let saved: Awaited<ReturnType<typeof finish>> = {}, problem: string | undefined;
    await db.query('SAVEPOINT visitor_action');
    try { saved = await finish({ db, workspace, viewer, access: 'public' }, link.action); }
    catch (error) {
      if (!(error instanceof Problem)) throw error;
      // They are confirmed either way. The page shows why the action failed, with their text.
      await db.query('ROLLBACK TO SAVEPOINT visitor_action');
      problem = error.message;
    }
    const page = '/w/' + workspace.slug;
    const response = await startSession(db, workspace.id, req, viewer,
      { kind: link.action.kind, id: saved.id, path: saved.id ? page + '/post/' + saved.id : page, problem }, portalSurface(req), true);
    return { response, saved };
  });
}
