import { z } from 'zod';
import { absent, one, Problem, validate, uuid, type Context } from './db';
import { feedbackViews, manager, pageSize, priorities, roadmapStatuses, staff, statuses, type Board, type Post, type Comment, type Attachment, type FeedbackView, type RoadmapCard, type RoadmapPage, type Status } from './model';

// $3 is what this request may read: every board, public boards plus individual grants, or public boards only.
// An archived board is closed to customers, with everything on it.
export const boardAccess = `($3='staff' OR (NOT b.archived AND (b.audience='public' OR
  ($3='granted' AND b.audience='custom' AND EXISTS(SELECT 1 FROM board_grants g WHERE g.board_id=b.id AND g.account_id=$2)))))`;
export const visibility = (ctx: Context) => [ctx.workspace.id,ctx.viewer?.id ?? null,ctx.access ?? (staff(ctx.viewer?.role)?'staff':'granted')];

export async function getBoard(ctx: Context, id: string) {
  const b = await one<Board>(ctx.db, `
    SELECT b.* FROM boards b WHERE b.workspace_id=$1 AND ${boardAccess} AND b.id=$4
  `, [...visibility(ctx),validate(uuid,id)]);
  if (!b) throw absent();
  return b;
}
/** A board that still takes posts. */
export async function openBoard(ctx: Context, id: string) {
  const board = await getBoard(ctx,id);
  if (board.archived) throw new Problem(409,'This board is archived. Choose another one.');
  return board;
}
export async function boards(ctx: Context) {
  return (await ctx.db.query<Board>(`
    SELECT b.*,
    (SELECT count(*)::int FROM posts p WHERE p.board_id=b.id AND NOT p.archived AND p.merged_into IS NULL) AS total,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name)||CASE WHEN $3='staff' THEN jsonb_build_object('posts',(SELECT count(*) FROM posts p WHERE p.category_id=c.id)) ELSE '{}' END ORDER BY c.name) FROM categories c WHERE c.board_id=b.id),'[]') AS categories
    FROM boards b WHERE b.workspace_id=$1 AND ${boardAccess} ORDER BY b.archived,b.position,b.name
  `, visibility(ctx))).rows;
}
const orderBy = {
  newest: 'p.created_at DESC,p.id',
  top: 'votes DESC,p.created_at DESC,p.id',
  trending: '((vote_info.votes*3+discussion.comments*2)/power(1+greatest(extract(epoch FROM (now()-p.created_at))/86400,0),0.45)) DESC,p.created_at DESC,p.id',
};
const search = z.object({
  q: z.string().trim().max(120).refine(v=>!v.includes('\0')).default(''),
  board: uuid.optional(),
  category: uuid.optional(),
  status: z.string().transform(value=>value.split(',')).pipe(z.array(z.enum(statuses)).max(statuses.length)).optional(),
  sort: z.enum(['newest','top','trending']).default('trending'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  archived: z.enum(['0','1']).default('0'),
  show: z.enum(feedbackViews).optional(),
  owner: z.union([uuid,z.literal('none')]).optional(),
  tag: z.string().trim().min(1).max(30).optional(),
  priority: z.enum(priorities).optional(),
  similar: z.literal('1').optional(),
});
// Words that say nothing about what an idea is about.
const commonWords = new Set(['about','able','added','adding','also','allow','could','from','have','into','like','make','more','need','needs','other','please','should','some','support','that','their','them','there','this','want','when','where','which','will','with','would','your']);
export function topicWords(title: string) {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words)].filter(word => !commonWords.has(word) && !['add','and','can','for','the','you','are','not'].includes(word)).slice(0,12);
}
const sharedWords = "(SELECT count(*) FROM unnest(string_to_array($8,' ')) word WHERE strpos(lower(p.title),word)>0)";
// Views of the team inbox. A post waits for a reply while its newest public message is a customer's.
const active = "p.status NOT IN ('complete','closed')";
const showing = {
  new: " AND p.created_at>now()-interval '7 days'",
  active: ` AND ${active}`,
  reply: ` AND ${active} AND (
    SELECT latest.role FROM (
      SELECT m.role,p.created_at,p.id FROM memberships m WHERE m.workspace_id=p.workspace_id AND m.account_id=p.author_id
      UNION ALL
      SELECT m.role,co.created_at,co.id FROM comments co JOIN posts related ON related.id=co.post_id
        JOIN memberships m ON m.workspace_id=p.workspace_id AND m.account_id=co.author_id
      WHERE (related.id=p.id OR related.merged_into=p.id) AND NOT co.internal AND co.removed_at IS NULL
    ) latest ORDER BY latest.created_at DESC,latest.id LIMIT 1
  )='customer'`,
};
export const effectiveVotes = `
      SELECT DISTINCT v.account_id FROM votes v JOIN posts related ON related.id=v.post_id
      WHERE (related.id=p.id OR related.merged_into=p.id)
        AND NOT EXISTS(SELECT 1 FROM merge_ballots mv WHERE mv.post_id=p.id AND mv.account_id=v.account_id)
      UNION
      SELECT mv.account_id FROM merge_ballots mv WHERE mv.post_id=p.id AND mv.voted`;
const projection = `
  SELECT p.id,p.board_id,b.name AS board,b.slug AS board_slug,p.title,p.body,p.category_id,c.name AS category,
  p.status,p.created_at,p.status_at,a.name AS author,p.author_id,p.version,vote_info.votes,vote_info.voted,
  discussion.comments,EXISTS(SELECT 1 FROM follows f WHERE f.post_id=p.id AND f.account_id=$2) AS following`;
const voteJoin = `
  CROSS JOIN LATERAL (
    WITH effective_votes AS (
      ${effectiveVotes}
    )
    SELECT count(*)::int votes, coalesce(bool_or(account_id=$2),false) voted FROM effective_votes
  ) vote_info`;
const joins = `
  FROM posts p JOIN boards b ON b.id=p.board_id JOIN accounts a ON a.id=p.author_id
  LEFT JOIN accounts owner ON owner.id=p.owner_id LEFT JOIN categories c ON c.id=p.category_id
  ${voteJoin}
  CROSS JOIN LATERAL (
    SELECT count(*)::int comments FROM comments co JOIN posts related ON co.post_id=related.id
    WHERE (related.id=p.id OR related.merged_into=p.id) AND NOT co.internal AND co.removed_at IS NULL
  ) discussion`;
const privateFields = ', (p.archived OR b.archived) AS archived,b.archived AS board_archived,p.owner_id,owner.name AS owner,p.priority,p.tags';

type PostListMode = 'portal' | 'staff' | 'export' | 'release-options';
export function listPosts(ctx: Context, params: URLSearchParams, mode: 'roadmap'): Promise<RoadmapPage>;
export function listPosts(ctx: Context, params: URLSearchParams, mode?: PostListMode): Promise<{posts:Post[];total:number;page:number;pageSize:number}>;
export async function listPosts(ctx: Context, params: URLSearchParams, mode: PostListMode | 'roadmap' = 'portal') {
  const input = validate(search,Object.fromEntries(params));
  const staffView = mode === 'staff' || mode === 'export';
  if (staffView && !staff(ctx.viewer?.role)) throw new Problem(403,'Staff access is required.');
  if (input.archived === '1' && !staffView) throw new Problem(400,'Archive filtering is available in the staff workspace.');
  if ((input.show || input.owner || input.tag || input.priority) && !staffView) throw new Problem(400,'This view is available in the team app.');
  if (input.board) await getBoard(ctx,input.board);
  if (input.category) {
    const category = await one<{ board_id: string }>(ctx.db, `
      SELECT c.board_id FROM categories c JOIN boards b ON b.id=c.board_id
      WHERE b.workspace_id=$1 AND ${boardAccess} AND c.id=$4
    `, [...visibility(ctx),input.category]);
    if (!category || input.board && input.board !== category.board_id) throw new Problem(400,'Select a category on an accessible board.');
  }
  const similar = input.similar && topicWords(input.q).join(' ');
  const where = ` WHERE b.workspace_id=$1 AND ${boardAccess} AND (p.archived OR b.archived)=$4 AND p.merged_into IS NULL
    AND ($5::uuid IS NULL OR p.board_id=$5) AND ($6::uuid IS NULL OR p.category_id=$6)
    AND ($7::text[] IS NULL OR p.status=ANY($7))
    AND ($9::text IS NULL OR coalesce(p.owner_id::text,'none')=$9) AND ($10::text IS NULL OR $10=ANY(p.tags)) AND ($11::text IS NULL OR p.priority=$11)
    AND ` + (similar ? sharedWords+'>0' : "($8='' OR strpos(lower(p.title),lower($8))>0 OR strpos(lower(p.body),lower($8))>0)") +
    (mode === 'release-options' ? " AND b.audience='public' AND NOT b.archived" : '') + (input.show ? showing[input.show] : '');
  const args = [...visibility(ctx),input.archived==='1',input.board??null,input.category??null,input.status??null,similar||input.q,input.owner??null,input.tag??null,input.priority??null];
  if (mode === 'roadmap') {
    const roadmapArgs = [...args,roadmapStatuses];
    const totals = (await ctx.db.query<{status:Status;total:number}>(`
      SELECT p.status,count(*)::int total FROM posts p JOIN boards b ON b.id=p.board_id
      ${where} AND p.status=ANY($12::text[]) GROUP BY p.status
    `, roadmapArgs)).rows;
    const posts = (await ctx.db.query<RoadmapCard>(`
      SELECT p.id,p.title,p.board,p.status,vote_info.votes,vote_info.voted
      FROM unnest($12::text[]) AS column_status(status)
      CROSS JOIN LATERAL (
        SELECT p.id,p.title,b.name AS board,p.status,p.status_at FROM posts p JOIN boards b ON b.id=p.board_id
        ${where} AND p.status=column_status.status
        ORDER BY p.status_at DESC,p.id LIMIT $13 OFFSET $14
      ) p
      ${voteJoin}
      ORDER BY p.status_at DESC,p.id
    `, [...roadmapArgs,pageSize,(input.page-1)*pageSize])).rows;
    return { posts,total:totals.reduce((sum,row)=>sum+row.total,0),page:input.page,pageSize,
      statusTotals:Object.fromEntries(totals.map(row=>[row.status,row.total])) };
  }
  const total = await one<{ total: number }>(ctx.db, `
    SELECT count(*)::int total FROM posts p JOIN boards b ON b.id=p.board_id ${where}
  `, args);
  if (mode === 'export' && (total?.total ?? 0) > 25000) throw new Problem(422,'Narrow your filters to 25,000 rows or fewer before exporting.');
  const page = mode !== 'export';
  const rows = (await ctx.db.query<Post>(projection+(staffView?privateFields:'')+joins+where+` ORDER BY ${similar?sharedWords+' DESC,':''}${orderBy[input.sort]}`+
    (page?' LIMIT $12 OFFSET $13':''),
    page?[...args,pageSize,(input.page-1)*pageSize]:args)).rows;
  return { posts:rows,total:total?.total??0,page:input.page,pageSize };
}

/** Internal tags in use, for the team's filters. */
export async function tags(ctx: Context) {
  if (!staff(ctx.viewer?.role)) throw new Problem(403,'Staff access is required.');
  return (await ctx.db.query<{tag:string}>(`
    SELECT DISTINCT unnest(p.tags) AS tag FROM posts p WHERE p.workspace_id=$1 AND p.merged_into IS NULL ORDER BY tag LIMIT 200
  `,[ctx.workspace.id])).rows.map(row=>row.tag);
}
export async function dashboard(ctx: Context) {
  if (!staff(ctx.viewer?.role)) throw new Problem(403,'Staff access is required.');
  const view = async (show: FeedbackView, sort: string) => {
    const {posts,total} = await listPosts(ctx,new URLSearchParams({show,sort}),'staff');
    return {posts:posts.slice(0,5),total};
  };
  return {reply:await view('reply','newest'),recent:await view('new','newest'),top:await view('active','top')};
}

export type PostRecord = {
  id:string; board_id:string; author_id:string; category_id:string|null; archived:boolean; merged_into:string|null;
  version:number; status:Post['status']; owner_id:string|null;
};
export async function postRecord(ctx: Context, id: string, includeArchived = false) {
  const row = await one<PostRecord>(ctx.db, `
    SELECT p.id,p.board_id,p.author_id,p.category_id,(p.archived OR b.archived) AS archived,p.merged_into,p.version,p.status,p.owner_id
    FROM posts p JOIN boards b ON b.id=p.board_id
    WHERE b.workspace_id=$1 AND ${boardAccess} AND p.id=$4 AND ($5::boolean OR NOT (p.archived OR b.archived))
  `, [...visibility(ctx),validate(uuid,id),includeArchived]);
  if (!row) throw absent();
  return row;
}
export async function canonical(ctx: Context, id: string, includeArchived = false) {
  const requested = await postRecord(ctx,id,includeArchived);
  return requested.merged_into ? postRecord(ctx,requested.merged_into,includeArchived) : requested;
}
const detailCursors = z.object({ discussionAfter:uuid.optional(), attachmentsAfter:uuid.optional() });
const discussionLimit = 12, attachmentLimit = 8;

function detailPage<T extends {id:string}>(rows: T[], limit: number, bytes: number) {
  let count=0;
  for(const row of rows.slice(0,limit)) {
    bytes-=Buffer.byteLength(JSON.stringify(row))+1;
    if(bytes<0) break;
    count++;
  }
  if(rows.length && !count) throw new Problem(422,'An item is too large to include in this page.');
  return {rows:rows.slice(0,count),after:count<rows.length?rows[count-1].id:null};
}

export async function detail(ctx: Context, id: string, staffView: boolean, params = new URLSearchParams()) {
  if (staffView && !staff(ctx.viewer?.role)) throw new Problem(403,'Staff access is required.');
  const row = await canonical(ctx,id,staffView);
  const cursors=validate(detailCursors,Object.fromEntries(params));
  const continuation=Boolean(cursors.discussionAfter || cursors.attachmentsAfter);
  const scopedPosts=`(p.id=$1 OR p.merged_into=$1) AND ($2::boolean OR NOT p.archived)`;
  // A removed comment stays as an empty place only while someone's reply hangs from it.
  const shown=`(c.removed_at IS NULL OR EXISTS(SELECT 1 FROM comments answer WHERE answer.parent_id=c.id AND answer.removed_at IS NULL))`;
  // Keep the serialized lists within 64 KiB combined, with smaller row limits for short entries.
  const comments = !continuation || cursors.discussionAfter ? (await ctx.db.query<Comment>(`
    WITH visible_comments AS NOT MATERIALIZED (
      SELECT c.id,c.post_id,c.author_id,a.name author,c.body,c.parent_id,c.created_at,c.edited_at,c.version,c.internal,
        COALESCE(parent.created_at,c.created_at) thread_at,COALESCE(parent.id,c.id) thread_id,
        (parent.id IS NOT NULL) is_reply,(c.removed_at IS NOT NULL) removed
      FROM comments c JOIN accounts a ON a.id=c.author_id JOIN posts p ON p.id=c.post_id
      LEFT JOIN comments parent ON parent.id=c.parent_id AND parent.post_id=c.post_id AND parent.internal=c.internal
      WHERE ${scopedPosts} AND ($2::boolean OR NOT c.internal) AND ${shown}
    )
    SELECT c.id,c.post_id,c.author_id,CASE WHEN c.removed THEN '' ELSE c.author END author,c.body,c.parent_id,c.created_at,c.edited_at,c.version,c.removed
      ${staffView?',c.internal':''}
    FROM visible_comments c
    LEFT JOIN visible_comments anchor ON anchor.id=$3
    WHERE $3::uuid IS NULL OR (c.thread_at,c.thread_id,c.is_reply,c.created_at,c.id) >
      (anchor.thread_at,anchor.thread_id,anchor.is_reply,anchor.created_at,anchor.id)
    ORDER BY c.thread_at,c.thread_id,c.is_reply,c.created_at,c.id LIMIT $4
  `,[row.id,staffView,cursors.discussionAfter??null,discussionLimit+1])).rows : [];
  if(cursors.discussionAfter && !comments.length && !await one(ctx.db,`
    SELECT c.id FROM comments c JOIN accounts a ON a.id=c.author_id JOIN posts p ON p.id=c.post_id
    WHERE ${scopedPosts} AND ($2::boolean OR NOT c.internal) AND ${shown} AND c.id=$3
  `,[row.id,staffView,cursors.discussionAfter])) throw new Problem(409,'The discussion changed. Reload the first page.');
  const discussion = detailPage(comments,discussionLimit,48*1024-1);
  const files = !continuation || cursors.attachmentsAfter ? (await ctx.db.query<Attachment>(`
    WITH visible_files AS NOT MATERIALIZED (
      SELECT f.id,f.name,f.mime,f.author_id,octet_length(f.bytes) size
      FROM attachments f JOIN posts p ON p.id=f.post_id WHERE ${scopedPosts}
    )
    SELECT f.* FROM visible_files f LEFT JOIN visible_files anchor ON anchor.id=$3
    WHERE $3::uuid IS NULL OR (f.name,f.id) > (anchor.name,anchor.id)
    ORDER BY f.name,f.id LIMIT $4
  `,[row.id,staffView,cursors.attachmentsAfter??null,attachmentLimit+1])).rows : [];
  if(cursors.attachmentsAfter && !files.length && !await one(ctx.db,`
    SELECT f.id FROM attachments f JOIN posts p ON p.id=f.post_id WHERE ${scopedPosts} AND f.id=$3
  `,[row.id,staffView,cursors.attachmentsAfter])) throw new Problem(409,'The attachments changed. Reload the first page.');
  const attachments = detailPage(files,attachmentLimit,16*1024-1);
  const pages={discussion:discussion.rows,attachments:attachments.rows,
    discussionAfter:discussion.after,attachmentsAfter:attachments.after};
  if(continuation) return pages;
  const query = projection+(staffView?privateFields:'')+joins+
    ` WHERE b.workspace_id=$1 AND ${boardAccess} AND p.id=$4`;
  const post = await one<Post>(ctx.db,query,[...visibility(ctx),row.id]);
  const merged = staffView ? (await ctx.db.query<{id:string;title:string;version:number}>(
    'SELECT id,title,version FROM posts WHERE merged_into=$1 ORDER BY title,id',[row.id])).rows : [];
  const engagement = ctx.viewer?.id === row.author_id && !staffView ? await one<{in_use:boolean}>(ctx.db,`
    SELECT EXISTS(SELECT 1 FROM votes WHERE post_id=$1 AND account_id<>$2)
      OR EXISTS(SELECT 1 FROM comments WHERE post_id=$1 AND NOT internal AND author_id<>$2 AND removed_at IS NULL)
      OR EXISTS(SELECT 1 FROM follows WHERE post_id=$1 AND account_id<>$2)
      OR EXISTS(SELECT 1 FROM posts WHERE merged_into=$1) AS in_use
  `,[row.id,row.author_id]) : undefined;
  return {post,...pages,merged,canArchive: Boolean(!staffView && ctx.viewer?.id===row.author_id && engagement && !engagement.in_use),
    canManage:manager(ctx.viewer?.role)};
}
export function csvCell(value: unknown) {
  let cell = String(value ?? '');
  if (/^[\s\u0000-\u0020]*[=+\-@]/u.test(cell) || /^[\t\r\n]/.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"','""') + '"';
}
