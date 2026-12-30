import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { z } from 'zod';
import type { Viewer } from './model';

const globalDb = globalThis as typeof globalThis & { echoDatabase?: Pool };
function pool() {
  if (!process.env.DATABASE_URL) throw new Problem(503, 'The workspace database is not configured.');
  return globalDb.echoDatabase ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 3000 });
}
export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export type Context = {
  db: PoolClient; workspace: { id: string; slug: string; name: string }; viewer: Viewer | null;
  /** Set on the public page, where a team role never applies. */
  access?: 'public' | 'granted';
  /** Signed in by confirming an email on the public page, without an account password. */
  emailOnly?: boolean;
};
export async function transaction<T>(write: boolean, work: (db: PoolClient) => Promise<T>) {
  const db = await pool().connect();
  try {
    await db.query(write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    db.release();
  }
}
export async function one<T extends QueryResultRow>(db: PoolClient, sql: string, parameters: unknown[] = []): Promise<T | undefined> {
  return (await db.query<T>(sql, parameters)).rows[0];
}
const feedbackDeliveryLockKey = "hashtextextended('feedback-delivery:' || $1::uuid::text, 0)";
export async function lockFeedbackDelivery(db: PoolClient, workspaceId: string) {
  // Sends serialize within a workspace without taking its write lock.
  await db.query(`SELECT pg_advisory_xact_lock(${feedbackDeliveryLockKey})`, [workspaceId]);
}
export async function requireFeedbackDeliveryLock(db: PoolClient, workspaceId: string) {
  // Eligibility changes take this lock before any workspace write lock.
  const free = await one<{acquired: boolean}>(db,
    `SELECT pg_try_advisory_xact_lock(${feedbackDeliveryLockKey}) AS acquired`, [workspaceId]);
  if (free?.acquired) return;
  // One email is usually sent within a moment, so wait briefly before giving up.
  await db.query("SET LOCAL lock_timeout='300ms'");
  try { await lockFeedbackDelivery(db, workspaceId); }
  catch (error) {
    if ((error as { code?: string }).code !== '55P03') throw error;
    throw new Problem(503, 'Feedback email delivery is in progress. Try again shortly.');
  }
  await db.query('SET LOCAL lock_timeout TO DEFAULT');
}
export const uuid = z.uuid();
export const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,45}$/, 'Use 2–46 lowercase letters, numbers or hyphens.');
export const version = z.number().int().positive().max(2147483646);
export const word = (label: string, max: number, min = 1) => z.string().trim()
  .min(min, `${label} must have at least ${min} character${min === 1 ? '' : 's'}.`)
  .max(max, `${label} must be at most ${max} characters.`)
  .refine(value => !value.includes('\0'), `${label} contains an unsupported character.`);
export const conflict = () => new Problem(409, 'This changed since you opened it. Your input is still here. Reopen the latest version before retrying.');
export function current(actual: number, expected: number) { if (actual !== expected) throw conflict(); }
export const absent = () => new Problem(404, 'This item is unavailable or you do not have access.');
export const requireUser = (ctx: Context) => {
  if (!ctx.viewer) throw new Problem(401, 'Sign in to continue.');
  return ctx.viewer;
};
export function insist(allowed: boolean, message = 'Your role does not allow this action.') {
  if (!allowed) throw new Problem(403, message);
}
export async function audit(ctx: Context, action: string, subject: string) {
  await ctx.db.query('INSERT INTO activity(workspace_id,actor_id,action,subject_id) VALUES ($1,$2,$3,$4)',
    [ctx.workspace.id, requireUser(ctx).id, action, subject]);
}
export function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path.join('.');
    // Our own rules are written for people. The library's default wording is not.
    if (/^(Invalid|Too |Unrecognized|Expected)/.test(issue.message)) throw new Problem(400, field ? `Check the ${field.replace(/[._]/g,' ')} and try again.` : 'Check what you entered and try again.');
    throw new Problem(400, issue.message);
  }
  return parsed.data;
}
export async function readBody(req: Request, limit = 32768): Promise<unknown> {
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new Problem(415, 'Send a JSON request.');
  if (Number(req.headers.get('content-length')) > limit) throw new Problem(413, 'This request is too large.');
  const reader = req.body?.getReader();
  if (!reader) throw new Problem(400, 'Request body is missing.');
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Problem(413, 'This request is too large.');
    }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Problem(400, 'Request body is not valid JSON.'); }
}
