import { z } from 'zod';
import { context, demoAccountKey, digest, hasIndependentAdminPassword, legacyAccountKey, mailboxAddress, protectedWriteContext, revokeWorkspaceSignIn, uniquePasswordAccount } from './auth';
import { absent,audit,current,insist,one,Problem,requireUser,slug,transaction,uuid,validate,version,word,type Context } from './db';
import { boardAccess,canonical,visibility } from './feedback-read';
import { audiences,manager,staff,roles,raisesRole,releaseKinds,type Activity,type Board,type Member,type Notice,type Release,type Viewer } from './model';
import { reserveAccountAttempt } from './onboarding';

const nameAndDescription = { name:word('Board name',72), description:word('Description',500,0), audience:z.enum(audiences), slug };
const boardInput=z.object(nameAndDescription).strict();
const editBoardInput=z.object({...nameAndDescription,version}).strict();
export async function saveBoard(ctx:Context,id:string|undefined,value:unknown) {
  insist(requireUser(ctx).role==='admin');
  if(id) {
    const input=validate(editBoardInput,value);
    const board=await adminBoard(ctx,id);
    current(board.version,input.version);
    await ctx.db.query('UPDATE boards SET name=$2,description=$3,audience=$4,slug=$5,version=version+1 WHERE id=$1',
      [board.id,input.name,input.description,input.audience,input.slug]);
    await audit(ctx,'Updated board and audience',board.id);
    return {id:board.id};
  }
  const input=validate(boardInput,value);
  const result=await one<{id:string}>(ctx.db,`INSERT INTO boards(workspace_id,name,description,audience,slug,position)
    VALUES($1,$2,$3,$4,$5,(SELECT coalesce(max(position),0)+1 FROM boards WHERE workspace_id=$1)) RETURNING id`,
    [ctx.workspace.id,input.name,input.description,input.audience,input.slug]);
  if(!result) throw new Error('Board insert returned no record.');
  await audit(ctx,'Created board',result.id);
  return result;
}
async function adminBoard(ctx:Context,id:string) {
  const board=await one<Board>(ctx.db,'SELECT * FROM boards WHERE workspace_id=$1 AND id=$2',[ctx.workspace.id,validate(uuid,id)]);
  if(!board) throw absent();
  return board;
}
export async function boardGrants(ctx:Context,id:string) {
  insist(requireUser(ctx).role==='admin');
  const board=await adminBoard(ctx,id);
  return (await ctx.db.query<{id:string;name:string}>(`
    SELECT a.id,a.name FROM board_grants g JOIN accounts a ON a.id=g.account_id
    JOIN memberships m ON m.workspace_id=g.workspace_id AND m.account_id=g.account_id
    WHERE g.board_id=$1 AND m.active ORDER BY a.name
  `,[board.id])).rows;
}
const grantInput=z.object({account:uuid,active:z.boolean(),version}).strict();
const categoryInput=z.object({name:word('Category name',50),version}).strict();
export async function changeBoard(ctx:Context,id:string,operation:'grants'|'categories',value:unknown) {
  insist(requireUser(ctx).role==='admin');
  const board=await adminBoard(ctx,id);
  if(operation==='grants') {
    const input=validate(grantInput,value);
    current(board.version,input.version);
    if(board.audience!=='custom') throw new Problem(400,'Choose a custom board to manage individual grants.');
    if(input.active) {
      if(!await one(ctx.db,'SELECT 1 FROM memberships WHERE workspace_id=$1 AND account_id=$2 AND active',[ctx.workspace.id,input.account])) {
        throw new Problem(400,'Choose an active account from this workspace.');
      }
      await ctx.db.query('INSERT INTO board_grants VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[ctx.workspace.id,id,input.account]);
    } else await ctx.db.query('DELETE FROM board_grants WHERE board_id=$1 AND account_id=$2',[id,input.account]);
    await audit(ctx,input.active?'Granted custom board access':'Revoked custom board access',id);
  } else {
    const input=validate(categoryInput,value);
    current(board.version,input.version);
    await ctx.db.query('INSERT INTO categories(board_id,name) VALUES($1,$2)',[id,input.name]);
    await audit(ctx,'Added board category',id);
  }
  await ctx.db.query('UPDATE boards SET version=version+1 WHERE id=$1',[id]);
  return {id};
}
const archiveBoardInput=z.object({archived:z.boolean(),version}).strict();
/** Its posts, votes and comments stay as they are and come back when it is restored. */
export async function archiveBoard(ctx:Context,id:string,value:unknown) {
  insist(requireUser(ctx).role==='admin');
  const board=await adminBoard(ctx,id), input=validate(archiveBoardInput,value);
  current(board.version,input.version);
  if(board.archived===input.archived) return {id:board.id};
  await ctx.db.query('UPDATE boards SET archived=$2,version=version+1 WHERE id=$1',[board.id,input.archived]);
  await audit(ctx,(input.archived?'Archived the board ':'Restored the board ')+board.name,board.id);
  return {id:board.id};
}
const orderInput=z.object({boards:z.array(uuid).min(1).max(500)}).strict();
export async function orderBoards(ctx:Context,value:unknown) {
  insist(requireUser(ctx).role==='admin');
  const wanted=validate(orderInput,value).boards;
  const {rows}=await ctx.db.query<{id:string}>('SELECT id FROM boards WHERE workspace_id=$1 AND NOT archived',[ctx.workspace.id]);
  if(new Set(wanted).size!==wanted.length || rows.length!==wanted.length || rows.some(row=>!wanted.includes(row.id))) {
    throw new Problem(409,'The boards changed while you were ordering them. Try again.');
  }
  await ctx.db.query('UPDATE boards b SET position=wanted.place FROM unnest($2::uuid[]) WITH ORDINALITY AS wanted(id,place) WHERE b.workspace_id=$1 AND b.id=wanted.id',[ctx.workspace.id,wanted]);
  await audit(ctx,'Changed the order of the boards',ctx.workspace.id);
  return {saved:true};
}
const changeCategoryInput=z.union([
  z.object({name:word('Category name',50),version}).strict(),
  z.object({remove:z.literal(true),moveTo:uuid.nullable(),version}).strict(),
]);
/** Removing a category never removes a post: each goes to the category chosen, or to none. */
export async function changeCategory(ctx:Context,id:string,categoryId:string,value:unknown) {
  insist(requireUser(ctx).role==='admin');
  const board=await adminBoard(ctx,id), input=validate(changeCategoryInput,value);
  current(board.version,input.version);
  const find=(category:string)=>one<{id:string;name:string}>(ctx.db,'SELECT id,name FROM categories WHERE board_id=$1 AND id=$2',[board.id,category]);
  const category=await find(validate(uuid,categoryId));
  if(!category) throw absent();
  if('name' in input) {
    await ctx.db.query('UPDATE categories SET name=$2 WHERE id=$1',[category.id,input.name]);
    await audit(ctx,`Renamed the category ${category.name} to ${input.name}`,board.id);
  } else {
    if(input.moveTo && (input.moveTo===category.id || !await find(input.moveTo))) throw new Problem(400,'Choose another category on this board.');
    await ctx.db.query('UPDATE posts SET category_id=$2,version=version+1 WHERE category_id=$1',[category.id,input.moveTo]);
    await ctx.db.query('DELETE FROM categories WHERE id=$1',[category.id]);
    await audit(ctx,'Removed the category '+category.name,board.id);
  }
  await ctx.db.query('UPDATE boards SET version=version+1 WHERE id=$1',[board.id]);
  return {id:board.id};
}
export async function memberOptions(ctx:Context) {
  insist(staff(requireUser(ctx).role));
  return (await ctx.db.query<Viewer>(`
    SELECT a.id,a.name,m.role FROM memberships m JOIN accounts a ON a.id=m.account_id
    WHERE m.workspace_id=$1 AND m.active AND m.role<>'customer' ORDER BY a.name,a.id
  `,[ctx.workspace.id])).rows;
}
export async function members(ctx:Context,params:URLSearchParams) {
  insist(requireUser(ctx).role==='admin');
  const {q,page,kind}=validate(z.object({
    q:word('Search',100,0).default(''),page:z.coerce.number().int().min(1).max(10000).default(1),
    kind:z.enum(['staff','customer','all']).default('staff'),
  }),Object.fromEntries(params));
  const from=`FROM memberships m JOIN accounts a ON a.id=m.account_id
    WHERE m.workspace_id=$1 AND a.email NOT LIKE 'deleted:%' AND ($2='' OR strpos(lower(a.name),lower($2))>0 OR strpos(lower(a.email),lower($2))>0)
    AND ($3='all' OR ($3='staff' AND m.role<>'customer') OR ($3='customer' AND m.role='customer'))`;
  const args=[ctx.workspace.id,q,kind];
  const total=await one<{total:number}>(ctx.db,'SELECT count(*)::int total '+from,args);
  const rows=(await ctx.db.query<Member>(`
    SELECT a.id,a.name,CASE WHEN a.email LIKE 'legacy:%' THEN substring(a.email from 8)
      WHEN a.email LIKE ('demo:' || m.workspace_id::text || ':%') THEN substring(a.email from length('demo:' || m.workspace_id::text || ':')+1) ELSE a.email END AS email,m.role,m.active,m.version,
      m.pending_signin AS "pendingSignIn",
      (a.email LIKE 'legacy:%') AS "legacyCustomer",
      (a.email LIKE ('demo:' || m.workspace_id::text || ':%')) AS "scopedCustomer",
      CASE WHEN m.onboarding_replaced_at IS NULL AND (
        a.email LIKE ('retired:' || a.id::text || ':%') OR a.email LIKE 'legacy:%'
        OR a.email LIKE ('demo:' || m.workspace_id::text || ':%')
      ) THEN (
        SELECT jsonb_build_object('id',verified.id,'email',verified.email)
        FROM accounts verified WHERE verified.email=CASE
          WHEN a.email LIKE 'legacy:%' THEN substring(a.email from 8)
          WHEN a.email LIKE ('demo:' || m.workspace_id::text || ':%') THEN substring(a.email from length('demo:' || m.workspace_id::text || ':')+1)
          ELSE substring(a.email from length('retired:' || a.id::text || ':')+1) END
          AND verified.email_verified_at IS NOT NULL AND verified.password_hash IS NOT NULL
      ) END AS replacement
    ${from} ORDER BY a.name,a.id LIMIT 20 OFFSET $4
  `,[...args,(page-1)*20])).rows;
  return {members:rows,total:total?.total??0,page,pageSize:20};
}
const memberInput=z.object({role:z.enum(roles),active:z.boolean(),version,replacementAccount:uuid.optional(),password:z.string().min(1).max(128).optional()}).strict();

const administratorConfirmationKey=(accountId:string)=>'admin-confirmation:'+accountId;

async function requireAdministratorSignIn(ctx:Context,password?:string,attemptAccountId?:string) {
  const workspaceId=ctx.workspace.id;
  const independent=await one(ctx.db,`SELECT 1 FROM memberships other JOIN accounts a ON a.id=other.account_id
    WHERE other.workspace_id=$1 AND other.role='admin' AND other.active
      AND other.onboarding_replaced_at IS NULL AND ${hasIndependentAdminPassword} LIMIT 1`,[workspaceId]);
  if (independent) return;
  const admin = requireUser(ctx);
  const credential = await one<{email:string}>(ctx.db,`SELECT a.email FROM accounts a JOIN memberships m ON m.account_id=a.id
    WHERE a.id=$1 AND m.workspace_id=$2 AND m.active AND m.role='admin' AND m.onboarding_replaced_at IS NULL`,[admin.id,workspaceId]);
  if (!credential) throw new Problem(409,'This workspace needs an administrator who can sign in. Make someone else an administrator first.');
  if (!password||attemptAccountId!==admin.id) throw new Problem(428,'Confirm your password to keep an administrator who can sign in.');
  const account = await uniquePasswordAccount(ctx.db,workspaceId,mailboxAddress(workspaceId,credential.email),password);
  if (account?.id!==admin.id) throw new Problem(409,'Neander Customer Feedback could not confirm that you can sign in after this change. Check your password or reset it.');
  await ctx.db.query('DELETE FROM onboarding_attempts WHERE key=$1',[digest(administratorConfirmationKey(admin.id))]);
}

async function needsUniquePassword(ctx:Context,email:string) {
  const workspaceId=ctx.workspace.id;
  return Boolean(await one(ctx.db,`SELECT 1 FROM memberships m JOIN accounts a ON a.id=m.account_id
    WHERE m.workspace_id=$1 AND m.onboarding_replaced_at IS NULL
      AND a.email IN ($2,$3) AND a.password_hash IS NOT NULL LIMIT 1`,
    [workspaceId,demoAccountKey(workspaceId,email),legacyAccountKey(email)]));
}

function requireAdmin(ctx:Context) {
  const admin=requireUser(ctx);
  insist(admin.role==='admin');
  return admin;
}

export async function editMember(workspace:string,req:Request,id:string,value:unknown) {
  const input=validate(memberInput,value),memberId=validate(uuid,id);
  // Record the attempt before the edit transaction so failed confirmation cannot roll it back.
  const attemptAccountId=input.password ? await transaction(true,async db=>{
    const admin=requireAdmin(await context(db,workspace,req,false));
    await reserveAccountAttempt(db,administratorConfirmationKey(admin.id),8);
    return admin.id;
  }) : undefined;
  return transaction(true,async db=>changeMember(
    await protectedWriteContext(db,workspace,req,{authorize:requireAdmin,changesFeedbackEligibility:true}),memberId,input,attemptAccountId));
}

async function changeMember(ctx:Context,memberId:string,input:z.infer<typeof memberInput>,attemptAccountId?:string) {
  const found=await one<{active:boolean;role:Member['role'];version:number;replaced:boolean;email:string}>(ctx.db,`
    SELECT m.active,m.role,m.version,m.onboarding_replaced_at IS NOT NULL AS replaced,a.email
    FROM memberships m JOIN accounts a ON a.id=m.account_id
    WHERE m.workspace_id=$1 AND m.account_id=$2
  `,[ctx.workspace.id,memberId]);
  if(!found) throw absent();
  current(found.version,input.version);
  if(found.replaced) throw new Problem(409,'This membership was replaced. Assign access to the verified account.');
  const retiredPrefix='retired:'+memberId.toLowerCase()+':';
  const scopedPrefix='demo:'+ctx.workspace.id+':';
  const retired=found.email.startsWith(retiredPrefix);
  const scoped=found.email.startsWith(scopedPrefix);
  const roleIncreased=raisesRole(found.role,input.role);
  const addsStaffAccess=input.role!=='customer' && (roleIncreased || (!found.active && input.active));
  const scopedEmail=found.email.slice(scopedPrefix.length);
  const scopedOwner=addsStaffAccess && scoped && await one(ctx.db,
    'SELECT id FROM accounts WHERE email=$1 AND email_verified_at IS NOT NULL AND password_hash IS NOT NULL',[scopedEmail]);
  const staffForVerifiedAccount=addsStaffAccess && (found.email.startsWith('legacy:') || Boolean(scopedOwner));
  if(staffForVerifiedAccount && !input.active) {
    throw new Problem(409,'Keep this legacy membership as a customer. Assign staff access to the verified account.');
  }
  if(input.active && (retired || staffForVerifiedAccount)) {
    if(!input.replacementAccount)throw new Problem(409,'Select the verified account that should receive this access.');
    const email=scoped ? scopedEmail : found.email.slice(retired ? retiredPrefix.length : 'legacy:'.length);
    const pending=await needsUniquePassword(ctx,email);
    const restored=await one<{account_id:string}>(ctx.db,`
      INSERT INTO memberships(workspace_id,account_id,role,active,pending_signin)
      SELECT $1,id,$3,NOT $5,$5 FROM accounts WHERE email=$2 AND id=$4 AND email_verified_at IS NOT NULL AND password_hash IS NOT NULL
      ON CONFLICT(workspace_id,account_id) DO NOTHING RETURNING account_id
    `,[ctx.workspace.id,email,input.role,input.replacementAccount,pending]);
    if(!restored) throw new Problem(409,'Manage the verified account directly in People.');
    if(retired) {
      await ctx.db.query(`
        UPDATE memberships SET active=false,onboarding_replaced_at=now(),version=version+1 WHERE workspace_id=$1 AND account_id=$2
      `,[ctx.workspace.id,memberId]);
      await ctx.db.query('DELETE FROM sessions WHERE workspace_id=$1 AND account_id=$2',[ctx.workspace.id,memberId]);
    }
    await ctx.db.query(`
      UPDATE onboarding_links SET revoked_at=now() WHERE workspace_id=$1 AND email=$2
        AND kind='staff' AND used_at IS NULL AND revoked_at IS NULL
    `,[ctx.workspace.id,email]);
    await audit(ctx,retired?'Restored verified member access':'Assigned staff access to a verified account',restored.account_id);
    return {id:restored.account_id};
  }
  if(input.replacementAccount)throw new Problem(400,'Choose a verified account when assigning separate staff access or restoring a retired membership.');
  const pending=input.active&&!found.active&&found.email===mailboxAddress(ctx.workspace.id,found.email)&&await needsUniquePassword(ctx,found.email);
  await ctx.db.query('UPDATE memberships SET role=$3,active=$4,pending_signin=$5,version=version+1 WHERE workspace_id=$1 AND account_id=$2',
    [ctx.workspace.id,memberId,input.role,input.active&&!pending,pending]);
  if (found.active&&found.role==='admin'&&(!input.active||input.role!=='admin')) await requireAdministratorSignIn(ctx,input.password,attemptAccountId);
  if(roleIncreased) await revokeWorkspaceSignIn(ctx.db,ctx.workspace.id,memberId,found.email);
  else if(!input.active) await ctx.db.query('DELETE FROM sessions WHERE workspace_id=$1 AND account_id=$2',[ctx.workspace.id,memberId]);
  await audit(ctx,input.role==='customer'&&found.role==='customer'&&found.active!==input.active?(input.active?'Unblocked a customer':'Blocked a customer'):input.active?'Updated member access':'Deactivated member',memberId);
  return {id:memberId};
}

const releaseInput=z.object({
  title:word('Title',120,4),body:word('Release notes',12000,10),kind:z.enum(releaseKinds),
  labels:z.array(word('Label',32)).max(6),posts:z.array(uuid).max(12),
}).strict();
export async function releases(ctx:Context,id:string|undefined,staffView:boolean) {
  if(staffView) insist(manager(requireUser(ctx).role));
  const rows=(await ctx.db.query<Release>(`
    SELECT r.id,r.title,r.body,r.kind,r.labels,r.published_at,r.version,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'title',p.title) ORDER BY p.title)
      FROM posts p JOIN boards b ON b.id=p.board_id
      WHERE p.workspace_id=r.workspace_id AND p.id=ANY(r.post_ids) AND b.audience='public'
      AND NOT b.archived AND NOT p.archived AND p.merged_into IS NULL),'[]') links
    FROM releases r WHERE r.workspace_id=$1 AND ($2::uuid IS NULL OR r.id=$2)
      AND ($3::boolean OR r.published_at IS NOT NULL)
    ORDER BY r.published_at DESC NULLS FIRST,r.updated_at DESC,r.id
  `,[ctx.workspace.id,id?validate(uuid,id):null,staffView])).rows;
  if(id && !rows.length) throw absent();
  return id?rows[0]:rows;
}
export async function saveRelease(ctx:Context,id:string|undefined,value:unknown) {
  insist(manager(requireUser(ctx).role));
  const schema=id?releaseInput.extend({version}):releaseInput;
  const input=validate(schema,value);
  const links=[...new Set(input.posts)];
  if(links.length) {
    const selected=await one<{total:number}>(ctx.db,`
      SELECT count(*)::int total FROM posts p JOIN boards b ON b.id=p.board_id
      WHERE p.workspace_id=$1 AND p.id=ANY($2::uuid[]) AND b.audience='public' AND NOT b.archived AND NOT p.archived AND p.merged_into IS NULL
    `,[ctx.workspace.id,links]);
    if(selected?.total!==links.length) throw new Problem(400,'Link only active public feedback from this workspace.');
  }
  const values=[input.title,input.body,input.kind,[...new Set(input.labels)],links];
  if(id) {
    const item=await releases(ctx,id,true) as Release;
    current(item.version,validate(version,'version' in input?input.version:undefined));
    await ctx.db.query('UPDATE releases SET title=$2,body=$3,kind=$4,labels=$5,post_ids=$6,version=version+1,updated_at=now() WHERE id=$1',[id,...values]);
    await audit(ctx,'Updated release notes',id);
    return {id};
  }
  const row=await one<{id:string}>(ctx.db,'INSERT INTO releases(workspace_id,title,body,kind,labels,post_ids) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    [ctx.workspace.id,...values]);
  if(!row) throw new Error('Release insert returned no record.');
  await audit(ctx,'Saved changelog draft',row.id);
  return row;
}
export async function publishRelease(ctx:Context,id:string,value:unknown) {
  insist(manager(requireUser(ctx).role));
  const input=validate(z.object({version,published:z.boolean()}).strict(),value);
  const item=await releases(ctx,id,true) as Release;
  current(item.version,input.version);
  if (Boolean(item.published_at)===input.published) return {id};
  await ctx.db.query('UPDATE releases SET published_at=CASE WHEN $2::boolean THEN now() ELSE NULL END,version=version+1,updated_at=now() WHERE id=$1',[id,input.published]);
  await audit(ctx,input.published?'Published release notes':'Returned release notes to draft',id);
  return {id};
}
/** Only a release customers cannot see. Linked posts are kept: the release holds the links. */
export async function deleteRelease(ctx:Context,id:string,value:unknown) {
  insist(manager(requireUser(ctx).role));
  const input=validate(z.object({version}).strict(),value);
  const item=await releases(ctx,id,true) as Release;
  if(item.published_at) throw new Problem(409,'This release is published. Unpublish it before deleting it.');
  current(item.version,input.version);
  await ctx.db.query('DELETE FROM releases WHERE id=$1',[id]);
  await audit(ctx,`Deleted the release “${item.title}”`,id);
  return {deleted:true};
}
export async function notices(ctx:Context,id?:string) {
  const viewer=requireUser(ctx);
  // Use the same unread representative for the inbox and for Mark read.
  const rows=(await ctx.db.query<Notice>(`
    SELECT n.id,p.id post_id,p.title,n.event,n.created_at,n.read_at FROM notifications n
    JOIN posts original ON original.id=n.post_id JOIN posts p ON p.id=coalesce(original.merged_into,original.id)
    JOIN boards b ON b.id=p.board_id
    WHERE n.workspace_id=$1 AND n.account_id=$2 AND ${boardAccess} AND NOT p.archived AND NOT b.archived
      AND ($4::uuid IS NULL OR n.id=$4)
      AND (n.event<>'comment' OR n.read_at IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM notifications newer JOIN posts related ON related.id=newer.post_id
        WHERE newer.workspace_id=n.workspace_id AND newer.account_id=n.account_id
          AND newer.event='comment' AND newer.read_at IS NULL
          AND (related.id=p.id OR related.merged_into=p.id)
          AND (newer.created_at>n.created_at OR (newer.created_at=n.created_at AND newer.id<n.id))
      ))
    ORDER BY n.created_at DESC,n.id LIMIT 100
  `,[...visibility(ctx),id?validate(uuid,id):null])).rows;
  if(!id) return rows;
  const notice=rows[0];
  if(!notice) throw absent();
  await canonical(ctx,notice.post_id);
  if(notice.event==='comment' && !notice.read_at) {
    // The visible row represents every pending comment notice in this discussion.
    await ctx.db.query(`
      DELETE FROM notifications
      WHERE workspace_id=$1 AND account_id=$2 AND id<>$3 AND event='comment' AND read_at IS NULL
        AND post_id IN (SELECT id FROM posts WHERE id=$4 OR merged_into=$4)
    `,[ctx.workspace.id,viewer.id,id,notice.post_id]);
  }
  await ctx.db.query('UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE id=$1 AND account_id=$2',[id,viewer.id]);
  return {id};
}
/** What the bell shows. Comments on one post count once, as in the list. */
export async function unreadNotices(ctx:Context) {
  requireUser(ctx);
  return (await one<{unread:number}>(ctx.db,`
    SELECT count(DISTINCT CASE WHEN n.event='comment' THEN p.id ELSE n.id END)::int AS unread FROM notifications n
    JOIN posts original ON original.id=n.post_id JOIN posts p ON p.id=coalesce(original.merged_into,original.id)
    JOIN boards b ON b.id=p.board_id
    WHERE n.workspace_id=$1 AND n.account_id=$2 AND n.read_at IS NULL AND ${boardAccess} AND NOT p.archived AND NOT b.archived
  `,visibility(ctx)))!;
}
export async function readNotices(ctx:Context) {
  await ctx.db.query('UPDATE notifications SET read_at=now() WHERE workspace_id=$1 AND account_id=$2 AND read_at IS NULL',[ctx.workspace.id,requireUser(ctx).id]);
  return {read:true};
}
export async function activity(ctx:Context,params:URLSearchParams) {
  insist(manager(requireUser(ctx).role));
  const {page}=validate(z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}),Object.fromEntries(params));
  const rows=(await ctx.db.query<Activity>(`
    SELECT ledger.id,a.name actor,a.id actor_id,ledger.action,ledger.at,ledger.subject_id FROM activity ledger JOIN accounts a ON a.id=ledger.actor_id
    WHERE ledger.workspace_id=$1 ORDER BY ledger.at DESC,ledger.id LIMIT 30 OFFSET $2
  `,[ctx.workspace.id,(page-1)*30])).rows;
  const total=await one<{total:number}>(ctx.db,'SELECT count(*)::int total FROM activity WHERE workspace_id=$1',[ctx.workspace.id]);
  return {activity:rows,total:total?.total??0,page,pageSize:30};
}
