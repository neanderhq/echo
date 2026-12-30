import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { demoAccountKey, digest, emailAddress, hasIndependentAdminPassword, legacyAccountKey, portalCookie, protectedWriteContext, revokeWorkspaceSignIn, startSession } from './auth';
import { absent, audit, insist, one, Problem, requireFeedbackDeliveryLock, requireUser, slug, transaction, uuid, validate, word, type Context } from './db';
import { emailBrand } from './logo';
import { deliverCode, deliverLink, mailConfig } from './mail';
import { hashPassword, verifyPassword } from './password.mjs';
import type { Role, Viewer, VisitorAction } from './model';

const staffRoles = z.enum(['admin', 'manager', 'contributor']);
type StaffRole = z.infer<typeof staffRoles>;
type Kind = 'company' | 'customer' | 'staff' | 'reset' | 'sign-in' | 'visitor';
type Link = {
  id: string; kind: Kind; email: string; workspace_id: string | null; board_slug: string | null;
  staff_role: StaffRole | null; workspace_slug: string | null; workspace_name: string | null;
};
type Account = { id: string; name: string; password_hash: string | null; verified: boolean };
const emailInput = z.object({email: emailAddress}).strict();
const workspaceEmailInput = emailInput.extend({workspace: slug, board: slug.optional()}).strict();
// The team's sign-in screen does not know the workspace yet.
const accountEmailInput = workspaceEmailInput.extend({workspace: slug.optional()});
export const tokenInput = z.string().regex(/^[\w-]{43}$/);
const signInTokenInput = z.string().regex(/^[\w-]{43}\.[0-9]{10}\.[\w-]{43}$/);
const linkProof = z.object({token: z.union([tokenInput,signInTokenInput])}).strict();
const confirmInput = z.object({
  token: tokenInput, password: z.string().min(1).max(128), name: word('Name', 80).optional(),
  workspacePassword: z.string().min(1).max(128).optional(),
  workspaceName: word('Company name', 80, 2).optional(), slug: slug.optional(),
}).strict();
// A customer or visitor knows the company, not the product it uses.
type Sender = {name:string;slug:string};
const messages: Record<Kind, (product:string)=>{subject:string;label:string}> = {
  company: product=>({subject:`Verify your email to create a ${product} workspace`,label:'Verify email'}),
  customer: product=>({subject:`Confirm your email for ${product}`,label:'Confirm email'}),
  visitor: product=>({subject:`Confirm your email for ${product}`,label:'Confirm email'}),
  staff: product=>({subject:`You’re invited to a ${product} workspace`,label:'Accept invitation'}),
  reset: product=>({subject:`Reset your ${product} password`,label:'Reset password'}),
  'sign-in': product=>({subject:`Your ${product} sign-in link`,label:`Sign in to ${product}`}),
};
const productFor = (from?:Sender) => from ? from.name.replace(/\s+/g,' ')+' feedback' : 'Neander Customer Feedback';
const recipientQuota = {
  company: 'mail:',
  customer: 'mail:',
  visitor: 'mail:',
  staff: 'invite-recipient:',
  reset: 'reset-recipient:',
} satisfies Record<Exclude<Kind,'sign-in'>,string>;
const signupQuota = {
  company: 100,
  customer: 200,
  workspace: 25,
  provider: 300,
};
const usedLink = () => new Problem(410, 'This link has expired or has already been used. Request a new link from Neander Customer Feedback.');
export const newPassword = z.string().min(12, 'Use at least 12 characters.').max(128);

export async function budgetTransaction<T>(work: (db: PoolClient) => Promise<T>) {
  return transaction(true, async db => {
    const result = await work(db);
    // All quota checks have finished. Skip rows another transaction has locked.
    await db.query(`
      WITH expired AS (
        SELECT key FROM onboarding_attempts WHERE expires_at <= now()
        LIMIT 100 FOR UPDATE SKIP LOCKED
      )
      DELETE FROM onboarding_attempts WHERE key IN (SELECT key FROM expired)
    `);
    return result;
  });
}

async function limit(db: PoolClient, key: string, max: number, window: 'signup' | 'first-attempt' = 'first-attempt') {
  const row = await one(db, `
    INSERT INTO onboarding_attempts (key, attempts, expires_at)
    VALUES ($1,1,CASE WHEN $3='signup'
      THEN date_bin(interval '15 minutes',now(),timestamptz 'epoch')+interval '15 minutes'
      ELSE now()+interval '15 minutes' END)
    ON CONFLICT(key) DO UPDATE SET
      attempts=CASE WHEN onboarding_attempts.expires_at <= now()
        THEN 1 ELSE onboarding_attempts.attempts+1 END,
      expires_at=CASE WHEN onboarding_attempts.expires_at <= now()
        THEN EXCLUDED.expires_at ELSE onboarding_attempts.expires_at END
    WHERE onboarding_attempts.expires_at <= now() OR onboarding_attempts.attempts < $2
    RETURNING attempts
  `, [digest(key), max, window]);
  if (!row) throw new Problem(429, 'Too many requests. Try again in 15 minutes.');
}

export { limit as reserveAccountAttempt };

type LinkOptions = {board?:string|null;role?:StaffRole;token?:string;action?:VisitorAction};
export async function issue(db: PoolClient, kind: Kind, email: string, workspaceId: string|null = null,
  {board=null,role,token=randomBytes(32).toString('base64url'),action}: LinkOptions = {}) {
  const recipient = kind === 'sign-in' ? 'sign-in-recipient:'+workspaceId+':'+email : recipientQuota[kind]+email;
  await limit(db,recipient,5);
  if (kind === 'staff') await limit(db, 'invite-mail', 100);
  if (kind === 'reset') await limit(db, 'reset-mail', 300);
  if (kind === 'sign-in') await limit(db, 'sign-in-mail', 300);
  await db.query("DELETE FROM onboarding_links WHERE expires_at < now()-interval '1 day'");
  const link = await one<{id:string}>(db, `
    INSERT INTO onboarding_links(token_hash,kind,email,workspace_id,board_slug,staff_role,expires_at,visitor_action)
    VALUES ($1,$2,$3,$4,$5,$6,now()+$7::int*interval '1 minute',$8) RETURNING id
  `, [digest(token), kind, email, workspaceId, board, role??null, kind === 'staff' ? 2880 : 30, action?JSON.stringify(action):null]);
  return {id: link!.id, token, kind, email};
}

export async function send(link: Awaited<ReturnType<typeof issue>>, introduction: string, from?: Sender, code?: string) {
  try {
    const {subject,label} = messages[link.kind](productFor(from));
    const brand = from && await transaction(false, db => emailBrand(db, from.slug));
    if (code) return await deliverCode(link.email, `${code} is your code for ${productFor(from)}`, introduction, code, brand);
    await deliverLink(link.email, subject, introduction, label, link.token,
      {brand,path:from&&link.kind==='visitor'?'/w/'+from.slug+'/confirm':'/join'});
  } catch (error) {
    await transaction(true, db => db.query('UPDATE onboarding_links SET revoked_at=now() WHERE id=$1 AND used_at IS NULL', [link.id]));
    throw error;
  }
}
async function eligibleBoard(db: PoolClient, workspaceId: string, board?: string|null) {
  const found = await one(db, "SELECT 1 FROM boards WHERE workspace_id=$1 AND audience='public' AND NOT archived AND ($2::text IS NULL OR slug=$2)", [workspaceId,board??null]);
  if (!found) throw new Problem(403, 'This board is not accepting public registrations. Ask the workspace team for access.');
}

async function requestReset(input: z.infer<typeof accountEmailInput>) {
  try {
    const link = await budgetTransaction(async db => {
      const workspace = await one<Sender&{id:string;role:Role}>(db, `
        SELECT w.id,w.slug,w.name,m.role FROM workspaces w JOIN memberships m ON m.workspace_id=w.id
        JOIN accounts a ON a.id=m.account_id
        WHERE ($1::text IS NULL OR w.slug=$1) AND a.email=$2 AND a.email_verified_at IS NOT NULL
          AND (m.active OR m.pending_signin)
        ORDER BY (m.role<>'customer') DESC,w.id LIMIT 1
      `, [input.workspace??null, input.email]);
      if (!workspace) {
        // Use a single counter to bound rejection accounting across all inputs.
        await limit(db, 'reset-rejected', 300);
        return null;
      }
      return {...await issue(db, 'reset', input.email, workspace.id),from:workspace.role==='customer'?workspace:undefined};
    });
    if (link) {
      await send(link, `Use this link to set a new password for your ${productFor(link.from)} account. It is valid for 30 minutes.`, link.from).catch(() => undefined);
    }
  } catch (error) {
    if (!(error instanceof Problem && error.status === 429)) throw error;
  }
  return {accepted: true};
}

function activeVerifiedMember(db: PoolClient, workspaceId: string, email: string) {
  return one<Viewer>(db, `
    SELECT a.id,a.name,m.role FROM accounts a JOIN memberships m ON m.account_id=a.id
    WHERE m.workspace_id=$1 AND a.email=$2 AND a.email_verified_at IS NOT NULL
      AND a.password_hash IS NOT NULL AND m.active AND NOT m.pending_signin AND m.onboarding_replaced_at IS NULL
  `, [workspaceId,email]);
}

let signingKey: Promise<string> | undefined;
function signInSigningKey() {
  // This deployment key is persisted by the migration and is read-only at runtime.
  return signingKey ??= transaction(false, async db => {
    const row = await one<{secret:string}>(db,'SELECT secret FROM onboarding_sign_in_key');
    if (!row) throw new Problem(503,'Email sign-in is unavailable. Try again later.');
    return row.secret;
  }).catch(error => {
    signingKey = undefined;
    throw error;
  });
}

function signInSignature(key: string, proof: string) {
  return createHmac('sha256',key).update(proof).digest('base64url');
}

async function newSignInToken() {
  const expires = Math.floor(Date.now()/1000) + 30*60;
  const proof = randomBytes(32).toString('base64url')+'.'+expires;
  return proof+'.'+signInSignature(await signInSigningKey(),proof);
}

async function verifySignInToken(token: string) {
  if (signInTokenInput.safeParse(token).success) {
    const [nonce,expires,signature] = token.split('.');
    if (Number(expires) > Math.floor(Date.now()/1000)) {
      const expected = signInSignature(await signInSigningKey(),nonce+'.'+expires);
      if (timingSafeEqual(Buffer.from(signature),Buffer.from(expected))) return;
    }
  }
  // Unknown or expired proofs never reach the link lookup. The single rejection
  // counter is independent of the budget for an issued link.
  await transaction(true,db => limit(db,'sign-in-rejected',300));
  throw usedLink();
}

async function requestSignIn({workspace,email}: z.infer<typeof accountEmailInput>) {
  if (workspace) return sendSignInLink(workspace,email);
  // Each link opens one workspace, and its email names it.
  const {rows} = await transaction(false,db => db.query<{slug:string}>(`
    SELECT w.slug FROM workspaces w JOIN memberships m ON m.workspace_id=w.id JOIN accounts a ON a.id=m.account_id
    WHERE a.email=$1 AND a.email_verified_at IS NOT NULL AND m.active AND m.role<>'customer' ORDER BY w.name,w.id LIMIT 5
  `,[email]));
  for (const row of rows) await sendSignInLink(row.slug,email);
  return {accepted:true};
}

async function sendSignInLink(workspace: string, email: string) {
  try {
    const token = await newSignInToken();
    const link = await budgetTransaction(async db => {
      const target = await one<{id:string;name:string}>(db, 'SELECT id,name FROM workspaces WHERE slug=$1', [workspace]);
      if (!target || !await activeVerifiedMember(db,target.id,email)) return null;
      // Serialize link issuance with password resets for this mailbox.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 208472))',[email]);
      // Use the same workspace lock order as redemption. Role updates take FOR UPDATE.
      await db.query('SELECT id FROM workspaces WHERE id=$1 FOR KEY SHARE',[target.id]);
      const member = await activeVerifiedMember(db,target.id,email);
      if (!member) return null;
      return { ...await issue(db,'sign-in',email,target.id,{token}), workspaceName: target.name, from: member.role==='customer'?{name:target.name,slug:workspace}:undefined };
    });
    if (link) {
      await send(link, `Use this link to sign in to ${link.workspaceName}${link.from?' feedback':' in Neander Customer Feedback'}. It is valid for 30 minutes.`, link.from).catch(() => undefined);
    }
  } catch (error) {
    if (!(error instanceof Problem && error.status === 429)) throw error;
  }
  return {accepted:true};
}

export async function limitCustomerMail(db: PoolClient, workspaceId: string) {
  await limit(db, 'customer-signup-workspace:' + workspaceId, signupQuota.workspace, 'signup');
  await limit(db, 'customer-signup-mail', signupQuota.customer, 'signup');
  await limit(db, 'public-mail', signupQuota.provider, 'signup');
}

export async function requestLink(operation: 'company'|'customer'|'reset'|'sign-in', value: unknown) {
  mailConfig();
  if (operation === 'company') {
    const {email} = validate(emailInput, value);
    const link = await budgetTransaction(async db => {
      // Align admission and provider windows so the two signup budgets partition the ceiling.
      await limit(db, 'company-signup-mail', signupQuota.company, 'signup');
      await limit(db, 'public-mail', signupQuota.provider, 'signup');
      return issue(db, 'company', email);
    });
    await send(link, 'Verify this email address to create your company’s Neander Customer Feedback workspace. This link is valid for 30 minutes.');
    return {sent: true};
  }
  if (operation === 'reset') return requestReset(validate(accountEmailInput, value));
  if (operation === 'sign-in') return requestSignIn(validate(accountEmailInput, value));
  const input = validate(workspaceEmailInput, value);
  const outcome = await budgetTransaction(async db => {
    const workspace = await one<{id:string;name:string;slug:string}>(db, 'SELECT id,name,slug FROM workspaces WHERE slug=$1', [input.workspace]);
    if (!workspace) throw absent();
    await eligibleBoard(db,workspace.id,input.board);
    await limitCustomerMail(db,workspace.id);
    return { workspace, link: await issue(db, 'customer', input.email, workspace.id,{board:input.board}) };
  });
  await send(outcome.link, 'Verify your email to contribute feedback to ' + outcome.workspace.name + '. This link is valid for 30 minutes.', outcome.workspace);
  return {sent: true};
}

function invitationsContext(ctx: Context) {
  insist(requireUser(ctx).role === 'admin');
}

export function pendingInvitations(ctx: Context) {
  invitationsContext(ctx);
  return ctx.db.query<{id:string;email:string;role:StaffRole;expires_at:string}>(`
    SELECT id,email,staff_role AS role,expires_at FROM onboarding_links
    WHERE kind='staff' AND workspace_id=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()
    ORDER BY expires_at DESC LIMIT 100
  `,[ctx.workspace.id]).then(result => result.rows);
}

export async function invite(workspace: string, req: Request, value: unknown) {
  const input = validate(emailInput.extend({role:staffRoles}).strict(), value);
  mailConfig();
  const outcome = await budgetTransaction(async db => {
    const ctx = await protectedWriteContext(db,workspace,req,{authorize:invitationsContext});
    const existing = await one(db, `
      SELECT 1 FROM memberships m JOIN accounts a ON a.id=m.account_id
      WHERE m.workspace_id=$1 AND (
        (a.email IN ($2,$3) AND (a.email=$3 OR NOT m.active OR m.role<>'customer'))
        OR (a.email='retired:' || a.id::text || ':' || $2 AND NOT m.active AND m.onboarding_replaced_at IS NULL)
        OR (a.email=$4 AND m.onboarding_replaced_at IS NULL AND (NOT m.active OR m.role<>'customer' OR EXISTS (
          SELECT 1 FROM accounts verified WHERE verified.email=$2
            AND verified.email_verified_at IS NOT NULL AND verified.password_hash IS NOT NULL
        )))
      )
    `,[ctx.workspace.id,input.email,legacyAccountKey(input.email),demoAccountKey(ctx.workspace.id,input.email)]);
    if (existing)
      throw new Problem(409, 'Manage this person’s access in People.');
    if (await one(db, `
      SELECT 1 FROM onboarding_links WHERE kind='staff' AND workspace_id=$1 AND email=$2
      AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()
    `,[ctx.workspace.id,input.email])) throw new Problem(409, 'An invitation is already pending. Cancel it to send a new one.');
    await limit(db, 'invite-workspace:' + ctx.workspace.id, 20);
    await limit(db, 'invite-account:' + requireUser(ctx).id, 40);
    const link = await issue(db,'staff',input.email,ctx.workspace.id,{role:input.role});
    await audit(ctx,'Invited a teammate',link.id);
    return {name:ctx.workspace.name,link};
  });
  await send(outcome.link,'You’ve been invited to join ' + outcome.name + ' in Neander Customer Feedback as ' + input.role + '. The invitation is valid for 48 hours.');
  return {sent: true};
}

export async function cancelInvitation(ctx: Context, value: string) {
  invitationsContext(ctx);
  const id = validate(uuid,value);
  const removed = await one(ctx.db, `
    UPDATE onboarding_links SET revoked_at=now() WHERE id=$1 AND workspace_id=$2
    AND kind='staff' AND used_at IS NULL AND revoked_at IS NULL RETURNING id
  `,[id,ctx.workspace.id]);
  if (!removed) throw absent();
  await audit(ctx,'Cancelled an invitation',id);
  return {cancelled:true};
}

function findActiveLink(db: PoolClient, raw: string, lock = false) {
  return one<Link>(db, `
    SELECT l.id,l.kind,l.email,l.workspace_id,l.board_slug,l.staff_role,w.slug AS workspace_slug,w.name AS workspace_name
    FROM onboarding_links l LEFT JOIN workspaces w ON w.id=l.workspace_id
    WHERE l.token_hash=$1 AND l.kind<>'visitor' AND l.expires_at>now() AND l.used_at IS NULL AND l.revoked_at IS NULL
  ` + (lock ? ' FOR UPDATE OF l' : ''), [digest(raw)]);
}
async function activeLink(db: PoolClient, raw: string, lock = false) {
  const row = await findActiveLink(db,raw,lock);
  if (!row) throw usedLink();
  return row;
}
export async function inspectLink(value: unknown) {
  const {token} = validate(linkProof,value);
  if (token.includes('.')) await verifySignInToken(token);
  return transaction(false,async db => {
    const link = await activeLink(db,token);
    const account = await one<{has_password:boolean}>(db,`
      SELECT password_hash IS NOT NULL AND email_verified_at IS NOT NULL AS has_password
      FROM accounts WHERE email=$1
    `,[link.email]);
    const requiresWorkspacePassword = link.kind==='customer' && Boolean(account?.has_password) &&
      Boolean(await grantedWorkspaceCustomer(db,link.workspace_id!,link.email));
    return {kind:link.kind,email:link.email,workspace:link.workspace_name,workspaceSlug:link.workspace_slug,
      role:link.staff_role,hasPassword:Boolean(account?.has_password),requiresWorkspacePassword};
  });
}

export async function completeSignIn(req: Request, value: unknown) {
  const {token} = validate(linkProof,value);
  await verifySignInToken(token);
  const initial = await budgetTransaction(async db => {
    await limit(db,'sign-in-confirm:'+token,10);
    return findActiveLink(db,token);
  });
  if (initial?.kind !== 'sign-in' || !initial.workspace_id) throw usedLink();
  const workspaceId = initial.workspace_id;
  return transaction(true,async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 208472))',[initial.email]);
    await db.query('SELECT id FROM workspaces WHERE id=$1 FOR UPDATE',[workspaceId]);
    const link = await activeLink(db,token,true);
    const viewer = await activeVerifiedMember(db,workspaceId,initial.email);
    if (!viewer) throw usedLink();
    await db.query('UPDATE onboarding_links SET used_at=now() WHERE id=$1',[link.id]);
    const portal = '/w/'+link.workspace_slug;
    return viewer.role === 'customer' ? startSession(db,workspaceId,req,viewer,{path:portal},portalCookie) :
      startSession(db,workspaceId,req,viewer,{path:portal+'/staff'});
  });
}

async function requireAnotherAdministrator(db: PoolClient, accountId: string, workspaceId?: string) {
  const soleAdmin = await one(db, `
    SELECT 1 FROM memberships prior
    WHERE prior.account_id=$1 AND prior.role='admin' AND prior.active
      AND ($2::uuid IS NULL OR prior.workspace_id=$2)
      AND NOT EXISTS (
        SELECT 1 FROM memberships other JOIN accounts a ON a.id=other.account_id
        WHERE other.workspace_id=prior.workspace_id AND other.account_id<>$1
          AND other.role='admin' AND other.active AND other.onboarding_replaced_at IS NULL
          AND ${hasIndependentAdminPassword}
      )
    LIMIT 1
  `, [accountId,workspaceId??null]);
  if (soleAdmin) throw new Problem(409,'Assign another workspace administrator before verifying this address.');
}

async function revokeBlockedInvitations(db: PoolClient, accountId: string, email: string, workspaceId?: string) {
  await db.query(`
    UPDATE onboarding_links link SET revoked_at=now()
    FROM memberships prior
    WHERE prior.account_id=$1 AND prior.active
      AND link.workspace_id=prior.workspace_id AND ($3::uuid IS NULL OR prior.workspace_id=$3)
      AND link.email=$2 AND link.kind='staff' AND link.used_at IS NULL AND link.revoked_at IS NULL
  `,[accountId,email,workspaceId??null]);
}

const hasBoardGrant = `EXISTS (
  SELECT 1 FROM board_grants g WHERE g.workspace_id=m.workspace_id AND g.account_id=m.account_id
)`;

function grantedWorkspaceCustomer(db: PoolClient, workspaceId: string, email: string, lock = false) {
  return one<{id:string;password_hash:string}>(db,`
    SELECT a.id,a.password_hash FROM accounts a
    JOIN memberships m ON m.account_id=a.id AND m.workspace_id=$1
    WHERE a.email=$2 AND a.password_hash IS NOT NULL AND m.active AND m.role='customer' AND ${hasBoardGrant}
  `+(lock?' FOR UPDATE OF a':''),[workspaceId,demoAccountKey(workspaceId,email)]);
}

async function linkGrantedWorkspaceCustomer(db: PoolClient, workspaceId: string, email: string, password: string, workspacePassword: string) {
  const account = await one<Account>(db,`SELECT id,name,password_hash FROM accounts
    WHERE email=$1 AND email_verified_at IS NOT NULL FOR UPDATE`,[email]);
  const scoped = await grantedWorkspaceCustomer(db,workspaceId,email,true);
  if (!account || !scoped || !await verifyPassword(password,account.password_hash) ||
      !await verifyPassword(workspacePassword,scoped.password_hash)) {
    throw new Problem(401,'Enter the passwords for your Neander Customer Feedback account and this workspace.');
  }
  await db.query("INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,'customer') ON CONFLICT DO NOTHING",[workspaceId,account.id]);
  const member = await one<{role:Role;active:boolean}>(db,
    'SELECT role,active FROM memberships WHERE workspace_id=$1 AND account_id=$2',[workspaceId,account.id]);
  if (!member?.active) throw usedLink();
  await db.query(`INSERT INTO board_grants(workspace_id,board_id,account_id)
    SELECT workspace_id,board_id,$3 FROM board_grants WHERE workspace_id=$1 AND account_id=$2
    ON CONFLICT DO NOTHING`,[workspaceId,scoped.id,account.id]);
  await db.query(`UPDATE boards b SET version=b.version+1 FROM board_grants prior
    WHERE b.workspace_id=$1 AND prior.workspace_id=b.workspace_id AND prior.board_id=b.id AND prior.account_id=$2`,
    [workspaceId,scoped.id]);
  await db.query('DELETE FROM board_grants WHERE workspace_id=$1 AND account_id=$2',[workspaceId,scoped.id]);
  await retireDemoMembership(db,workspaceId,email);
  return {id:account.id,name:account.name,role:member.role};
}

async function accountFor(db: PoolClient, email: string, password: string, name?: string, workspaceId?: string | null, staffEnrollment = false) {
  const old = await one<Account>(db,`
    SELECT id,name,password_hash,email_verified_at IS NOT NULL AS verified FROM accounts WHERE email=$1 FOR UPDATE
  `,[email]);
  if (old?.password_hash) {
    if (await verifyPassword(password,old.password_hash)) {
      if (!old.verified) await db.query('UPDATE accounts SET email_verified_at=now() WHERE id=$1',[old.id]);
      return old;
    }
    if (old.verified) throw new Problem(401,'Use the password for your existing Neander Customer Feedback account.');
  }
  const label = validate(word('Name',80),name);
  const hash = await hashPassword(validate(newPassword,password));
  if (old && !old.verified) {
    const existingWorkspaceMembership=()=>workspaceId&&one(db,'SELECT 1 FROM memberships WHERE workspace_id=$1 AND account_id=$2',[workspaceId,old.id]);
    if (staffEnrollment && await existingWorkspaceMembership()) {
      const firstPassword = !old.password_hash && await one(db, `
        SELECT 1 FROM memberships m
        WHERE m.account_id=$1 AND m.workspace_id=$2 AND m.active AND m.role='customer'
          AND NOT (${hasBoardGrant})
          AND NOT EXISTS (SELECT 1 FROM memberships other WHERE other.account_id=m.account_id AND other.workspace_id<>m.workspace_id)
      `,[old.id,workspaceId]);
      if (!firstPassword) throw new Problem(409,'Use your existing Neander Customer Feedback password or ask an administrator for a new invitation.');
      return (await one<Account>(db,`
        UPDATE accounts SET name=$2,password_hash=$3,email_verified_at=now() WHERE id=$1 RETURNING id,name
      `,[old.id,label,hash]))!;
    }
    const protectedAccess = await one(db, `SELECT 1 FROM memberships m
      WHERE m.account_id=$1 AND (m.role<>'customer' OR ${hasBoardGrant})
      LIMIT 1`,[old.id]);
    if (protectedAccess || staffEnrollment) {
      if(!staffEnrollment && await existingWorkspaceMembership())throw new Problem(409,'Ask an administrator in your existing workspace to review your access before verifying this address.');
      // Keep the original password and memberships together. Its sign-in can only
      // select this account through an existing active workspace membership.
      await db.query('UPDATE accounts SET email=$1 WHERE id=$2',[legacyAccountKey(email),old.id]);
    } else {
      await requireAnotherAdministrator(db,old.id);
      await revokeBlockedInvitations(db,old.id,email);
      // Keep prior contributions and memberships on the retired identity for workspace review.
      await db.query('UPDATE accounts SET email=$1,password_hash=NULL WHERE id=$2',[`retired:${old.id}:${email}`,old.id]);
      await db.query('DELETE FROM sessions WHERE account_id=$1',[old.id]);
      await db.query('UPDATE memberships SET active=false,onboarding_replaced_at=now(),version=version+1 WHERE account_id=$1 AND active',[old.id]);
    }
  }
  if (!old && workspaceId) {
    const demo = await one<Account>(db,'SELECT id,name,password_hash FROM accounts WHERE email=$1 FOR UPDATE',
      [demoAccountKey(workspaceId,email)]);
    if (demo?.password_hash && await verifyPassword(password,demo.password_hash)) {
      await db.query('UPDATE accounts SET email=$1,email_verified_at=now() WHERE id=$2',[email,demo.id]);
      return demo;
    }
  }
  const account = old?.verified ?
    await one<Account>(db,'UPDATE accounts SET name=$1,password_hash=$2,email_verified_at=now() WHERE id=$3 RETURNING id,name',[label,hash,old.id]) :
    await one<Account>(db,'INSERT INTO accounts(email,name,password_hash,email_verified_at) VALUES ($1,$2,$3,now()) RETURNING id,name',[email,label,hash]);
  return account!;
}

async function retireDemoMembership(db: PoolClient, workspaceId: string, email: string, staffEnrollment = false) {
  const demo = await one<{id:string}>(db, 'SELECT id FROM accounts WHERE email=$1', [demoAccountKey(workspaceId,email)]);
  if (!demo) return;
  if (staffEnrollment && await one(db,'SELECT 1 FROM memberships WHERE workspace_id=$1 AND account_id=$2 AND active',[workspaceId,demo.id])) {
    throw new Problem(409,'Use your existing Neander Customer Feedback password or ask an administrator for a new invitation.');
  }
  if (await one(db, `SELECT 1 FROM memberships m WHERE m.account_id=$1 AND m.workspace_id=$2
    AND (m.role<>'customer' OR ${hasBoardGrant})`,
    [demo.id,workspaceId])) {
    throw new Problem(409,'Ask an administrator in your existing workspace to review your access before verifying this address.');
  }
  await requireAnotherAdministrator(db,demo.id,workspaceId);
  await revokeBlockedInvitations(db,demo.id,email,workspaceId);
  await db.query('UPDATE memberships SET active=false,onboarding_replaced_at=now(),version=version+1 WHERE workspace_id=$1 AND account_id=$2 AND active', [workspaceId,demo.id]);
  await db.query('DELETE FROM sessions WHERE workspace_id=$1 AND account_id=$2', [workspaceId,demo.id]);
}

export async function completeLink(req: Request, value: unknown) {
  const input = validate(confirmInput,value);
  const initial = await budgetTransaction(async db => {
    const link = await activeLink(db,input.token);
    if (link.kind === 'sign-in') throw usedLink();
    await limit(db,'confirm:'+input.token,10);
    return link;
  });
  return transaction(true,async db => {
    // Serialize claims of a mailbox across workspaces, and recheck the link under lock.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 208472))',[initial.email]);
    const {rows: affected} = await db.query<{id:string}>(`
      SELECT w.id FROM workspaces w JOIN (
        SELECT $1::uuid AS id
        UNION
        SELECT m.workspace_id FROM memberships m JOIN accounts a ON a.id=m.account_id
        WHERE a.email IN ($2,$3) AND a.email_verified_at IS NULL
      ) affected ON affected.id=w.id
      ORDER BY w.id
    `,[initial.workspace_id,initial.email,legacyAccountKey(initial.email)]);
    // Take all delivery locks before workspace locks and order both by workspace ID.
    // Password resets change neither delivery access nor the destination address.
    if (initial.kind !== 'reset') {
      for (const {id} of affected) await requireFeedbackDeliveryLock(db,id);
    }
    await db.query('SELECT id FROM workspaces WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [affected.map(({id})=>id)]);
    const link = await activeLink(db,input.token,true);
    const used = () => db.query('UPDATE onboarding_links SET used_at=now() WHERE id=$1',[link.id]);
    const portal = '/w/' + link.workspace_slug;
    if (link.kind === 'reset') {
      const next=validate(newPassword,input.password);
      // A workspace can later grant access to the verified account for this mailbox.
      const { rows: otherCredentials } = await db.query<{password_hash:string}>(`
        SELECT candidate.password_hash FROM accounts candidate
        WHERE candidate.password_hash IS NOT NULL AND (
          candidate.email=$2 OR EXISTS (
            SELECT 1 FROM memberships scoped
            WHERE scoped.account_id=candidate.id AND scoped.onboarding_replaced_at IS NULL
              AND candidate.email='demo:' || scoped.workspace_id::text || ':' || $1
          )
        )
      `,[link.email,legacyAccountKey(link.email)]);
      for (const credential of otherCredentials) {
        if (await verifyPassword(next,credential.password_hash)) {
          throw new Problem(400,'Choose a different password for this account.');
        }
      }
      const pass = await hashPassword(next);
      const updated = await one<{id:string;role:Role}>(db, `
        UPDATE accounts a SET password_hash=$2 WHERE a.email=$1 AND a.email_verified_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM memberships m WHERE m.account_id=a.id AND m.workspace_id=$3 AND (m.active OR m.pending_signin))
        RETURNING a.id,(SELECT m.role FROM memberships m WHERE m.account_id=a.id AND m.workspace_id=$3) AS role
      `,[link.email,pass,link.workspace_id]);
      if (!updated) throw usedLink();
      await used();
      await db.query("UPDATE onboarding_links SET revoked_at=now() WHERE email=$1 AND kind IN ('reset','sign-in') AND used_at IS NULL AND revoked_at IS NULL",[link.email]);
      await db.query('DELETE FROM sessions WHERE account_id=$1',[updated.id]);
      return {path:updated.role==='customer'?portal:portal+'/staff',reset:true};
    }
    if (link.kind === 'company') {
      const title = validate(word('Company name',80,2),input.workspaceName);
      const workspaceSlug = validate(slug,input.slug);
      const workspace = await one<{id:string}>(db, `
        INSERT INTO workspaces(slug,name) VALUES ($1,$2) ON CONFLICT(slug) DO NOTHING RETURNING id
      `,[workspaceSlug,title]);
      if (!workspace) throw new Problem(409,'That workspace URL is in use. Choose another.');
      const {id,name} = await accountFor(db,link.email,input.password,input.name);
      await db.query("INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,'admin')",[workspace.id,id]);
      await used();
      return startSession(db,workspace.id,req,{id,name,role:'admin'},{path:'/w/'+workspaceSlug+'/staff/settings/boards'});
    }
    if (link.kind === 'customer') await eligibleBoard(db,link.workspace_id!,link.board_slug);
    // Only actual suspensions should block fresh enrollment of a verified mailbox.
    const prior = await one<{active:boolean;role:Role;legacy:boolean}>(db, `
      SELECT m.active,m.role,a.email=$4 AS legacy FROM memberships m JOIN accounts a ON a.id=m.account_id
      WHERE m.workspace_id=$1 AND (
        a.email=$2 OR (
          m.onboarding_replaced_at IS NULL AND (
            a.email IN ($3,$4) OR a.email='retired:' || a.id::text || ':' || $2
          )
        )
      )
      ORDER BY (a.email=$2) DESC,(a.email=$4) DESC,m.active ASC LIMIT 1
    `,[link.workspace_id,link.email,demoAccountKey(link.workspace_id!,link.email),legacyAccountKey(link.email)]);
    if (prior && (!prior.active || (link.kind === 'staff' && prior.role !== 'customer'))) throw usedLink();
    if (prior?.legacy) throw new Problem(409,'Sign in with your existing workspace password or ask an administrator to review your access.');
    if (link.kind==='customer' && input.workspacePassword) {
      const viewer = await linkGrantedWorkspaceCustomer(db,link.workspace_id!,link.email,input.password,input.workspacePassword);
      await used();
      return startSession(db,link.workspace_id!,req,viewer,{path:portal+(link.board_slug?'/board/'+link.board_slug:'')},portalCookie);
    }
    const {id,name} = await accountFor(db,link.email,input.password,input.name,link.workspace_id,link.kind==='staff');
    const member = await one<{role:Role;active:boolean}>(db,
      'SELECT role,active FROM memberships WHERE workspace_id=$1 AND account_id=$2',[link.workspace_id,id]);
    if (member && (!member.active || (link.kind === 'staff' && member.role !== 'customer'))) throw usedLink();
    if (link.kind === 'staff') {
      const role = link.staff_role!;
      if (member) {
        await db.query('UPDATE memberships SET role=$3,version=version+1 WHERE workspace_id=$1 AND account_id=$2',[link.workspace_id,id,role]);
        await revokeWorkspaceSignIn(db,link.workspace_id!,id,link.email);
      } else {
        await db.query('INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,$3)',[link.workspace_id,id,role]);
      }
      await retireDemoMembership(db,link.workspace_id!,link.email,true);
      await used();
      return startSession(db,link.workspace_id!,req,{id,name,role},{path:portal+'/staff'});
    }
    if (!member) await db.query("INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,'customer')",[link.workspace_id,id]);
    await retireDemoMembership(db,link.workspace_id!,link.email);
    await used();
    return startSession(db,link.workspace_id!,req,{id,name,role:member?.role??'customer'},{path:portal+(link.board_slug?'/board/'+link.board_slug:'')},portalCookie);
  });
}
