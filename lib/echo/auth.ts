import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { absent, one, Problem, requireFeedbackDeliveryLock, requireUser, type Context, validate, word } from './db';
import { hashPassword, verifyPassword } from './password.mjs';
import type { Viewer } from './model';
import { mailEnabled } from './mail';

export const cookieName = 'echo_session';
// The public page has its own cookie, so it can neither use nor replace a team session.
export const portalCookie = 'echo_visitor';
// Inside another website the browser may block cookies. There the page itself holds the visit and sends it in this header.
export const embedVisit = 'x-echo-embed';
type Surface = typeof cookieName | typeof portalCookie | typeof embedVisit;
/** The header decides alone: an embedded page never uses, changes or ends the visit in the cookie. */
export const portalSurface = (req: Request): Surface => req.headers.has(embedVisit) ? embedVisit : portalCookie;
// Visitors are remembered for longer than the team, whose sessions open the workspace.
const sessionDays: Record<Surface, number> = { [cookieName]: 7, [portalCookie]: 90, [embedVisit]: 1 };
export const emailAddress = z.email().max(254).transform(email => email.toLowerCase());
const login = z.object({ email: emailAddress, password: z.string().min(1).max(128) }).strict();
const signup = z.object({ email: emailAddress, name: word('Name', 80), password: z.string().min(12, 'Use at least 12 characters.').max(128) }).strict();
// This key is outside the mailbox address format accepted by onboarding.
export const demoAccountKey = (workspaceId: string, email: string) => `demo:${workspaceId}:${email}`;
export const legacyAccountKey = (email: string) => `legacy:${email}`;
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

// The caller joins account a and its membership other. A second salted hash cannot
// establish that its password differs, so only count a credential with no overlap.
const workspaceMailbox = `regexp_replace(a.email,'^(legacy:|demo:' || other.workspace_id::text || ':)','')`;
export const hasIndependentAdminPassword = `a.password_hash IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM memberships competing JOIN accounts candidate ON candidate.id=competing.account_id
  WHERE competing.workspace_id=other.workspace_id AND candidate.id<>a.id
    AND competing.onboarding_replaced_at IS NULL AND candidate.password_hash IS NOT NULL
    AND candidate.email IN (${workspaceMailbox},'legacy:' || ${workspaceMailbox},'demo:' || other.workspace_id::text || ':' || ${workspaceMailbox})
    AND (competing.active OR candidate.email<>${workspaceMailbox})
)`;

export function mailboxAddress(workspaceId: string, key: string) {
  const scoped = demoAccountKey(workspaceId, '');
  if (key.startsWith(scoped)) return key.slice(scoped.length);
  return key.startsWith('legacy:') ? key.slice('legacy:'.length) : key;
}

export async function uniquePasswordAccount(db: PoolClient, workspaceId: string, email: string, password: string, includePending=false, verify=verifyPassword) {
  const {rows:candidates} = await db.query<Viewer & {password_hash:string|null;active:boolean;pending_signin:boolean}>(`
    SELECT a.id,a.name,a.password_hash,m.role,m.active,m.pending_signin
    FROM accounts a JOIN memberships m ON m.account_id=a.id
    WHERE a.email IN ($1,$3,$4) AND m.workspace_id=$2 AND m.onboarding_replaced_at IS NULL
      AND (m.active OR a.email IN ($3,$4) OR ($5 AND m.pending_signin AND a.email=$1 AND a.email_verified_at IS NOT NULL))
    ORDER BY a.id FOR UPDATE OF a
  `,[email,workspaceId,demoAccountKey(workspaceId,email),legacyAccountKey(email),includePending]);
  if (!candidates.length) await verify(password,undefined);
  const matches:typeof candidates=[];
  for (const candidate of candidates) {
    if (await verify(password,candidate.password_hash)) matches.push(candidate);
  }
  // An unproven membership cannot block an existing login. To activate it,
  // the password must match no other candidate, including suspended legacy accounts.
  const existing=matches.filter(candidate=>!candidate.pending_signin);
  const account=existing.length===1&&existing[0].active ? existing[0] :
    matches.length===1&&matches[0].pending_signin ? matches[0] : undefined;
  if (account) {
    return {...account, sharedPasswordBudget:candidates.some(candidate=>candidate.id!==account.id&&candidate.password_hash)};
  }
}

export function sessionToken(req: Request, name: Surface = cookieName) {
  if (name === embedVisit) return hashedToken(req.headers.get(embedVisit) ?? undefined, name);
  const token = req.headers.get('cookie')?.split(';').map(cookie => cookie.trim()).find(x => x.startsWith(name + '='))?.slice(name.length + 1);
  return hashedToken(token, name);
}
// Each kind of token hashes differently, so one never works in place of another.
const tokenKind: Record<Surface, string> = { [cookieName]: '', [portalCookie]: 'portal:', [embedVisit]: 'embed:' };
const sessionHash = (token: string, name: Surface) => digest(tokenKind[name] + token);
export const hashedToken = (token?: string, name: Surface = cookieName) => token && /^[\w-]{43}$/.test(token) ? sessionHash(token, name) : null;

export async function revokeWorkspaceSignIn(db: PoolClient, workspaceId: string, accountId: string, email: string) {
  await db.query('DELETE FROM sessions WHERE workspace_id=$1 AND account_id=$2', [workspaceId,accountId]);
  await db.query(`UPDATE onboarding_links SET revoked_at=now()
    WHERE workspace_id=$1 AND email=$2 AND kind='sign-in' AND used_at IS NULL AND revoked_at IS NULL`, [workspaceId,email]);
}

export async function context(db: PoolClient, workspace: string, req: Request, write: boolean): Promise<Context> {
  return sessionContext(db, workspace, req, write, cookieName);
}
/** The public page. Everyone is a customer here, whatever their role in the team is. */
export async function portalContext(db: PoolClient, workspace: string, req: Request, write: boolean): Promise<Context> {
  const ctx = await sessionContext(db, workspace, req, write, portalSurface(req));
  // Someone who only confirmed an email takes part in public boards. Invited boards need a full sign-in.
  return { ...ctx, viewer: ctx.viewer && { ...ctx.viewer, role: 'customer' }, access: ctx.viewer && !ctx.emailOnly ? 'granted' : 'public' };
}
async function sessionContext(db: PoolClient, workspace: string, req: Request, write: boolean, surface: Surface): Promise<Context> {
  const row = await one<Context['workspace']>(db, 'SELECT id,slug,name FROM workspaces WHERE slug=$1' + (write ? ' FOR UPDATE' : ''), [workspace]);
  if (!row) throw absent();
  const token = sessionToken(req, surface);
  const viewer = token ? await one<Viewer & { email_only: boolean }>(db, `
    SELECT a.id,a.name,m.role,s.email_only FROM sessions s JOIN memberships m USING(workspace_id,account_id)
    JOIN accounts a ON a.id=s.account_id
    WHERE s.workspace_id=$1 AND s.token_hash=$2 AND s.expires_at>now() AND m.active
  `, [row.id, token]) : null;
  if (!viewer || (viewer.email_only && surface === cookieName)) return { db, workspace: row, viewer: null };
  const { email_only: emailOnly, ...person } = viewer;
  return { db, workspace: row, viewer: person, emailOnly };
}
export async function protectedWriteContext(
  db: PoolClient, workspace: string, req: Request,
  { authorize = requireUser, changesFeedbackEligibility = false, load = context }: {
    load?: typeof context;
    authorize?: (ctx: Context) => unknown;
    changesFeedbackEligibility?: boolean;
  } = {},
): Promise<Context> {
  const initial = await load(db, workspace, req, false);
  authorize(initial);
  if (changesFeedbackEligibility) await requireFeedbackDeliveryLock(db, initial.workspace.id);
  // Session and membership can change while this transaction waits for the workspace lock.
  const locked = await load(db, workspace, req, true);
  authorize(locked);
  return locked;
}

function cookie(req: Request, token: string, seconds: number, surface: Surface) {
  const scheme = new URL(process.env.ECHO_APP_ORIGIN || req.url).protocol;
  return `${surface}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${scheme === 'https:' ? '; Secure' : ''}`;
}
export function sameOrigin(req: Request) {
  const canonical = new URL(process.env.ECHO_APP_ORIGIN || req.url).origin;
  if (req.headers.get('origin') !== canonical) throw new Problem(403, 'Open this workspace directly and retry.');
}
function reply(req: Request, token: string, viewer: Viewer | null, extra = {}, surface: Surface = cookieName) {
  if (surface === embedVisit) return Response.json({ viewer, ...extra, visit: token || null }, { headers: { 'Cache-Control': 'no-store' } });
  return Response.json({ viewer, ...extra }, { headers: { 'Set-Cookie': cookie(req, token, viewer ? sessionDays[surface] * 24 * 60 * 60 : 0, surface), 'Cache-Control': 'no-store' } });
}
export async function authenticate(ctx: Context, req: Request, operation: string, data: unknown, surface: Surface = cookieName) {
  const { db, workspace } = ctx;
  const previous = sessionToken(req, surface);
  if (operation === 'logout') {
    if (previous) await db.query('DELETE FROM sessions WHERE token_hash=$1', [previous]);
    return reply(req, '', null, {}, surface);
  }
  let viewer: Viewer;
  if (operation === 'login') {
    const input = validate(login, data);
    const key = digest('login:' + input.email);
    await db.query('DELETE FROM login_attempts WHERE expires_at<=now()');
    const attempt = await one<{ attempts: number }>(db, `
      INSERT INTO login_attempts VALUES ($1,$2,1,now()+interval '15 minutes')
      ON CONFLICT(workspace_id,key) DO UPDATE SET attempts=least(login_attempts.attempts+1,1000)
      RETURNING attempts
    `, [workspace.id, key]);
    if (attempt && attempt.attempts > 8) return Response.json({ error: 'Sign-in is temporarily limited. Try again in 15 minutes.' }, { status: 429 });
    const account=await uniquePasswordAccount(db,workspace.id,input.email,input.password,true);
    if (!account) {
      return Response.json({ error: 'The email or password did not match an active account. Check both and try again.' }, { status: 401 });
    }
    if (account.pending_signin) await activateMembership(db, workspace.id, account.id);
    if (account.sharedPasswordBudget) {
      // Refund this success without clearing earlier failures for the shared mailbox.
      await db.query('UPDATE login_attempts SET attempts=greatest(attempts-1,0) WHERE workspace_id=$1 AND key=$2',[workspace.id,key]);
    } else {
      await db.query('DELETE FROM login_attempts WHERE workspace_id=$1 AND key=$2',[workspace.id,key]);
    }
    viewer = { id: account.id, name: account.name, role: surface === portalCookie ? 'customer' : account.role };
  } else if (operation === 'signup') {
    if (mailEnabled()) throw new Problem(403, 'Verify your email to create a Neander Customer Feedback account.');
    const input = validate(signup, data);
    const eligible = await one(db, "SELECT 1 FROM boards WHERE workspace_id=$1 AND audience='public' AND NOT archived", [workspace.id]);
    if (!eligible) throw new Problem(403, 'This workspace is not accepting public registrations.');
    const existing = await one(db, `
      SELECT 1 FROM accounts a JOIN memberships m ON m.account_id=a.id
      WHERE a.email IN ($1,$3) AND m.workspace_id=$2
    `, [input.email, workspace.id,legacyAccountKey(input.email)]);
    if (existing) throw new Problem(409, 'We could not register that address. Try signing in or use another address.');
    const password = await hashPassword(input.password);
    const account = await one<{ id: string }>(db,
      'INSERT INTO accounts(email,name,password_hash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
      [demoAccountKey(workspace.id, input.email),input.name,password]);
    if (!account) throw new Problem(409, 'We could not register that address. Try signing in or use another address.');
    await db.query("INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,'customer')", [workspace.id,account.id]);
    viewer = { id: account.id, name: input.name, role: 'customer' };
  } else {
    throw absent();
  }
  return startSession(db, workspace.id, req, viewer, {}, surface);
}

export function activateMembership(db: PoolClient, workspaceId: string, accountId: string) {
  return db.query('UPDATE memberships SET active=true,pending_signin=false,version=version+1 WHERE workspace_id=$1 AND account_id=$2',
    [workspaceId,accountId]);
}

export async function startSession(db: PoolClient, workspaceId: string, req: Request, viewer: Viewer, extra = {}, surface: Surface = cookieName, emailOnly = false, signinKey: string | null = null) {
  const previous = sessionToken(req, surface);
  if (previous) await db.query('DELETE FROM sessions WHERE token_hash=$1', [previous]);
  await db.query('DELETE FROM sessions WHERE expires_at<=now()');
  const token = randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions(token_hash,workspace_id,account_id,expires_at,email_only,signin_key_id)
    VALUES ($1,$2,$3,now()+$4::int*interval '1 day',$5,$6)`, [sessionHash(token, surface),workspaceId,viewer.id,sessionDays[surface],emailOnly,signinKey]);
  return reply(req, token, viewer, extra, surface);
}
