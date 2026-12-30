import { z } from 'zod';
import { emailAddress, mailboxAddress, protectedWriteContext } from './auth';
import { createCustomer } from './customer-signin';
import { absent, audit, insist, one, Problem, requireUser, uuid, validate, word, type Context } from './db';
import { canonical, csvCell, effectiveVotes } from './feedback-read';
import { manager, staff } from './model';
import { accountEmail } from './email-content';
import { emailBrand } from './logo';
import { mailConfig, sendEmail } from './mail';
import { budgetTransaction, limitCustomerMail, reserveAccountAttempt } from './onboarding';
import { findVisitor } from './visitor';

const pageSize = 20;
const voteInput = z.object({
  email: emailAddress, name: word('Name', 80).optional(), note: word('Note', 500, 0).default(''), notify: z.boolean().default(false),
}).strict();
const related = '(SELECT id FROM posts WHERE id=$1 OR merged_into=$1)';
type Row = { id: string; name: string; email: string; voted_at: string | null; added_by: string | null; added_by_id: string | null; note: string | null; notify: boolean | null };
/** Text to compare: lower case, without accents. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function requireTeam(ctx: Context) {
  insist(staff(requireUser(ctx).role), 'Staff access is required.');
}

/** Who voted, for the team only. The public page and its requests never carry this. */
export async function voters(ctx: Context, id: string, params: URLSearchParams) {
  requireTeam(ctx);
  const csv = params.get('format') === 'csv';
  if (csv) insist(manager(requireUser(ctx).role));
  const page = validate(z.coerce.number().int().min(1).max(100000).default(1), params.get('page') ?? undefined);
  const q = plain(validate(z.string().trim().max(120).default(''), csv ? undefined : params.get('q') ?? undefined));
  const post = await canonical(ctx, id, true);
  const all = (await one<{ total: number }>(ctx.db, `SELECT count(*)::int AS total FROM posts p JOIN LATERAL (${effectiveVotes}) voter ON true WHERE p.id=$1`, [post.id]))?.total ?? 0;
  const { rows } = await ctx.db.query<Row>(`
    SELECT a.id,a.name,a.email,coalesce(own.at,added.created_at) AS voted_at,adder.name AS added_by,added.added_by AS added_by_id,added.note,added.notify
    FROM posts p JOIN LATERAL (${effectiveVotes}) voter ON true JOIN accounts a ON a.id=voter.account_id
    LEFT JOIN LATERAL (SELECT min(v.created_at) AS at FROM votes v WHERE v.account_id=a.id AND v.post_id IN ${related}) own ON true
    LEFT JOIN LATERAL (SELECT * FROM customer_votes c WHERE c.account_id=a.id AND c.post_id IN ${related} ORDER BY c.created_at LIMIT 1) added ON true
    LEFT JOIN accounts adder ON adder.id=added.added_by
    WHERE p.id=$1 ORDER BY voted_at DESC NULLS LAST,a.name,a.id LIMIT $2 OFFSET $3
  `, [post.id, csv || q ? 50000 : pageSize, csv || q ? 0 : (page - 1) * pageSize]);
  // The address, without the key that keeps one workspace's customers apart from another's.
  const everyone = rows.map(row => ({ ...row, email: mailboxAddress(ctx.workspace.id, row.email).replace(/^retired:[^:]+:|^deleted:.*/, '') }));
  // Searched here, where the addresses read as people know them, and without capitals or accents.
  const list = q ? everyone.filter(row => plain(row.name + '\n' + row.email).includes(q)) : everyone;
  if (!csv) return { voters: q ? list.slice((page - 1) * pageSize, page * pageSize) : list, total: q ? list.length : all, all, page, pageSize };
  const lines = [['Name', 'Email', 'Voted', 'Added by', 'Note'],
    ...list.map(row => [row.name, row.email, row.voted_at ? new Date(row.voted_at).toISOString() : '', row.added_by, row.note])];
  return new Response(lines.map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n', { headers: {
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="voters.csv"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}

/** A team member adds a vote for a customer. It counts like their own, once, and stays silent unless asked otherwise. */
export async function addVoter(workspace: string, req: Request, id: string, value: unknown) {
  const input = validate(voteInput, value);
  if (input.notify) mailConfig();
  const saved = await budgetTransaction(async db => {
    // The same order as every other way a mailbox joins: mailbox, then workspace.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 208472))', [input.email]);
    const ctx = await protectedWriteContext(db, workspace, req, { authorize: requireTeam });
    const post = await canonical(ctx, id);
    const actor = requireUser(ctx);
    const found = await findVisitor(db, ctx.workspace, input.email);
    if (found.staff) throw new Problem(409, 'This is a team member. They can vote on the post themselves.');
    if (found.blocked) throw new Problem(403, 'This customer is deactivated and cannot vote.');
    if (!found.member && !input.name) throw new Problem(422, 'This customer is new. Add their name too.');
    const person = found.member ?? await createCustomer(db, ctx.workspace.id, { email: input.email, name: input.name! });
    if (await one(db, `SELECT 1 FROM posts p JOIN LATERAL (${effectiveVotes}) voter ON true WHERE p.id=$1 AND voter.account_id=$2`, [post.id, person.id])) {
      throw new Problem(409, person.name + ' already voted for this post.');
    }
    if (input.notify) {
      const readable = await one(db, `SELECT 1 FROM boards b WHERE b.id=$1 AND NOT b.archived AND (b.audience='public' OR (b.audience='custom' AND EXISTS(
        SELECT 1 FROM board_grants g WHERE g.board_id=b.id AND g.account_id=$2)))`, [post.board_id, person.id]);
      if (!readable) throw new Problem(409, 'This customer cannot open the board, so an email would lead nowhere. Add the vote without one.');
      await limitCustomerMail(db, ctx.workspace.id);
      await reserveAccountAttempt(db, 'mail:' + input.email, 5);
    }
    if (await one(db, 'SELECT 1 FROM posts WHERE merged_into=$1 LIMIT 1', [post.id])) {
      await db.query('INSERT INTO merge_ballots VALUES($1,$2,true) ON CONFLICT(post_id,account_id) DO UPDATE SET voted=true', [post.id, person.id]);
    } else await db.query('INSERT INTO votes(post_id,account_id) VALUES($1,$2)', [post.id, person.id]);
    await db.query('INSERT INTO customer_votes(post_id,account_id,added_by,note,notify) VALUES($1,$2,$3,$4,$5)', [post.id, person.id, actor.id, input.note, input.notify]);
    await audit(ctx, 'Added a vote for a customer', post.id);
    const { title } = (await one<{ title: string }>(db, 'SELECT title FROM posts WHERE id=$1', [post.id]))!;
    return { post: post.id, title, brand: input.notify ? await emailBrand(db, ctx.workspace.slug) : undefined, company: ctx.workspace.name, name: person.name };
  });
  if (!input.notify) return { name: saved.name };
  const subject = `${saved.company} added your vote`;
  const url = new URL(`/w/${workspace}/post/${saved.post}`, mailConfig().origin).href;
  try {
    await sendEmail(input.email, subject, accountEmail(subject, `The ${saved.company} team added your vote for “${saved.title}”. You can follow it on their feedback page.`, { label: 'See the idea', url }, saved.brand));
    return { name: saved.name, emailed: true };
  } catch {
    console.error('Echo could not confirm acceptance of a vote email.');
    return { name: saved.name, emailed: false };
  }
}

/** Only a vote the team added can be taken back, by the person who added it or a manager. */
export async function removeVoter(ctx: Context, id: string, account: string) {
  requireTeam(ctx);
  const actor = requireUser(ctx), post = await canonical(ctx, id, true), person = validate(uuid, account);
  const { rows } = await ctx.db.query<{ post_id: string; added_by: string }>(`SELECT post_id,added_by FROM customer_votes WHERE account_id=$2 AND post_id IN ${related}`, [post.id, person]);
  if (!rows.length) throw absent();
  insist(manager(actor.role) || rows.every(row => row.added_by === actor.id), 'Ask a manager to remove a vote someone else added.');
  for (const row of rows) {
    const { rowCount } = await ctx.db.query('UPDATE merge_ballots SET voted=false WHERE post_id=$1 AND account_id=$2', [row.post_id, person]);
    if (!rowCount) await ctx.db.query('DELETE FROM votes WHERE post_id=$1 AND account_id=$2', [row.post_id, person]);
  }
  await ctx.db.query(`DELETE FROM customer_votes WHERE account_id=$2 AND post_id IN ${related}`, [post.id, person]);
  await audit(ctx, 'Removed a vote added for a customer', post.id);
  return { removed: true };
}
