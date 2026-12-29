import type { PoolClient } from 'pg';
import { z } from 'zod';
import { demoAccountKey, digest, portalContext, portalSurface, startSession } from './auth';
import { absent, audit, insist, one, Problem, requireUser, transaction, uuid, validate, type Context } from './db';
import { createSigninKey, readSigninToken, type Claims, type SigninKey } from './signin-token';
import { findVisitor, workspaceFor } from './visitor';
import type { Role } from './model';

const mostKeys = 2;
const exchangeInput = z.object({ token: z.string().min(1).max(4096), switch: z.boolean().optional() }).strict();
const activeKeys = async (db: PoolClient, workspaceId: string) => (await db.query<SigninKey>(
  'SELECT id,public_key FROM signin_keys WHERE workspace_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC', [workspaceId])).rows;
function requireAdmin(ctx: Context) {
  insist(requireUser(ctx).role === 'admin');
}

export async function customerSignin(ctx: Context) {
  requireAdmin(ctx);
  const { rows: keys } = await ctx.db.query(`
    SELECT k.id,k.created_at,k.last_used_at,a.name AS creator FROM signin_keys k LEFT JOIN accounts a ON a.id=k.created_by
    WHERE k.workspace_id=$1 AND k.revoked_at IS NULL ORDER BY k.created_at DESC`, [ctx.workspace.id]);
  return { keys, most: mostKeys };
}

/** Two secrets can work side by side, so a client can move to the new one before the old one ends. */
export async function createCustomerSignin(ctx: Context) {
  requireAdmin(ctx);
  if ((await activeKeys(ctx.db, ctx.workspace.id)).length >= mostKeys) throw new Problem(409, 'Revoke a secret you no longer use before creating another.');
  const { secret, publicKey } = createSigninKey();
  const key = await one<{ id: string }>(ctx.db, 'INSERT INTO signin_keys(workspace_id,public_key,created_by) VALUES ($1,$2,$3) RETURNING id',
    [ctx.workspace.id, publicKey, requireUser(ctx).id]);
  await audit(ctx, 'Created a customer sign-in secret', key!.id);
  return { id: key!.id, secret };
}

/** Ends the secret and every visit that began with it. */
export async function revokeCustomerSignin(ctx: Context, id: string) {
  requireAdmin(ctx);
  const key = await one<{ id: string }>(ctx.db, 'UPDATE signin_keys SET revoked_at=now() WHERE id=$1 AND workspace_id=$2 AND revoked_at IS NULL RETURNING id',
    [validate(uuid, id), ctx.workspace.id]);
  if (!key) throw absent();
  await ctx.db.query('DELETE FROM sessions WHERE signin_key_id=$1', [key.id]);
  await audit(ctx, 'Revoked a customer sign-in secret', key.id);
  return { revoked: true };
}

type Person = { id: string; name: string };
type Linked = Person & { role: Role; active: boolean; replaced: boolean };
const noStaff = () => new Problem(403, 'Team members sign in to the team app instead.');

/**
 * Who a token stands for. The product's own user id decides. An email only finds an existing visitor the first time,
 * when the product says it confirmed that address, and never one that already belongs to another of its users.
 */
async function findCustomer(db: PoolClient, workspace: Context['workspace'], claims: Claims): Promise<{ person?: Person; link: boolean }> {
  const blocked = new Problem(403, `This account cannot take part here. Contact ${workspace.name} for help.`);
  const linked = await one<Linked>(db, `
    SELECT a.id,a.name,m.role,m.active,m.onboarding_replaced_at IS NOT NULL AS replaced FROM customer_identities c
    JOIN memberships m USING(workspace_id,account_id) JOIN accounts a ON a.id=c.account_id
    WHERE c.workspace_id=$1 AND c.external_id=$2`, [workspace.id, claims.sub]);
  if (linked && !linked.replaced) {
    if (linked.role !== 'customer') throw noStaff();
    if (!linked.active) throw blocked;
    return { person: linked, link: false };
  }
  const found = await findVisitor(db, workspace, claims.email);
  if (found.staff) throw noStaff();
  if (found.blocked) throw blocked;
  if (found.member && await one(db, 'SELECT 1 FROM customer_identities WHERE workspace_id=$1 AND account_id=$2 AND external_id<>$3', [workspace.id, found.member.id, claims.sub])) {
    throw new Problem(409, 'Another account already uses this email address here. You can still take part by confirming your email.');
  }
  return { person: found.member, link: true };
}

export async function createCustomer(db: PoolClient, workspaceId: string, claims: Pick<Claims, 'email' | 'name'>) {
  // The account belongs to this workspace alone. One client can never reach a person of another.
  const person = await one<Person>(db, 'INSERT INTO accounts(email,name) VALUES ($1,$2) ON CONFLICT(email) DO NOTHING RETURNING id,name',
    [demoAccountKey(workspaceId, claims.email), claims.name]);
  if (!person) throw new Problem(409, 'This email address needs to be confirmed first. Take part once and we will send you a link.');
  await db.query("INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,'customer')", [workspaceId, person.id]);
  return person;
}

/** Turns a token from the client's server into a visit to the public page. It works once and never opens the team app. */
export async function exchangeSigninToken(req: Request, slug: string, value: unknown) {
  const input = validate(exchangeInput, value);
  return transaction(true, async db => {
    const { id } = await workspaceFor(db, slug);
    const { claims, key } = readSigninToken(input.token, await activeKeys(db, id), slug);
    // The same order as every other way of joining: mailbox, then workspace.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 208472))', [claims.email]);
    const workspace = await workspaceFor(db, slug, true);
    if (!(await activeKeys(db, id)).some(item => item.id === key)) throw new Problem(401, 'This sign-in link does not work any more. Go back and open the page again. (signature)');
    const { person: known, link } = await findCustomer(db, workspace, claims);
    const now = await portalContext(db, slug, req, true);
    // Someone else's link must not quietly change who this browser acts as.
    if (now.viewer && now.viewer.id !== known?.id && !input.switch) return Response.json({ switchTo: known?.name ?? claims.name, current: now.viewer.name }, { headers: { 'Cache-Control': 'no-store' } });

    await db.query('DELETE FROM signin_token_uses WHERE expires_at<now()');
    const fresh = await one(db, `INSERT INTO signin_token_uses(workspace_id,token_hash,expires_at) VALUES ($1,$2,to_timestamp($3)+interval '1 minute')
      ON CONFLICT DO NOTHING RETURNING 1`, [id, digest(claims.jti), claims.exp]);
    if (!fresh) throw new Problem(401, 'This sign-in link does not work any more. Go back and open the page again. (used)');
    const person = known ?? await createCustomer(db, id, claims);
    if (link) {
      await db.query('DELETE FROM customer_identities WHERE workspace_id=$1 AND external_id=$2', [id, claims.sub]);
      await db.query('INSERT INTO customer_identities(workspace_id,external_id,account_id) VALUES ($1,$2,$3) ON CONFLICT(workspace_id,account_id) DO NOTHING', [id, claims.sub, person.id]);
    }
    await db.query('UPDATE signin_keys SET last_used_at=now() WHERE id=$1', [key]);
    const viewer = { id: person.id, name: person.name, role: 'customer' as const };
    // A full sign-in reaches invited boards, so a link never replaces it with less.
    if (now.viewer?.id === person.id && !now.emailOnly) return Response.json({ viewer }, { headers: { 'Cache-Control': 'no-store' } });
    return startSession(db, id, req, viewer, {}, portalSurface(req), true, key);
  });
}
