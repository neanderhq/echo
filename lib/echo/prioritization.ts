import { z } from 'zod';
import { absent, conflict, insist, one, Problem, requireUser, validate, version, word, type Context } from './db';
import { boardAccess, postRecord, visibility } from './feedback-read';
import { manager, pageSize, staff } from './model';
import { defaultPrioritization, type RankedCandidate, type PrioritizationSettings } from './candidate-model';

const inputs = z.object({
  q: word('Search', 120, 0).default(''),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
const impactValue = z.number().int().min(0).max(100);
const settingsInput = z.object({
  version,
  period: word('Reach period', 60),
  effortUnit: word('Effort unit', 60),
  impactScale: z.array(z.object({ value: impactValue, label: word('Impact label', 40) }))
    .min(2).max(10)
    .refine(scale => new Set(scale.map(level => level.value)).size === scale.length, 'Choose a distinct value for each impact level.'),
});
const scoreInput = z.object({
  version: version.nullable(),
  settingsVersion: version,
  reach: z.number().int().nonnegative(),
  impact: impactValue,
  confidence: z.number().min(0).max(100),
  effort: z.number().positive(),
});

async function activeSettings(ctx: Context) {
  return await one<PrioritizationSettings>(ctx.db, `
    SELECT version,period,effort_unit AS "effortUnit",impact_scale AS "impactScale"
    FROM prioritization_settings WHERE workspace_id=$1 ORDER BY version DESC LIMIT 1
  `, [ctx.workspace.id]) ?? defaultPrioritization;
}

async function insertSettings(ctx: Context, settings: PrioritizationSettings) {
  await ctx.db.query(`
    INSERT INTO prioritization_settings(workspace_id,version,period,effort_unit,impact_scale)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING
  `, [ctx.workspace.id, settings.version, settings.period, settings.effortUnit, JSON.stringify(settings.impactScale)]);
}

export async function savePrioritizationSettings(ctx: Context, body: unknown) {
  insist(manager(requireUser(ctx).role));
  const next = validate(settingsInput, body);
  const previous = await activeSettings(ctx);
  if (next.version !== previous.version) throw conflict();
  next.impactScale.sort((left, right) => left.value - right.value);
  if (next.period === previous.period && next.effortUnit === previous.effortUnit &&
    next.impactScale.length === previous.impactScale.length && next.impactScale.every((level, index) =>
      level.value === previous.impactScale[index].value && level.label === previous.impactScale[index].label)) {
    return { settings: previous };
  }
  const settings = { ...next, version: previous.version + 1 };
  await insertSettings(ctx, settings);
  return { settings };
}

export async function saveCandidateScore(ctx: Context, id: string, body: unknown) {
  insist(manager(requireUser(ctx).role));
  const candidate = await postRecord(ctx, id);
  if (candidate.merged_into) throw absent();
  const score = validate(scoreInput, body);
  const settings = await activeSettings(ctx);
  if (settings.version !== score.settingsVersion) throw conflict();
  if (!settings.impactScale.some(level => level.value === score.impact)) {
    throw new Problem(400, 'Choose an impact level from the current scale.');
  }
  const prior = await one<{ version: number }>(ctx.db,
    'SELECT version FROM candidate_scores WHERE workspace_id=$1 AND post_id=$2', [ctx.workspace.id, candidate.id]);
  if (score.version !== (prior?.version ?? null)) throw conflict();
  await insertSettings(ctx, settings);
  await ctx.db.query(`
    INSERT INTO candidate_scores(post_id,workspace_id,settings_version,reach,impact,confidence,effort)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (post_id) DO UPDATE SET settings_version=excluded.settings_version, reach=excluded.reach,
      impact=excluded.impact, confidence=excluded.confidence, effort=excluded.effort, version=candidate_scores.version+1
  `, [candidate.id, ctx.workspace.id, settings.version, score.reach, score.impact, score.confidence, score.effort]);
  return { saved: true };
}

export async function candidateRanking(ctx: Context, params: URLSearchParams) {
  insist(staff(requireUser(ctx).role), 'Staff access is required.');
  const { q, page } = validate(inputs, Object.fromEntries(params));
  const settings = await activeSettings(ctx);
  const args = [...visibility(ctx), q];
  const where = `b.workspace_id=$1 AND ${boardAccess} AND NOT p.archived AND NOT b.archived AND p.merged_into IS NULL`;
  const total = await one<{ total: number }>(ctx.db, `
    SELECT count(*)::int AS total FROM posts p JOIN boards b ON b.id=p.board_id
    WHERE ${where} AND strpos(lower(p.title),lower($4))>0
  `, args);
  const candidates = (await ctx.db.query<RankedCandidate>(`
    WITH visible AS (
      SELECT p.id,p.title,b.name AS board,s.version,s.settings_version,s.reach,s.impact,s.confidence,s.effort,
        config.period,config.effort_unit,config.impact_scale,
        s.reach * s.impact::numeric * (s.confidence * 0.01) / s.effort AS rice
      FROM posts p JOIN boards b ON p.board_id=b.id
      LEFT JOIN candidate_scores s ON s.post_id=p.id AND s.workspace_id=p.workspace_id
      LEFT JOIN prioritization_settings config ON config.workspace_id=s.workspace_id AND config.version=s.settings_version
      WHERE ${where}
    ), ranked AS (
      SELECT *, CASE WHEN settings_version=$5 THEN
        row_number() OVER (PARTITION BY settings_version ORDER BY rice DESC,lower(title),id)::int
      END AS rank FROM visible
    )
    SELECT id,title,board,rank,CASE WHEN version IS NOT NULL THEN jsonb_build_object(
      'version',version,'reach',reach,'impact',impact,'confidence',confidence,'effort',effort,'rice',trim_scale(rice)::text,
      'settings',jsonb_build_object('version',settings_version,'period',period,'effortUnit',effort_unit,'impactScale',impact_scale)
    ) END AS score FROM ranked
    WHERE strpos(lower(title),lower($4))>0
    ORDER BY rank NULLS LAST,settings_version DESC NULLS LAST,lower(title),id LIMIT $6 OFFSET $7
  `, [...args, settings.version, pageSize, (page - 1) * pageSize])).rows;
  return { settings, candidates, total: total?.total ?? 0, page, pageSize };
}
