import { z } from 'zod';
import { audit, insist, one, Problem, requireUser, slug, transaction, validate, type Context } from './db';

const mostSites = 20;
const siteInput = z.object({ site: z.string().trim().min(1, 'Enter a website address.').max(253), allowed: z.boolean() }).strict();

/** One exact website: https, or http on the developer's own computer. Never a pattern, a path or a list. */
export function siteAddress(value: string) {
  const wrong = new Problem(400, 'Enter one website address, for example https://www.example.com.');
  if (/[\s*;,'"\\]/.test(value)) throw wrong;
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value); } catch { throw wrong; }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === 'https:' || (url.protocol === 'http:' && local)) || !(local || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname))) throw wrong;
  return url.origin;
}
/** The rule a browser follows for who may show a page inside theirs. */
export const framePolicy = (sites: string[]) => 'frame-ancestors ' + (sites.length ? sites.join(' ') : "'none'");

export async function embedPolicy(workspace: string) {
  if (!slug.safeParse(workspace).success) return framePolicy([]);
  return framePolicy((await transaction(false, db => one<{ embed_sites: string[] }>(db, 'SELECT embed_sites FROM workspaces WHERE slug=$1', [workspace])))?.embed_sites ?? []);
}

async function sites(ctx: Context) {
  return (await one<{ embed_sites: string[] }>(ctx.db, 'SELECT embed_sites FROM workspaces WHERE id=$1', [ctx.workspace.id]))!.embed_sites;
}
export async function embedSites(ctx: Context) {
  insist(requireUser(ctx).role === 'admin');
  return { sites: await sites(ctx) };
}
export async function saveEmbedSite(ctx: Context, value: unknown) {
  insist(requireUser(ctx).role === 'admin');
  const input = validate(siteInput, value), site = siteAddress(input.site), before = await sites(ctx);
  if (before.includes(site) === input.allowed) return { sites: before };
  const after = input.allowed ? [...before, site] : before.filter(item => item !== site);
  if (after.length > mostSites) throw new Problem(409, `You can allow up to ${mostSites} websites.`);
  await ctx.db.query('UPDATE workspaces SET embed_sites=$2 WHERE id=$1', [ctx.workspace.id, after]);
  await audit(ctx, input.allowed ? 'Allowed a website to show feedback' : 'Stopped a website from showing feedback', ctx.workspace.id);
  return { sites: after };
}
