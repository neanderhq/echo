import { createHash } from 'node:crypto';
import { z } from 'zod';
import { absent,audit,current,insist,one,Problem,requireUser,uuid,validate,version,word,type Context } from './db';
import { canonical,getBoard,openBoard,postRecord,type PostRecord } from './feedback-read';
import { alertTeam,countStatusEmailRecipients,enqueueFeedbackEmail } from './feedback-email';
import { priorities,staff,manager,statuses,type VisitorAction } from './model';

async function categoryOn(ctx: Context, board: string, category: string | null) {
  if (category && !await one(ctx.db,'SELECT 1 FROM categories WHERE board_id=$1 AND id=$2',[board,category])) {
    throw new Problem(400,'Choose a category from this board.');
  }
}
type Event = 'status'|'comment'|'assignment'|'post';
async function notify(ctx: Context, post: string, event: Event, recipient: string | null = null) {
  // Workspace writes serialize this replacement with merges and Mark read.
  // A fresh ID keeps acknowledgments for the superseded notice harmless.
  const recipients = `
    WITH recipients AS (
      SELECT m.account_id
      FROM posts original JOIN posts p ON p.id=coalesce(original.merged_into,original.id)
      JOIN boards b ON b.id=p.board_id
      JOIN memberships m ON m.workspace_id=p.workspace_id
      WHERE original.id=$2 AND p.workspace_id=$1 AND m.active AND m.account_id<>$3
        AND (b.audience='public' OR m.role<>'customer' OR
            (b.audience='custom' AND EXISTS(SELECT 1 FROM board_grants g WHERE g.board_id=b.id AND g.account_id=m.account_id)))
        AND CASE WHEN $4='assignment' THEN m.account_id=$5 WHEN $4='post' THEN m.role<>'customer'
          ELSE EXISTS(SELECT 1 FROM follows f JOIN posts related ON related.id=f.post_id
            WHERE (related.id=p.id OR related.merged_into=p.id) AND f.account_id=m.account_id) END
    )
  `;
  const params = [ctx.workspace.id,post,requireUser(ctx).id,event,recipient];
  if (event==='comment') {
    await ctx.db.query(`${recipients}
      DELETE FROM notifications
      WHERE workspace_id=$1 AND post_id=$2 AND event='comment' AND read_at IS NULL
        AND account_id IN (SELECT account_id FROM recipients)
    `,params);
  }
  await ctx.db.query(`${recipients}
    INSERT INTO notifications(workspace_id,account_id,post_id,event,created_at)
    SELECT $1,account_id,$2,$4,CASE WHEN $4='comment' THEN statement_timestamp() ELSE now() END
    FROM recipients
  `,params);
}
// Generous for a person and tight for a script. The team is not limited.
async function withinShare(ctx: Context, kind: 'posts'|'comments') {
  const user=requireUser(ctx);
  if (user.role!=='customer') return;
  const used=kind==='posts' ?
    await one<{total:number}>(ctx.db,"SELECT count(*)::int total FROM posts WHERE workspace_id=$1 AND author_id=$2 AND created_at>now()-interval '1 day'",[ctx.workspace.id,user.id]) :
    await one<{total:number}>(ctx.db,`SELECT count(*)::int total FROM comments c JOIN posts p ON p.id=c.post_id
      WHERE p.workspace_id=$1 AND c.author_id=$2 AND c.created_at>now()-interval '1 hour'`,[ctx.workspace.id,user.id]);
  if ((used?.total??0)<shares[kind]) return;
  throw new Problem(429,kind==='posts' ?
    `Thank you! You have shared ${shares.posts} ideas today. Come back tomorrow to share more.` :
    'You have added a lot of comments in the last hour. Take a short break and try again.');
}
const shares = {posts:20,comments:30};
const createPostInput = z.object({
  board:uuid, title:word('Title',120,4), body:word('Details',6000,10),
  category:uuid.nullable(), key:uuid,
}).strict();
export async function createPost(ctx: Context, value: unknown) {
  const user=requireUser(ctx), input=validate(createPostInput,value);
  await openBoard(ctx,input.board);
  const fingerprint=createHash('sha256').update(JSON.stringify([input.board,input.title,input.body,input.category])).digest('hex');
  const prior=await one<{post_id:string;fingerprint:string}>(ctx.db,
    'SELECT post_id,fingerprint FROM post_requests WHERE workspace_id=$1 AND account_id=$2 AND request_key=$3',[ctx.workspace.id,user.id,input.key]);
  if (prior) {
    if (prior.fingerprint!==fingerprint) throw new Problem(409,'This submission key was already used for different feedback.');
    return {id:prior.post_id,replayed:true};
  }
  await withinShare(ctx,'posts');
  await categoryOn(ctx,input.board,input.category);
  const post=await one<{id:string}>(ctx.db,`
    INSERT INTO posts(workspace_id,board_id,author_id,category_id,title,body) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id
  `,[ctx.workspace.id,input.board,user.id,input.category,input.title,input.body]);
  if (!post) throw new Error('Post insert returned no record.');
  await ctx.db.query('INSERT INTO votes VALUES($1,$2)',[post.id,user.id]);
  await ctx.db.query('INSERT INTO follows VALUES($1,$2)',[post.id,user.id]);
  await ctx.db.query('INSERT INTO post_requests VALUES($1,$2,$3,$4,$5)',[ctx.workspace.id,user.id,input.key,fingerprint,post.id]);
  if (staff(user.role)) await audit(ctx,'Created feedback',post.id);
  if (user.role!=='customer') return {id:post.id,replayed:false};
  await notify(ctx,post.id,'post');
  return {id:post.id,replayed:false,alertsQueued:await alertTeam(ctx,post.id,'post','new')};
}
const desired = z.object({active:z.boolean()}).strict();
export async function feedbackPreference(ctx: Context,id:string,kind:'vote'|'follow',value:unknown) {
  const user=requireUser(ctx), post=await canonical(ctx,id), input=validate(desired,value);
  if (kind==='follow') {
    if (input.active) await ctx.db.query('INSERT INTO follows VALUES($1,$2) ON CONFLICT DO NOTHING',[post.id,user.id]);
    else await ctx.db.query('DELETE FROM follows WHERE post_id=$1 AND account_id=$2',[post.id,user.id]);
    return {active:input.active};
  }
  // The customer decided for themselves, so a vote the team added is theirs from now on.
  await ctx.db.query('DELETE FROM customer_votes WHERE account_id=$2 AND post_id IN (SELECT id FROM posts WHERE id=$1 OR merged_into=$1)',[post.id,user.id]);
  if (await one(ctx.db,'SELECT 1 FROM posts WHERE merged_into=$1 LIMIT 1',[post.id])) {
    await ctx.db.query(`INSERT INTO merge_ballots VALUES($1,$2,$3)
      ON CONFLICT(post_id,account_id) DO UPDATE SET voted=excluded.voted`,[post.id,user.id,input.active]);
  } else if (input.active) await ctx.db.query('INSERT INTO votes VALUES($1,$2) ON CONFLICT DO NOTHING',[post.id,user.id]);
  else await ctx.db.query('DELETE FROM votes WHERE post_id=$1 AND account_id=$2',[post.id,user.id]);
  return {active:input.active};
}
const addComment = z.object({body:word('Comment',3000),parent:uuid.nullable(),internal:z.boolean(),key:uuid.optional()}).strict();
export const visitorActionInput: z.ZodType<VisitorAction> = z.discriminatedUnion('kind',[
  z.object({kind:z.enum(['vote','follow']),post:uuid}).strict(),
  createPostInput.extend({kind:z.literal('post')}),
  z.object({kind:z.literal('comment'),post:uuid,body:word('Comment',3000),parent:uuid.nullable(),key:uuid}).strict(),
]);
const editComment = z.object({body:word('Comment',3000),version}).strict();
export async function comment(ctx:Context,id:string,commentId:string|undefined,value:unknown) {
  const user=requireUser(ctx), post=await canonical(ctx,id);
  if (commentId) {
    const input=validate(editComment,value);
    const existing=await one<{id:string;author_id:string;internal:boolean;version:number}>(ctx.db,`
      SELECT c.id,c.author_id,c.internal,c.version FROM comments c JOIN posts p ON p.id=c.post_id
      WHERE c.id=$1 AND (p.id=$2 OR p.merged_into=$2) AND c.removed_at IS NULL
    `,[validate(uuid,commentId),post.id]);
    if (!existing || existing.internal && !staff(user.role)) throw absent();
    insist(existing.author_id===user.id || manager(user.role));
    current(existing.version,input.version);
    await ctx.db.query('UPDATE comments SET body=$2,version=version+1,edited_at=now() WHERE id=$1',[existing.id,input.body]);
    if(staff(user.role)) await audit(ctx,'Edited discussion',post.id);
    return {id:existing.id};
  }
  const input=validate(addComment,value);
  if(input.internal) insist(staff(user.role));
  const fingerprint=createHash('sha256').update(JSON.stringify([input.body,input.parent,input.internal])).digest('hex');
  if(input.key) {
    const prior=await one<{id:string;request_fingerprint:string}>(ctx.db,`
      SELECT c.id,c.request_fingerprint FROM comments c JOIN posts related ON related.id=c.post_id
      WHERE (related.id=$1 OR related.merged_into=$1) AND c.author_id=$2 AND c.request_key=$3
    `,[post.id,user.id,input.key]);
    if(prior) {
      if(prior.request_fingerprint!==fingerprint) throw new Problem(409,'This submission key was already used for a different comment.');
      return {id:prior.id,emailQueued:0};
    }
  }
  await withinShare(ctx,'comments');
  let discussionPost = post.id;
  if (input.parent) {
    const parent=await one<{internal:boolean;parent_id:string|null;post_id:string}>(ctx.db,`
      SELECT c.internal,c.parent_id,c.post_id FROM comments c JOIN posts p ON p.id=c.post_id
      WHERE c.id=$1 AND (p.id=$2 OR p.merged_into=$2) AND c.removed_at IS NULL
    `,[input.parent,post.id]);
    if(!parent || parent.internal!==input.internal || parent.parent_id) throw new Problem(400,'Reply to an available top-level comment with the same visibility.');
    discussionPost = parent.post_id;
  }
  const saved=await one<{id:string}>(ctx.db,`
    INSERT INTO comments(post_id,author_id,parent_id,body,internal,request_key,request_fingerprint)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id
  `,[discussionPost,user.id,input.parent,input.body,input.internal,input.key??null,input.key?fingerprint:null]);
  if(!saved) throw new Error('Comment insert returned no record.');
  const event=input.parent?'reply':staff(user.role)?'announcement':null;
  const email=!input.internal && event ?
    await enqueueFeedbackEmail(ctx,post.id,event,saved.id,{comment:saved.id}) : {emailQueued:0};
  if(!input.internal) await notify(ctx,discussionPost,'comment');
  if(staff(user.role)) await audit(ctx,input.internal?'Added internal note':'Added public comment',post.id);
  return {...saved,...email};
}
/** Takes a comment off the page for good. Replies to it stay, and the activity log says who removed it. */
export async function removeComment(ctx:Context,id:string,commentId:string) {
  insist(manager(requireUser(ctx).role));
  const post=await canonical(ctx,id,true);
  const removed=await one<{id:string;internal:boolean}>(ctx.db,`
    UPDATE comments c SET body='',removed_at=now(),version=c.version+1 FROM posts p
    WHERE p.id=c.post_id AND c.id=$1 AND (p.id=$2 OR p.merged_into=$2) AND c.removed_at IS NULL RETURNING c.id,c.internal
  `,[validate(uuid,commentId),post.id]);
  if(!removed) throw absent();
  await audit(ctx,removed.internal?'Removed internal note':'Removed public comment',post.id);
  return {id:removed.id};
}
const editInput=z.object({version,title:word('Title',120,4),body:word('Details',6000,10),board:uuid,category:uuid.nullable()}).strict();
/** The team corrects a post or moves it. Its votes, comments and links stay, and nobody is told. */
export async function editPost(ctx:Context,id:string,value:unknown) {
  insist(manager(requireUser(ctx).role));
  const post=await activeCanonical(ctx,id), input=validate(editInput,value);
  current(post.version,input.version);
  const board=await openBoard(ctx,input.board), moved=board.id!==post.board_id;
  await categoryOn(ctx,board.id,input.category);
  // Duplicates merged into the post stay on the same board as it. A category belongs to one board.
  await ctx.db.query(`
    UPDATE posts SET board_id=$2,version=version+1,
      category_id=CASE WHEN id=$1 THEN $3::uuid WHEN board_id=$2 THEN category_id END,
      title=CASE WHEN id=$1 THEN $4 ELSE title END,body=CASE WHEN id=$1 THEN $5 ELSE body END
    WHERE id=$1 OR (merged_into=$1 AND board_id<>$2)
  `,[post.id,board.id,input.category,input.title,input.body]);
  await audit(ctx,moved?'Moved feedback to '+board.name:'Edited feedback',post.id);
  return {id:post.id};
}
const triageInput=z.object({
  version,status:z.enum(statuses),priority:z.enum(priorities),owner:uuid.nullable(),category:uuid.nullable(),
  tags:z.array(word('Tag',30)).max(12),notifyCustomers:z.boolean().optional(),
}).strict();
async function activeCanonical(ctx:Context,id:string) {
  const post=await postRecord(ctx,id);
  if(post.merged_into) throw new Problem(409,'Open the canonical post before making this change.');
  return post;
}
export async function statusEmailPreview(ctx:Context,id:string) {
  insist(manager(requireUser(ctx).role));
  const post=await activeCanonical(ctx,id);
  return countStatusEmailRecipients(ctx,post.id);
}
export async function triage(ctx:Context,id:string,value:unknown) {
  insist(manager(requireUser(ctx).role));
  const post=await activeCanonical(ctx,id), input=validate(triageInput,value);
  current(post.version,input.version);
  await categoryOn(ctx,post.board_id,input.category);
  if(input.owner && !await one(ctx.db,"SELECT 1 FROM memberships WHERE workspace_id=$1 AND account_id=$2 AND active AND role<>'customer'",[ctx.workspace.id,input.owner])) {
    throw new Problem(400,'Choose an active staff owner from this workspace.');
  }
  const tags=[...new Set(input.tags)];
  await ctx.db.query(`
    UPDATE posts SET status=$2,priority=$3,owner_id=$4,category_id=$5,tags=$6,version=version+1,
    status_at=CASE WHEN status<>$2 THEN now() ELSE status_at END WHERE id=$1
  `,[post.id,input.status,input.priority,input.owner,input.category,tags]);
  const statusChanged=post.status!==input.status;
  if(statusChanged) await notify(ctx,post.id,'status');
  const email=statusChanged && input.notifyCustomers ?
    await enqueueFeedbackEmail(ctx,post.id,'status',String(post.version+1),{status:input.status}) : {emailQueued:0};
  let alertsQueued=0;
  if(input.owner && post.owner_id!==input.owner) {
    await notify(ctx,post.id,'assignment',input.owner);
    alertsQueued=await alertTeam(ctx,post.id,'assignment',String(post.version+1));
  }
  await audit(ctx,'Updated feedback triage',post.id);
  return {id:post.id,...email,alertsQueued};
}

const mergeInput=z.object({target:uuid,version,targetVersion:version}).strict();
export async function merge(ctx:Context,id:string,value:unknown,undo=false) {
  insist(manager(requireUser(ctx).role));
  const input=validate(mergeInput,value);
  const source=await postRecord(ctx,id), target=await postRecord(ctx,input.target);
  if(source.id===target.id || source.board_id!==target.board_id || target.merged_into) throw new Problem(400,'Choose a different active canonical post on the same board.');
  current(source.version,input.version);
  current(target.version,input.targetVersion);
  if (undo ? source.merged_into!==target.id : Boolean(source.merged_into)) throw new Problem(409,'This merge relationship changed.');
  if (!undo && await one(ctx.db,'SELECT 1 FROM posts WHERE merged_into=$1 LIMIT 1',[source.id])) {
    throw new Problem(409,'Unmerge this post’s duplicates before making it a source.');
  }
  await ctx.db.query('UPDATE posts SET merged_into=$2,version=version+1 WHERE id=$1',[source.id,undo?null:target.id]);
  await ctx.db.query('UPDATE posts SET version=version+1 WHERE id=$1',[target.id]);
  if (!undo) {
    // Acknowledgments from before the merge covered a smaller discussion.
    await ctx.db.query(`
      UPDATE notifications SET id=gen_random_uuid()
      WHERE workspace_id=$1 AND event='comment' AND read_at IS NULL
        AND post_id IN (SELECT id FROM posts WHERE workspace_id=$1 AND (id=$2 OR merged_into=$2))
    `,[ctx.workspace.id,target.id]);
  }
  if (undo && !await one(ctx.db,'SELECT 1 FROM posts WHERE merged_into=$1 LIMIT 1',[target.id])) {
    await ctx.db.query('DELETE FROM merge_ballots WHERE post_id=$1',[target.id]);
    await ctx.db.query('DELETE FROM customer_votes c WHERE post_id=$1 AND NOT EXISTS(SELECT 1 FROM votes v WHERE v.post_id=c.post_id AND v.account_id=c.account_id)',[target.id]);
  }
  await audit(ctx,undo?'Unmerged duplicate feedback':'Merged duplicate feedback',source.id);
  return {id:target.id};
}
const archiveInput=z.object({version,archived:z.boolean()}).strict();
async function hasEngagement(ctx:Context,post:PostRecord) {
  const engagement=await one<{exists:boolean}>(ctx.db,`
    SELECT EXISTS(SELECT 1 FROM votes WHERE post_id=$1 AND account_id<>$2)
      OR EXISTS(SELECT 1 FROM comments WHERE post_id=$1 AND author_id<>$2 AND NOT internal AND removed_at IS NULL)
      OR EXISTS(SELECT 1 FROM follows WHERE post_id=$1 AND account_id<>$2)
      OR EXISTS(SELECT 1 FROM posts WHERE merged_into=$1) AS exists
  `,[post.id,post.author_id]);
  return Boolean(engagement?.exists);
}
export async function archive(ctx:Context,id:string,value:unknown) {
  const user=requireUser(ctx), input=validate(archiveInput,value);
  const post=await postRecord(ctx,id,manager(user.role));
  if(post.merged_into) throw new Problem(409,'Unmerge this duplicate before archiving it.');
  current(post.version,input.version);
  if(post.archived && (await getBoard(ctx,post.board_id)).archived) throw new Problem(409,'Restore the board first. Its posts come back with it.');
  if(!manager(user.role)) {
    insist(user.id===post.author_id && input.archived && !post.archived);
    if(await hasEngagement(ctx,post)) throw new Problem(409,'This post has other participation. Ask a workspace manager to archive it.');
  }
  await ctx.db.query('UPDATE posts SET archived=$2,version=version+1 WHERE id=$1',[post.id,input.archived]);
  await audit(ctx,input.archived?'Archived feedback':'Restored feedback',post.id);
  return {id:post.id};
}

const maxBytes=2*1024*1024;
const maxUploaderBytes=16*1024*1024;
const maxWorkspaceBytes=128*1024*1024;
const attachment=z.object({name:word('Filename',120).refine(v=>!/[/\\\r\n]/.test(v),'Choose a filename without slashes.'),mime:z.enum(['image/png','image/jpeg','application/pdf','text/plain'],'Choose a PNG, JPEG, PDF or text file.'),data:z.string().max(Math.ceil(maxBytes/3)*4).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict();
function matchesFile(bytes:Buffer,mime:string) {
  if(mime==='image/png') return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(mime==='image/jpeg') return bytes.subarray(0,3).equals(Buffer.from([255,216,255]));
  if(mime==='application/pdf') return bytes.subarray(0,5).toString('ascii')==='%PDF-';
  try { return !new TextDecoder('utf-8',{fatal:true}).decode(bytes).includes('\0'); }
  catch { return false; }
}
export async function authorizeUpload(ctx:Context,id:string) {
  const user=requireUser(ctx), post=await activeCanonical(ctx,id);
  insist(post.author_id===user.id || staff(user.role));
  return {user,post};
}
export async function upload(ctx:Context,id:string,value:unknown) {
  const {user,post}=await authorizeUpload(ctx,id);
  const input=validate(attachment,value), bytes=Buffer.from(input.data,'base64');
  if(!bytes.length || bytes.length>maxBytes || bytes.toString('base64')!==input.data || !matchesFile(bytes,input.mime)) {
    throw new Problem(400,'Choose a valid PNG, JPEG, PDF or UTF-8 text file up to 2 MiB.');
  }
  const count=await one<{total:number}>(ctx.db,'SELECT count(*)::int total FROM attachments WHERE post_id=$1',[post.id]);
  if((count?.total??0)>=8) throw new Problem(409,'This post already has eight attachments.');
  // Write contexts hold the workspace row lock through commit. Stored attachments count until deleted.
  const usage=await one<{workspace_bytes:string;uploader_bytes:string}>(ctx.db,`
    SELECT COALESCE(SUM(octet_length(f.bytes)),0) AS workspace_bytes,
      COALESCE(SUM(octet_length(f.bytes)) FILTER (WHERE f.author_id=$2),0) AS uploader_bytes
    FROM attachments f JOIN posts p ON p.id=f.post_id WHERE p.workspace_id=$1
  `,[ctx.workspace.id,user.id]);
  if(Number(usage?.workspace_bytes??0)+bytes.length>maxWorkspaceBytes) {
    throw new Problem(409,'This workspace has reached its attachment storage limit.');
  }
  if(Number(usage?.uploader_bytes??0)+bytes.length>maxUploaderBytes) {
    throw new Problem(409,'You have reached your attachment storage limit in this workspace.');
  }
  return one<{id:string}>(ctx.db,'INSERT INTO attachments(post_id,author_id,name,mime,bytes) VALUES($1,$2,$3,$4,$5) RETURNING id',
    [post.id,user.id,input.name,input.mime,bytes]);
}
export async function file(ctx:Context,id:string,remove:boolean) {
  const info=await one<{post_id:string;author_id:string;name:string;mime:string}>(ctx.db,`
    SELECT f.post_id,f.author_id,f.name,f.mime FROM attachments f JOIN posts p ON p.id=f.post_id
    WHERE f.id=$1 AND p.workspace_id=$2
  `,[validate(uuid,id),ctx.workspace.id]);
  if(!info) throw absent();
  const post=await canonical(ctx,info.post_id,false);
  if(remove) {
    const user=requireUser(ctx);
    insist(user.id===info.author_id || manager(user.role));
    await ctx.db.query('DELETE FROM attachments WHERE id=$1',[id]);
    if(staff(user.role)) await audit(ctx,'Removed attachment',post.id);
    return {id};
  }
  const payload=await one<{bytes:Buffer}>(ctx.db,'SELECT bytes FROM attachments WHERE id=$1',[id]);
  if(!payload) throw absent();
  const filename=encodeURIComponent(info.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  return new Response(Uint8Array.from(payload.bytes),{headers:{
    'Content-Type':info.mime,'Content-Disposition':"attachment; filename*=UTF-8''"+filename,
    'Content-Length':String(payload.bytes.length),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; sandbox",
  }});
}
