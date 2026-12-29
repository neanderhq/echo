import { z } from 'zod';
import { absent, audit, insist, one, Problem, requireUser, transaction, validate, type Context } from './db';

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
