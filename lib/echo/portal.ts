import { cache } from 'react';
import { absent, one, transaction, type Context } from './db';
import { emailPreference } from './feedback-email';
import { boards, detail, listPosts } from './feedback-read';
import { archive, comment, createPost, feedbackPreference, file } from './feedback-write';
import { mailEnabled } from './mail';
import { notices, releases } from './workspace';

export type Company = { slug: string; name: string; /** Address of its image, if one is set. */ logo?: string | null };

/** The company a public page belongs to, for its header and browser title. */
export const company = cache(async (workspace: string) =>
  await transaction(false, db => one<Company>(db, `
    SELECT slug,name,'/api/portal/' || slug || '/logo?v=' || left(md5(logo),12) AS logo FROM workspaces WHERE slug=$1`, [workspace])) ?? null);

// Everything the public page can ask for. Team resources have no route here.
export async function readPortal(ctx: Context, parts: string[], query: URLSearchParams): Promise<object> {
  const [resource, id, ...rest] = parts;
  if (rest.length) throw absent();
  if (!resource) {
    return { workspace: { slug: ctx.workspace.slug, name: ctx.workspace.name }, viewer: ctx.viewer, boards: await boards(ctx), email: mailEnabled(), withoutPassword: Boolean(ctx.viewer && ctx.emailOnly) };
  }
  query.delete('staff');
  if (resource === 'posts') return id ? detail(ctx, id, false, query) : listPosts(ctx, query);
  if (resource === 'releases') return releases(ctx, id, false);
  if (resource === 'files' && id) return file(ctx, id, false);
  if (id) throw absent();
  if (resource === 'roadmap') return listPosts(ctx, query, 'roadmap');
  if (resource === 'notices') return notices(ctx);
  if (resource === 'email-preference') return emailPreference(ctx);
  throw absent();
}

export async function writePortal(ctx: Context, method: string, parts: string[], value: unknown): Promise<object | undefined> {
  const [resource, id, action, child, ...rest] = parts;
  if (rest.length) throw absent();
  if (method === 'DELETE') {
    if (resource === 'files' && id && !action) return file(ctx, id, true);
    throw absent();
  }
  if (resource === 'posts') {
    if (!id) return createPost(ctx, value);
    if (action === 'comments') return comment(ctx, id, child, value);
    if (child) throw absent();
    if (action === 'vote' || action === 'follow') return feedbackPreference(ctx, id, action, value);
    if (action === 'archive') return archive(ctx, id, value);
  }
  if (action) throw absent();
  if (resource === 'notices' && id) return notices(ctx, id);
  if (resource === 'email-preference' && !id) return emailPreference(ctx, value);
  throw absent();
}
