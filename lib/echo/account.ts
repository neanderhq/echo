import { z } from 'zod';
import { context, digest, legacyAccountKey, mailboxAddress, sessionToken } from './auth';
import { audit, insist, one, Problem, requireUser, transaction, validate, word, type Context } from './db';
import { staff } from './model';
import { newPassword, reserveAccountAttempt } from './onboarding';
import { hashPassword, verifyPassword } from './password.mjs';

const nameInput = z.object({ name: word('Name', 80) }).strict();
const passwordInput = z.object({ current: z.string().min(1).max(128), next: newPassword }).strict();
const attemptKey = (id: string) => 'password-change:' + id;
function member(ctx: Context) {
  const person = requireUser(ctx);
  insist(staff(person.role));
  return person;
}

/** A team member's own name, shown wherever they take part. */
export async function saveName(ctx: Context, value: unknown) {
  const { name } = validate(nameInput, value), person = member(ctx);
  if (name === person.name) return { name };
  await ctx.db.query('UPDATE accounts SET name=$2 WHERE id=$1', [person.id, name]);
  await audit(ctx, 'Changed their name', person.id);
  return { name };
}

/** Needs the current password. Every other device is signed out. */
export async function changePassword(workspace: string, req: Request, value: unknown) {
  const { current, next } = validate(passwordInput, value);
  // Committed first, so a wrong password still counts.
  await transaction(true, async db => {
    const person = member(await context(db, workspace, req, false));
    await reserveAccountAttempt(db, attemptKey(person.id), 8);
  });
  return transaction(true, async db => {
    const ctx = await context(db, workspace, req, false), person = member(ctx);
    const account = (await one<{ email: string; password_hash: string | null }>(db, 'SELECT email,password_hash FROM accounts WHERE id=$1 FOR UPDATE', [person.id]))!;
    if (!await verifyPassword(current, account.password_hash)) throw new Problem(400, 'Your current password is not right. Try again.');
    if (next === current) throw new Problem(400, 'Choose a password that differs from your current one.');
    const email = mailboxAddress(ctx.workspace.id, account.email);
    // Sign-in finds a person by email and password, so two accounts of one mailbox never share a password.
    const { rows: others } = await db.query<{ password_hash: string }>(`
      SELECT other.password_hash FROM accounts other WHERE other.id<>$1 AND other.password_hash IS NOT NULL
        AND (other.email IN ($2,$3) OR EXISTS (SELECT 1 FROM memberships scoped
          WHERE scoped.account_id=other.id AND scoped.onboarding_replaced_at IS NULL AND other.email='demo:' || scoped.workspace_id::text || ':' || $2))
    `, [person.id, email, legacyAccountKey(email)]);
    for (const other of others) if (await verifyPassword(next, other.password_hash)) throw new Problem(400, 'Choose a different password for this account.');
    await db.query('UPDATE accounts SET password_hash=$2 WHERE id=$1', [person.id, await hashPassword(next)]);
    await db.query('DELETE FROM sessions WHERE account_id=$1 AND token_hash<>$2', [person.id, sessionToken(req)]);
    await db.query("UPDATE onboarding_links SET revoked_at=now() WHERE email=$1 AND kind IN ('reset','sign-in') AND used_at IS NULL AND revoked_at IS NULL", [email]);
    await db.query('DELETE FROM onboarding_attempts WHERE key=$1', [digest(attemptKey(person.id))]);
    await audit(ctx, 'Changed their password', person.id);
    return { changed: true };
  });
}
