import { z } from 'zod';
import type { PoolClient } from 'pg';
import { absent, audit, insist, one, Problem, requireUser, transaction, validate, word, type Context } from './db';
import { mailConfig } from './mail';

const maxBytes = 200 * 1024;
const starts = { 'image/png': [137, 80, 78, 71, 13, 10, 26, 10], 'image/jpeg': [255, 216, 255] };
const logoInput = z.object({
  logo: z.object({ mime: z.enum(['image/png', 'image/jpeg']), data: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/) }).strict().nullable(),
}).strict();

/** The company logo on the public page. SVG is left out because it can carry scripts. */
export async function saveLogo(ctx: Context, value: unknown) {
  insist(requireUser(ctx).role === 'admin');
  const { logo } = validate(logoInput, value);
  const bytes = logo && Buffer.from(logo.data, 'base64');
  if (logo && bytes && (!bytes.length || bytes.length > maxBytes || !bytes.subarray(0, starts[logo.mime].length).equals(Buffer.from(starts[logo.mime])))) {
    throw new Problem(400, 'Choose a PNG or JPEG image up to 200 KB.');
  }
  await ctx.db.query('UPDATE workspaces SET logo=$2,logo_type=$3 WHERE id=$1', [ctx.workspace.id, bytes, logo?.mime ?? null]);
  await audit(ctx, logo ? 'Updated company logo' : 'Removed company logo', ctx.workspace.id);
  return { saved: true };
}

const companyInput = z.object({ name: word('Company name', 80, 2) }).strict();
/** The name customers see on the public page, in the pop-up and in emails. The address of the page stays. */
export async function saveCompany(ctx: Context, value: unknown) {
  insist(requireUser(ctx).role === 'admin');
  const { name } = validate(companyInput, value);
  if (name === ctx.workspace.name) return { saved: true };
  await ctx.db.query('UPDATE workspaces SET name=$2 WHERE id=$1', [ctx.workspace.id, name]);
  await audit(ctx, `Renamed the company from ${ctx.workspace.name} to ${name}`, ctx.workspace.id);
  return { saved: true };
}

/** How the company signs an email. */
export async function emailBrand(db: PoolClient, slug: string) {
  const found = await one<{ name: string; logo: string | null }>(db, "SELECT name,'/api/portal/' || slug || '/logo?v=' || left(md5(logo),12) AS logo FROM workspaces WHERE slug=$1", [slug]);
  if (!found) throw absent();
  return { name: found.name, logo: found.logo ? new URL(found.logo, mailConfig().origin).href : undefined };
}

export async function logoAddress(ctx: Context) {
  return (await one<{ logo: string | null }>(ctx.db, "SELECT '/api/portal/' || slug || '/logo?v=' || left(md5(logo),12) AS logo FROM workspaces WHERE id=$1", [ctx.workspace.id]))?.logo ?? null;
}

export async function logoFile(workspace: string) {
  const found = await transaction(false, db => one<{ logo: Buffer | null; logo_type: string }>(db, 'SELECT logo,logo_type FROM workspaces WHERE slug=$1', [workspace]));
  if (!found?.logo) throw absent();
  return new Response(Uint8Array.from(found.logo), { headers: {
    'Content-Type': found.logo_type, 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
  } });
}
