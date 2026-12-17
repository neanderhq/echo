import { z } from 'zod';
import { absent, conflict, insist, one, Problem, requireUser, uuid, validate, word, type Context } from './db';
import { boardAccess, postRecord, visibility } from './feedback-read';
import { manager, pageSize, staff } from './model';
import type { EvidenceSource } from './candidate-model';

const evidenceLink = z.object({ kind: z.enum(['submission', 'support']), id: uuid, linked: z.boolean() });
const observation = z.object({
  id: uuid,
  channel: word('Source channel', 60),
  summary: word('Summary', 800),
  sourceReference: word('Source reference', 160, 0).default(''),
});
const search = z.object({
  q: word('Search', 120, 0).default(''),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
const supportColumns = `o.id, 'support' AS kind,o.summary AS title,o.channel,a.name AS author,
  o.created_at AS "createdAt",o.source_reference AS "sourceReference"`;

export async function candidateEvidence(ctx: Context, id: string) {
  insist(staff(requireUser(ctx).role), 'Staff access is required.');
  const candidate = await postRecord(ctx, id, true);
  if (candidate.merged_into) throw absent();
  const sources = (await ctx.db.query<EvidenceSource>(`
    SELECT p.id,'submission' AS kind,p.title,'Board · ' || b.name AS channel,a.name AS author,
      p.created_at AS "createdAt",NULL AS "sourceReference"
    FROM candidate_evidence e JOIN posts p ON p.id=e.submission_id
    JOIN boards b ON b.id=p.board_id JOIN accounts a ON a.id=p.author_id
    WHERE b.workspace_id=$1 AND ${boardAccess} AND e.workspace_id=$1 AND e.candidate_id=$4
    UNION ALL
    SELECT ${supportColumns}
    FROM candidate_evidence e JOIN support_observations o ON o.workspace_id=e.workspace_id AND o.id=e.observation_id
    JOIN boards b ON b.id=o.board_id JOIN accounts a ON a.id=o.author_id
    WHERE b.workspace_id=$1 AND ${boardAccess} AND e.workspace_id=$1 AND e.candidate_id=$4
    ORDER BY "createdAt",kind,id
  `, [...visibility(ctx), candidate.id])).rows;
  return { sources };
}

export async function supportObservations(ctx: Context, params: URLSearchParams) {
  insist(manager(requireUser(ctx).role));
  const { q, page } = validate(search, Object.fromEntries(params));
  const args = [...visibility(ctx), q];
  const from = `FROM support_observations o JOIN boards b ON b.id=o.board_id JOIN accounts a ON a.id=o.author_id
    WHERE o.workspace_id=$1 AND b.workspace_id=$1 AND ${boardAccess}
      AND (strpos(lower(o.summary),lower($4))>0 OR strpos(lower(o.channel),lower($4))>0
        OR strpos(lower(coalesce(o.source_reference,'')),lower($4))>0)`;
  const total = await one<{ total: number }>(ctx.db, 'SELECT count(*)::int AS total ' + from, args);
  const sources = (await ctx.db.query<EvidenceSource>(`
    SELECT ${supportColumns} ${from} ORDER BY o.created_at DESC,o.id LIMIT $5 OFFSET $6
  `, [...args, pageSize, (page - 1) * pageSize])).rows;
  return { sources, total: total?.total ?? 0, page, pageSize };
}

async function setLink(ctx: Context, candidateId: string, kind: EvidenceSource['kind'], sourceId: string, linked: boolean) {
  const column = kind === 'submission' ? 'submission_id' : 'observation_id';
  const args = [ctx.workspace.id, candidateId, sourceId];
  if (!linked) {
    await ctx.db.query(`DELETE FROM candidate_evidence WHERE workspace_id=$1 AND candidate_id=$2 AND ${column}=$3`, args);
    return { linked };
  }
  const exists = await one(ctx.db, `SELECT 1 FROM candidate_evidence WHERE workspace_id=$1 AND candidate_id=$2 AND ${column}=$3`, args);
  if (!exists) {
    const count = await one<{ total: number }>(ctx.db,
      'SELECT count(*)::int AS total FROM candidate_evidence WHERE workspace_id=$1 AND candidate_id=$2', args.slice(0, 2));
    if ((count?.total ?? 0) >= 50) throw new Problem(422, 'A feature candidate can have up to 50 linked sources.');
    await ctx.db.query(`INSERT INTO candidate_evidence(workspace_id,candidate_id,${column}) VALUES ($1,$2,$3)`, args);
  }
  return { linked };
}

async function activeCandidate(ctx: Context, id: string) {
  insist(manager(requireUser(ctx).role));
  const candidate = await postRecord(ctx, id);
  if (candidate.merged_into) throw absent();
  return candidate;
}

export async function linkEvidence(ctx: Context, candidateId: string, body: unknown) {
  const candidate = await activeCandidate(ctx, candidateId);
  const input = validate(evidenceLink, body);
  if (input.kind === 'submission') {
    await postRecord(ctx, input.id, true);
    if (input.id === candidate.id) throw new Problem(400, 'Choose a different submission.');
  } else if (!await one(ctx.db, `
    SELECT 1 FROM support_observations o JOIN boards b ON b.id=o.board_id
    WHERE o.workspace_id=$1 AND b.workspace_id=$1 AND ${boardAccess} AND o.id=$4
  `, [...visibility(ctx), input.id])) throw absent();
  return setLink(ctx, candidate.id, input.kind, input.id, input.linked);
}

export async function captureSupport(ctx: Context, candidateId: string, body: unknown) {
  const candidate = await activeCandidate(ctx, candidateId);
  const input = validate(observation, body);
  const actor = requireUser(ctx);
  const prior = await one<{ matches: boolean }>(ctx.db, `
    SELECT (board_id=$3 AND author_id=$4 AND channel=$5 AND summary=$6
      AND source_reference IS NOT DISTINCT FROM $7) AS matches
    FROM support_observations WHERE workspace_id=$1 AND id=$2
  `, [ctx.workspace.id, input.id, candidate.board_id, actor.id, input.channel, input.summary, input.sourceReference || null]);
  if (prior && !prior.matches) throw conflict();
  if (!prior) await ctx.db.query(`
    INSERT INTO support_observations(workspace_id,id,board_id,author_id,channel,summary,source_reference)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
  `, [ctx.workspace.id, input.id, candidate.board_id, actor.id, input.channel, input.summary, input.sourceReference || null]);
  return setLink(ctx, candidate.id, 'support', input.id, true);
}
