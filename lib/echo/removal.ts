import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { demoAccountKey, legacyAccountKey, mailboxAddress, protectedWriteContext } from './auth';
import { absent, audit, insist, one, Problem, requireUser, transaction, uuid, validate, type Context } from './db';
import { postRecord } from './feedback-read';
import { manager } from './model';

const requireAdmin = (ctx: Context) => insist(requireUser(ctx).role === 'admin', 'Only an admin can delete customer data.');

/** Deletes posts and all that hangs from them. Emails that wait to be sent about them go too. */
async function deletePosts(ctx: Context, ids: string[]) {
  if (!ids.length) return;
  const run = (sql: string) => ctx.db.query(sql, [ids]);
  await run('DELETE FROM feedback_emails WHERE post_id=ANY($1::uuid[]) OR comment_id IN (SELECT id FROM comments WHERE post_id=ANY($1::uuid[]))');
  await run('DELETE FROM candidate_evidence WHERE candidate_id=ANY($1::uuid[]) OR submission_id=ANY($1::uuid[])');
  for (const table of ['candidate_scores', 'notifications', 'merge_ballots', 'customer_votes', 'votes', 'follows', 'attachments', 'comments', 'post_requests']) {
    await run(`DELETE FROM ${table} WHERE post_id=ANY($1::uuid[])`);
  }
  await ctx.db.query(`UPDATE releases SET post_ids=ARRAY(SELECT kept FROM unnest(post_ids) WITH ORDINALITY AS links(kept,place) WHERE kept<>ALL($2::uuid[]) ORDER BY place),version=version+1
    WHERE workspace_id=$1 AND post_ids && $2::uuid[]`, [ctx.workspace.id, ids]);
  await run('DELETE FROM posts WHERE id=ANY($1::uuid[])');
}

/** Posts merged into this one go with it: they are only shown through it. */
export async function deletePost(ctx: Context, id: string) {
  insist(manager(requireUser(ctx).role));
  const post = await postRecord(ctx, id, true);
  if (post.merged_into) throw new Problem(409, 'Unmerge this duplicate before deleting it.');
  const { title } = (await one<{ title: string }>(ctx.db, 'SELECT title FROM posts WHERE id=$1', [post.id]))!;
  const { rows } = await ctx.db.query<{ id: string }>('SELECT id FROM posts WHERE id=$1 OR merged_into=$1', [post.id]);
  await deletePosts(ctx, rows.map(row => row.id));
  await audit(ctx, `Deleted the post “${title}”`, post.id);
  return { deleted: true };
}

type Person = { id: string; email: string; role: string };
/** One mailbox can own more than one account here, such as one that was replaced. */
async function accountsOf(ctx: Context, id: string) {
  const person = await one<{ email: string }>(ctx.db, 'SELECT a.email FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=$1 AND m.account_id=$2', [ctx.workspace.id, validate(uuid, id)]);
  if (!person || person.email.startsWith('deleted:')) throw absent();
  const mailbox = mailboxOf(ctx.workspace.id, person.email);
  const { rows } = await ctx.db.query<Person>(`
    SELECT a.id,a.email,m.role FROM memberships m JOIN accounts a ON a.id=m.account_id
    WHERE m.workspace_id=$1 AND (a.email IN ($2,$3,$4) OR a.email='retired:' || a.id::text || ':' || $2)
  `, [ctx.workspace.id, mailbox, demoAccountKey(ctx.workspace.id, mailbox), legacyAccountKey(mailbox)]);
  if (rows.some(row => row.role !== 'customer')) throw new Problem(409, 'This person is on the team. Change their role to customer first.');
  return { mailbox, accounts: rows };
}
const mailboxOf = (workspaceId: string, key: string) => mailboxAddress(workspaceId, key).replace(/^retired:[^:]+:/, '');
const sharedPosts = `SELECT p.title FROM posts p WHERE p.workspace_id=$1 AND p.author_id=ANY($2::uuid[]) AND EXISTS(
  SELECT 1 FROM posts other WHERE other.merged_into=p.id AND other.author_id<>ALL($2::uuid[])) ORDER BY p.title LIMIT 1`;

/** What an admin is about to delete. */
export async function customerContent(ctx: Context, id: string) {
  requireAdmin(ctx);
  const { accounts } = await accountsOf(ctx, id);
  return one(ctx.db, `SELECT
    (SELECT count(*)::int FROM posts WHERE workspace_id=$1 AND author_id=ANY($2::uuid[])) AS posts,
    (SELECT count(*)::int FROM comments c JOIN posts p ON p.id=c.post_id WHERE p.workspace_id=$1 AND c.author_id=ANY($2::uuid[]) AND c.removed_at IS NULL) AS comments,
    (SELECT count(*)::int FROM attachments f JOIN posts p ON p.id=f.post_id WHERE p.workspace_id=$1 AND f.author_id=ANY($2::uuid[])) AS files,
    (SELECT count(DISTINCT v.post_id)::int FROM votes v JOIN posts p ON p.id=v.post_id WHERE p.workspace_id=$1 AND v.account_id=ANY($2::uuid[])) AS votes
  `, [ctx.workspace.id, accounts.map(account => account.id)]);
}

const eraseInput = z.object({ email: z.string().trim().toLowerCase().max(254), content: z.enum(['keep', 'delete']) }).strict();
/**
 * Deletes a customer of this workspace: name, email, sign-in, files, follows and notices.
 * Kept posts, comments and votes move to a nameless account, so totals stay right. Nothing can link it back.
 * Another company the same person takes part with is not touched, and this never reveals that there is one.
 */
export async function eraseCustomer(workspace: string, req: Request, id: string, value: unknown) {
  const input = validate(eraseInput, value);
  validate(uuid, id);
  return transaction(true, async db => {
    // The same order as every other way a mailbox joins or leaves: mailbox, email delivery, workspace.
    const known = await one<{ email: string; workspace_id: string }>(db, 'SELECT a.email,w.id AS workspace_id FROM memberships m JOIN accounts a ON a.id=m.account_id JOIN workspaces w ON w.id=m.workspace_id WHERE w.slug=$1 AND a.id=$2', [workspace, id]);
    if (known) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 208472))', [mailboxOf(known.workspace_id, known.email)]);
    const ctx = await protectedWriteContext(db, workspace, req, { authorize: requireAdmin, changesFeedbackEligibility: true });
    const { mailbox, accounts } = await accountsOf(ctx, id);
    if (input.email !== mailbox) throw new Problem(400, 'Type the customer’s email address exactly to confirm.');
    const people = accounts.map(account => account.id), args = [ctx.workspace.id, people];
    if (input.content === 'delete') {
      const shared = await one<{ title: string }>(db, sharedPosts, args);
      if (shared) throw new Problem(409, `Posts from other people are merged into “${shared.title}”. Unmerge them first, or keep the posts without the name.`);
    }

    const nameless = (await one<{ id: string }>(db, "INSERT INTO accounts(email,name) VALUES ($1,'Deleted customer') RETURNING id", ['deleted:' + randomUUID()]))!.id;
    await db.query("INSERT INTO memberships(workspace_id,account_id,role,active,feedback_email_enabled) VALUES ($1,$2,'customer',false,false)", [ctx.workspace.id, nameless]);
    const here = 'IN (SELECT id FROM posts WHERE workspace_id=$1)', theirs = '=ANY($2::uuid[])';
    await db.query(`DELETE FROM feedback_emails WHERE workspace_id=$1 AND recipient_id${theirs}`, args);
    for (const table of ['notifications', 'board_grants', 'post_requests', 'customer_identities', 'sessions']) await db.query(`DELETE FROM ${table} WHERE workspace_id=$1 AND account_id${theirs}`, args);
    await db.query(`DELETE FROM follows WHERE account_id${theirs} AND post_id ${here}`, args);
    await db.query(`DELETE FROM customer_votes WHERE account_id${theirs} AND post_id ${here}`, args);
    await db.query(`DELETE FROM attachments WHERE author_id${theirs} AND post_id ${here}`, args);

    if (input.content === 'delete') {
      const { rows } = await db.query<{ id: string }>(`SELECT id FROM posts WHERE workspace_id=$1 AND author_id${theirs} AND merged_into IS NULL
        UNION SELECT d.id FROM posts d JOIN posts p ON p.id=d.merged_into WHERE p.workspace_id=$1 AND p.author_id${theirs}`, args);
      await deletePosts(ctx, rows.map(row => row.id));
      // One that is merged into someone else's post carries votes of others, so only its text goes.
      await db.query(`UPDATE posts SET title='Deleted post',body='',version=version+1 WHERE workspace_id=$1 AND author_id${theirs}`, args);
      await db.query(`UPDATE comments SET body='',removed_at=coalesce(removed_at,now()),version=version+1 WHERE author_id${theirs} AND post_id ${here}`, args);
      await db.query(`DELETE FROM votes WHERE account_id${theirs} AND post_id ${here}`, args);
      await db.query(`DELETE FROM merge_ballots WHERE account_id${theirs} AND post_id ${here}`, args);
    } else {
      const moved = [...args, nameless];
      await db.query(`INSERT INTO votes(post_id,account_id,created_at) SELECT post_id,$3,min(created_at) FROM votes WHERE account_id${theirs} AND post_id ${here} GROUP BY post_id`, moved);
      await db.query(`DELETE FROM votes WHERE account_id${theirs} AND post_id ${here}`, args);
      await db.query(`INSERT INTO merge_ballots(post_id,account_id,voted) SELECT post_id,$3,bool_or(voted) FROM merge_ballots WHERE account_id${theirs} AND post_id ${here} GROUP BY post_id`, moved);
      await db.query(`DELETE FROM merge_ballots WHERE account_id${theirs} AND post_id ${here}`, args);
    }
    // What remains keeps its place in the history, without the person.
    const moved = [...args, nameless];
    await db.query(`UPDATE posts SET owner_id=NULL WHERE workspace_id=$1 AND owner_id${theirs}`, args);
    await db.query(`UPDATE posts SET author_id=$3 WHERE workspace_id=$1 AND author_id${theirs}`, moved);
    await db.query(`UPDATE comments SET author_id=$3 WHERE author_id${theirs} AND post_id ${here}`, moved);
    await db.query(`UPDATE activity SET actor_id=$3 WHERE workspace_id=$1 AND actor_id${theirs}`, moved);
    await db.query(`UPDATE activity SET subject_id=$3 WHERE workspace_id=$1 AND subject_id${theirs}`, moved);
    await db.query(`UPDATE feedback_emails SET actor_id=$3 WHERE workspace_id=$1 AND actor_id${theirs}`, moved);
    await db.query(`UPDATE support_observations SET author_id=$3 WHERE workspace_id=$1 AND author_id${theirs}`, moved);
    await db.query(`UPDATE customer_votes SET added_by=$3 WHERE added_by${theirs} AND post_id ${here}`, moved);
    await db.query(`UPDATE signin_keys SET created_by=$3 WHERE workspace_id=$1 AND created_by${theirs}`, moved);
    await db.query('DELETE FROM onboarding_links WHERE workspace_id=$1 AND email=$2', [ctx.workspace.id, mailbox]);
    await db.query(`DELETE FROM memberships WHERE workspace_id=$1 AND account_id${theirs}`, args);
    await db.query('DELETE FROM accounts a WHERE a.id=ANY($1::uuid[]) AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.account_id=a.id)', [people]);
    if (!await one(db, 'SELECT 1 FROM accounts WHERE email IN ($1,$2)', [mailbox, legacyAccountKey(mailbox)])) {
      await db.query('DELETE FROM onboarding_links WHERE workspace_id IS NULL AND email=$1', [mailbox]);
    }
    await audit(ctx, input.content === 'delete' ? 'Deleted a customer and what they wrote' : 'Deleted a customer and kept their feedback without a name', nameless);
    return { deleted: true };
  });
}
