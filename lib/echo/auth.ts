import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { absent, one, Problem, transaction, type Context, validate, word } from './db';
import { hashPassword, verifyPassword } from './password.mjs';
import type { Viewer } from './model';
import { mailEnabled } from './mail';

export const cookieName = 'echo_session';
const sessionSeconds = 7 * 24 * 60 * 60;
export const emailAddress = z.email().max(254).transform(email => email.toLowerCase());
const login = z.object({ email: emailAddress, password: z.string().min(1).max(128) }).strict();
const loginBudget = 120;
const maxConcurrentPasswordChecks = 2;
const activePasswordSources = new Set<string>();
const signup = z.object({ email: emailAddress, name: word('Name', 80), password: z.string().min(12, 'Use at least 12 characters.').max(128) }).strict();
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function sessionToken(req: Request) {
  const token = req.headers.get('cookie')?.split(';').map(cookie => cookie.trim()).find(x => x.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  return token && /^[\w-]{43}$/.test(token) ? digest(token) : null;
}
export async function context(db: PoolClient, workspace: string, req: Request, write: boolean): Promise<Context> {
  const row = await one<Context['workspace']>(db, 'SELECT id,slug,name FROM workspaces WHERE slug=$1' + (write ? ' FOR NO KEY UPDATE' : ''), [workspace]);
  if (!row) throw absent();
  const token = sessionToken(req);
  const viewer = token ? await one<Viewer>(db, `
    SELECT a.id,a.name,m.role FROM sessions s JOIN memberships m USING(workspace_id,account_id)
    JOIN accounts a ON a.id=s.account_id
    WHERE s.workspace_id=$1 AND s.token_hash=$2 AND s.expires_at>now() AND m.active
  `, [row.id, token]) : null;
  return { db, workspace: row, viewer: viewer ?? null };
}
function cookie(req: Request, token: string, seconds: number) {
  const scheme = new URL(process.env.ECHO_APP_ORIGIN || req.url).protocol;
  return `${cookieName}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${scheme === 'https:' ? '; Secure' : ''}`;
}
export function sameOrigin(req: Request) {
  const canonical = new URL(process.env.ECHO_APP_ORIGIN || req.url).origin;
  if (req.headers.get('origin') !== canonical) throw new Problem(403, 'Open this workspace directly and retry.');
}
function reply(req: Request, token: string, viewer: Viewer | null, extra = {}) {
  return Response.json({ viewer, ...extra }, { headers: { 'Set-Cookie': cookie(req, token, viewer ? sessionSeconds : 0), 'Cache-Control': 'no-store' } });
}
const limitedLogin = () => Response.json({ error: 'Sign-in is temporarily limited. Try again in 15 minutes.' }, { status: 429 });
const failedLogin = () => Response.json({ error: 'The email or password did not match an active account.' }, { status: 401 });

function trustedLoginSource(req: Request) {
  // Set only when a trusted ingress strips and overwrites this header.
  const header = process.env.ECHO_TRUSTED_CLIENT_IP_HEADER;
  if (!header || !/^[a-z0-9-]+$/i.test(header)) return null;
  const value = req.headers.get(header) ?? '';
  const family = isIP(value);
  if (family === 4) return value;
  if (family === 6 && !value.includes('%')) return new URL('http://[' + value + ']').hostname;
  return null;
}

export async function loginWithPassword(workspace: string, req: Request, data: unknown) {
  const input = validate(login, data);
  const source = trustedLoginSource(req);
  const admission = await transaction(true, async db => {
    const row = await one<{ id: string }>(db, 'SELECT id FROM workspaces WHERE slug=$1', [workspace]);
    if (!row) throw absent();
    if (!source) return row.id;
    const key = digest('password-login:' + row.id + ':' + source);
    // Read exhausted counters without locking them. Concurrent admissions fail fast if an update is in progress.
    const admitted = await one(db, `
      WITH expired AS (
        SELECT key FROM onboarding_attempts WHERE expires_at<=now() AND key<>$1
        ORDER BY expires_at LIMIT 10 FOR UPDATE SKIP LOCKED
      ), cleaned AS (
        DELETE FROM onboarding_attempts WHERE key IN (SELECT key FROM expired)
      )
      INSERT INTO onboarding_attempts
      SELECT $1,1,now()+interval '15 minutes'
      WHERE NOT EXISTS (
        SELECT 1 FROM onboarding_attempts WHERE key=$1 AND expires_at>now() AND attempts>=$2
      ) AND pg_try_advisory_xact_lock(hashtextextended($1,0))
      ON CONFLICT(key) DO UPDATE SET
        attempts=CASE WHEN onboarding_attempts.expires_at<=now() THEN 1 ELSE onboarding_attempts.attempts+1 END,
        expires_at=CASE WHEN onboarding_attempts.expires_at<=now() THEN excluded.expires_at ELSE onboarding_attempts.expires_at END
      WHERE onboarding_attempts.expires_at<=now() OR onboarding_attempts.attempts<$2
      RETURNING attempts
    `, [key, loginBudget]);
    return admitted ? row.id : null;
  });
  if (!admission) return limitedLogin();

  const workspaceId = admission;
  const key = digest('login:' + input.email);
  const slot = source ? 'source:' + source : 'workspace:' + workspaceId;
  if (activePasswordSources.has(slot) || activePasswordSources.size >= maxConcurrentPasswordChecks) {
    return Response.json({ error: 'Sign-in is busy. Try again shortly.' }, { status: 429, headers: { 'Retry-After': '1' } });
  }
  activePasswordSources.add(slot);
  let account: { id: string; password_hash: string | null };
  try {
    const candidate = await transaction(true, async db => {
      const attempt = await one<{ attempts: number }>(db, `
        WITH expired AS (
          SELECT key FROM login_attempts WHERE workspace_id=$1 AND key<>$2 AND expires_at<=now()
          ORDER BY expires_at LIMIT 10 FOR UPDATE SKIP LOCKED
        ), cleaned AS (
          DELETE FROM login_attempts WHERE workspace_id=$1 AND key IN (SELECT key FROM expired)
        )
        INSERT INTO login_attempts VALUES ($1,$2,1,now()+interval '15 minutes')
        ON CONFLICT(workspace_id,key) DO UPDATE SET
          attempts=CASE WHEN login_attempts.expires_at<=now() THEN 1 ELSE least(login_attempts.attempts+1,1000) END,
          expires_at=CASE WHEN login_attempts.expires_at<=now() THEN excluded.expires_at ELSE login_attempts.expires_at END
        RETURNING attempts
      `, [workspaceId, key]);
      if (attempt && attempt.attempts > 8) return null;
      return {
        account: await one<typeof account>(db, `
          SELECT a.id,a.password_hash FROM accounts a JOIN memberships m ON m.account_id=a.id
          WHERE a.email=$1 AND m.workspace_id=$2 AND m.active
        `, [input.email, workspaceId]),
      };
    });
    if (!candidate) return limitedLogin();
    if (!await verifyPassword(input.password, candidate.account?.password_hash) || !candidate.account) return failedLogin();
    account = candidate.account;
  } finally {
    activePasswordSources.delete(slot);
  }

  return transaction(true, async db => {
    if (!await one(db, 'SELECT id FROM workspaces WHERE id=$1 FOR NO KEY UPDATE', [workspaceId])) throw absent();
    const viewer = await one<Viewer>(db, `
      SELECT a.id,a.name,m.role FROM accounts a JOIN memberships m ON m.account_id=a.id
      WHERE a.id=$1 AND m.workspace_id=$2 AND m.active AND a.password_hash=$3 FOR UPDATE OF a,m
    `, [account.id, workspaceId, account.password_hash]);
    if (!viewer) return failedLogin();
    await db.query('DELETE FROM login_attempts WHERE workspace_id=$1 AND key=$2', [workspaceId, key]);
    return startSession(db, workspaceId, req, viewer);
  });
}

export async function authenticate(ctx: Context, req: Request, operation: string, data: unknown) {
  const { db, workspace } = ctx;
  const previous = sessionToken(req);
  if (operation === 'logout') {
    if (previous) await db.query('DELETE FROM sessions WHERE token_hash=$1', [previous]);
    return reply(req, '', null);
  }
  if (operation === 'signup') {
    if (mailEnabled()) throw new Problem(403, 'Verify your email to create an Echo account.');
    const input = validate(signup, data);
    const eligible = await one(db, "SELECT 1 FROM boards WHERE workspace_id=$1 AND audience='public'", [workspace.id]);
    if (!eligible) throw new Problem(403, 'This workspace is not accepting public registrations.');
    const existing = await one(db, 'SELECT 1 FROM accounts WHERE email=$1', [input.email]);
    if (existing) throw new Problem(409, 'We could not register that address. Try signing in or use another address.');
    const password = await hashPassword(input.password);
    const account = await one<{ id: string }>(db,
      'INSERT INTO accounts(email,name,password_hash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', [input.email,input.name,password]);
    if (!account) throw new Problem(409, 'We could not register that address. Try signing in or use another address.');
    await db.query("INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,'customer')", [workspace.id,account.id]);
    return startSession(db, workspace.id, req, { id: account.id, name: input.name, role: 'customer' });
  }
  throw absent();
}

export async function startSession(db: PoolClient, workspaceId: string, req: Request, viewer: Viewer, extra = {}) {
  const previous = sessionToken(req);
  if (previous) await db.query('DELETE FROM sessions WHERE token_hash=$1', [previous]);
  await db.query('DELETE FROM sessions WHERE expires_at<=now()');
  const token = randomBytes(32).toString('base64url');
  await db.query("INSERT INTO sessions VALUES ($1,$2,$3,now()+interval '7 days')", [digest(token),workspaceId,viewer.id]);
  return reply(req, token, viewer, extra);
}
