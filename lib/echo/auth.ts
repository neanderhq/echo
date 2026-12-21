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

type PasswordCandidate = Viewer & {password_hash:string|null;active:boolean;pending_signin:boolean};

async function passwordCandidates(db:PoolClient,workspaceId:string,email:string,includePending:boolean,lock=false) {
  const {rows} = await db.query<PasswordCandidate>(`
    SELECT a.id,a.name,a.password_hash,m.role,m.active,m.pending_signin
    FROM accounts a JOIN memberships m ON m.account_id=a.id
    WHERE a.email IN ($1,$3,$4) AND m.workspace_id=$2 AND m.onboarding_replaced_at IS NULL
      AND (m.active OR a.email IN ($3,$4) OR ($5 AND m.pending_signin AND a.email=$1 AND a.email_verified_at IS NOT NULL))
    ORDER BY a.id${lock?' FOR UPDATE OF a,m':''}
  `,[email,workspaceId,demoAccountKey(workspaceId,email),legacyAccountKey(email),includePending]);
  return rows;
}

async function matchPassword(candidates:PasswordCandidate[],password:string) {
  if (!candidates.length) await verifyPassword(password,undefined);
  const matches:typeof candidates=[];
  for (const candidate of candidates) {
    if (await verifyPassword(password,candidate.password_hash)) matches.push(candidate);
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

export async function uniquePasswordAccount(db:PoolClient,workspaceId:string,email:string,password:string) {
  return matchPassword(await passwordCandidates(db,workspaceId,email,false,true),password);
}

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
  let candidates:PasswordCandidate[];
  let account:NonNullable<Awaited<ReturnType<typeof matchPassword>>>;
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
      return passwordCandidates(db,workspaceId,input.email,true);
    });
    if (!candidate) return limitedLogin();
    const verified=await matchPassword(candidate,input.password);
    if(!verified)return failedLogin();
    candidates=candidate;
    account=verified;
  } finally {
    activePasswordSources.delete(slot);
  }

  return transaction(true, async db => {
    if (!await one(db, 'SELECT id FROM workspaces WHERE id=$1 FOR NO KEY UPDATE', [workspaceId])) throw absent();
    const current=await passwordCandidates(db,workspaceId,input.email,true,true);
    if(current.length!==candidates.length||current.some((candidate,index)=>{
      const previous=candidates[index];
      return candidate.id!==previous.id||candidate.password_hash!==previous.password_hash||
        candidate.active!==previous.active||candidate.pending_signin!==previous.pending_signin;
    }))return failedLogin();
    const viewer = current.find(candidate=>candidate.id===account.id);
    if (!viewer) return failedLogin();
    if (viewer.pending_signin) {
      await db.query('UPDATE memberships SET active=true,pending_signin=false,version=version+1 WHERE workspace_id=$1 AND account_id=$2',
        [workspaceId,viewer.id]);
    }
    if (account.sharedPasswordBudget) {
      await db.query('UPDATE login_attempts SET attempts=greatest(attempts-1,0) WHERE workspace_id=$1 AND key=$2',[workspaceId,key]);
    } else {
      await db.query('DELETE FROM login_attempts WHERE workspace_id=$1 AND key=$2',[workspaceId,key]);
    }
    return startSession(db,workspaceId,req,{id:viewer.id,name:viewer.name,role:viewer.role});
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
