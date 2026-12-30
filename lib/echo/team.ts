import { z } from 'zod';
import { activateMembership, digest, emailAddress, mailboxAddress, startSession, uniquePasswordAccount } from './auth';
import { one, Problem, requireUser, slug, transaction, validate, type Context } from './db';
import { staff } from './model';
import { budgetTransaction, reserveAccountAttempt } from './onboarding';
import { verifyPassword } from './password.mjs';

const teamLoginInput = z.object({ email: emailAddress, password: z.string().min(1).max(128), workspace: slug.optional() }).strict();

/** Signs a team member in from the homepage, where the workspace is not known yet. */
export async function teamLogin(req: Request, value: unknown) {
  const input = validate(teamLoginInput, value);
  const budget = 'team-login:' + input.email;
  // Committed first, so a wrong password still counts.
  await budgetTransaction(db => reserveAccountAttempt(db, budget, 8));
  return transaction(true, async db => {
    const { rows: workspaces } = await db.query<{ id: string; slug: string; name: string }>(`
      SELECT id,slug,name FROM workspaces w WHERE ($2::text IS NULL OR w.slug=$2) AND EXISTS (
        SELECT 1 FROM memberships m JOIN accounts a ON a.id=m.account_id
        WHERE m.workspace_id=w.id AND m.onboarding_replaced_at IS NULL AND (m.active OR m.pending_signin)
          AND a.email IN ($1,'legacy:' || $1,'demo:' || w.id::text || ':' || $1)
      ) ORDER BY w.id FOR UPDATE OF w
    `, [input.email, input.workspace ?? null]);
    // One person in several workspaces has one password. Check each stored hash once.
    const checked = new Map<unknown, Promise<boolean>>();
    const verify: typeof verifyPassword = (password, hash) => {
      if (!checked.has(hash)) checked.set(hash, verifyPassword(password, hash));
      return checked.get(hash)!;
    };
    if (!workspaces.length) await verifyPassword(input.password, undefined);
    const matches = [];
    let customer = false;
    for (const workspace of workspaces) {
      const account = await uniquePasswordAccount(db, workspace.id, input.email, input.password, true, verify);
      if (account && staff(account.role)) matches.push({ workspace, account });
      else if (account) customer = true;
    }
    if (!matches.length) {
      if (customer) throw new Problem(403, 'This account is for sharing feedback. Use it on the company’s feedback page.');
      throw new Problem(401, 'The email or password did not match a team account. Check both and try again.');
    }
    if (matches.length > 1) {
      return Response.json({ workspaces: matches.map(({ workspace: { slug, name } }) => ({ slug, name })).sort((a, b) => a.name.localeCompare(b.name)) },
        { headers: { 'Cache-Control': 'no-store' } });
    }
    const [{ workspace, account }] = matches;
    if (account.pending_signin) await activateMembership(db, workspace.id, account.id);
    await db.query('DELETE FROM onboarding_attempts WHERE key=$1', [digest(budget)]);
    return startSession(db, workspace.id, req, { id: account.id, name: account.name, role: account.role },
      { path: '/w/' + workspace.slug + '/staff' });
  });
}

/** The address of the signed-in team member's workspace, for a visit to the homepage. */
export async function teamHome(tokenHash: string | null) {
  if (!tokenHash) return null;
  const row = await transaction(false, db => one<{ slug: string }>(db, `
    SELECT w.slug FROM sessions s JOIN memberships m USING(workspace_id,account_id) JOIN workspaces w ON w.id=s.workspace_id
    WHERE s.token_hash=$1 AND s.expires_at>now() AND m.active AND m.role<>'customer'
  `, [tokenHash]));
  return row ? '/w/' + row.slug + '/staff' : null;
}

/** The signed-in person's own address, for their user menu. */
export async function viewerEmail(ctx: Context) {
  const row = await one<{ email: string }>(ctx.db, 'SELECT email FROM accounts WHERE id=$1', [requireUser(ctx).id]);
  return mailboxAddress(ctx.workspace.id, row?.email ?? '');
}
