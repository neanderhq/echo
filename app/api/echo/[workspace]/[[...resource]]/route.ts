import { after } from 'next/server';
import { drainFeedbackEmail, emailCounts, emailPreference } from '../../../../../lib/echo/feedback-email';
import { emailScheduleStatus,ensureEmailSchedule,publishedEmailRuntime } from '../../../../../lib/echo/email-schedule';
import { authenticate,context,protectedWriteContext,sameOrigin } from '../../../../../lib/echo/auth';
import { absent,insist,Problem,readBody,requireUser,slug,transaction,validate,type Context } from '../../../../../lib/echo/db';
import { boards,csvCell,detail,listPosts } from '../../../../../lib/echo/feedback-read';
import { archive,authorizeUpload,comment,createPost,feedbackPreference,file,merge,statusEmailPreview,triage,upload } from '../../../../../lib/echo/feedback-write';
import { candidateEvidence,captureSupport,linkEvidence,supportObservations } from '../../../../../lib/echo/evidence';
import { candidateRanking,saveCandidateScore,savePrioritizationSettings } from '../../../../../lib/echo/prioritization';
import { mailEnabled } from '../../../../../lib/echo/mail';
import { cancelInvitation, invite, pendingInvitations } from '../../../../../lib/echo/onboarding';
import { manager } from '../../../../../lib/echo/model';
import { activity,boardGrants,changeBoard,editMember,memberOptions,members,notices,publishRelease,releases,saveBoard,saveRelease } from '../../../../../lib/echo/workspace';

type Params={ params:Promise<{workspace:string;resource?:string[]}> };
const headers={ 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff' };
async function read(ctx:Context,parts:string[],query:URLSearchParams) {
  const [resource,id,action]=parts;
  if(parts.length>3) throw absent();
  if(!resource) return {workspace:{slug:ctx.workspace.slug,name:ctx.workspace.name},viewer:ctx.viewer,boards:await boards(ctx),verifiedSignup:mailEnabled()};
  if(resource==='boards' && id && action==='grants') return boardGrants(ctx,id);
  if(resource==='posts' && !action) {
    const staffView=query.get('staff')==='1';
    query.delete('staff');
    return id?detail(ctx,id,staffView,query):listPosts(ctx,query,staffView?'staff':'portal');
  }
  if(resource==='prioritization' && !id) return candidateRanking(ctx,query);
  if(resource==='support-observations' && !id) return supportObservations(ctx,query);
  if(resource==='posts' && id && action==='evidence') return candidateEvidence(ctx,id);
  if(resource==='posts' && id && action==='status-email-preview') return statusEmailPreview(ctx,id);
  if(resource==='release-options' && !id) {
    insist(manager(requireUser(ctx).role));
    return listPosts(ctx,query,'release-options');
  }
  if(resource==='roadmap' && !id) return listPosts(ctx,query,'roadmap');
  if(resource==='releases' && !action) return releases(ctx,id,query.get('staff')==='1');
  if(resource==='invitations' && !id) return pendingInvitations(ctx);
  if(resource==='staff' && !id) return memberOptions(ctx);
  if(resource==='members' && !id) return members(ctx,query);
  if(resource==='files' && id && !action) return file(ctx,id,false);
  if(resource==='notices' && !id) return notices(ctx);
  if(resource==='email-preference' && !id) return emailPreference(ctx);
  if(resource==='activity' && !id) return activity(ctx,query);
  if(resource==='export' && !id) {
    insist(manager(requireUser(ctx).role));
    const {posts}=await listPosts(ctx,query,'export');
    const rows=[['Title','Details','Board','Category','Status','Votes','Comments','Author','Created'],
      ...posts.map(post=>[post.title,post.body,post.board,post.category,post.status,post.votes,post.comments,post.author,post.created_at])];
    return new Response(rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n',
      {headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="echo-feedback.csv"'}});
  }
  throw absent();
}
async function write(ctx:Context,req:Request,parts:string[],value:unknown) {
  const [resource,id,action,child]=parts;
  if(parts.length>4) throw absent();
  if(resource==='email-preference' && !id && req.method==='POST') return emailPreference(ctx,value);
  if(resource==='prioritization' && id==='settings' && !action && req.method==='POST') return savePrioritizationSettings(ctx,value);
  if(resource==='posts') {
    if(!id && req.method==='POST') return createPost(ctx,value);
    if(id && req.method==='POST') {
      switch(action) {
        case 'vote': case 'follow': if(!child) return feedbackPreference(ctx,id,action,value); break;
        case 'comments': return comment(ctx,id,child,value);
        case 'score': if(!child) return saveCandidateScore(ctx,id,value); break;
        case 'evidence':
          if(!child) return linkEvidence(ctx,id,value);
          if(child==='capture') return captureSupport(ctx,id,value);
          break;
        case 'triage': if(!child) return triage(ctx,id,value); break;
        case 'merge': case 'unmerge': if(!child) return merge(ctx,id,value,action==='unmerge'); break;
        case 'archive': if(!child) return archive(ctx,id,value); break;
      }
    }
  }
  if(resource==='boards' && req.method==='POST' && !child) {
    if(!action) return saveBoard(ctx,id,value);
    if(id && (action==='categories'||action==='grants')) return changeBoard(ctx,id,action,value);
  }
  if(resource==='releases' && req.method==='POST' && !child) {
    if(!action) return saveRelease(ctx,id,value);
    if(id && action==='publication') return publishRelease(ctx,id,value);
  }
  if(resource==='invitations' && req.method==='POST' && id && action==='cancel' && !child) return cancelInvitation(ctx,id);
  if(resource==='notices' && req.method==='POST' && id && !action) return notices(ctx,id);
  if(resource==='files' && req.method==='DELETE' && id && !action) return file(ctx,id,true);
  throw absent();
}
async function handle(req:Request,params:Params,mutate:boolean) {
  try {
    const {workspace,resource:parts=[]}=await params.params;
    validate(slug,workspace);
    if(mutate) sameOrigin(req);
    const [resource,id,action]=parts;
    const uploadId=mutate && req.method==='POST' && parts.length===3
      && resource==='posts' && id && action==='files'?id:undefined;
    if(uploadId) await transaction(false,async db=>authorizeUpload(await context(db,workspace,req,false),uploadId));
    const body=mutate && req.method!=='DELETE'?await readBody(req,uploadId?2_820_000:32768):undefined;
    if(mutate && req.method==='POST' && resource==='auth' && id && parts.length===2) {
      if(id!=='login' && id!=='signup' && id!=='logout') throw absent();
      return await transaction(true,async db=>authenticate(await context(db,workspace,req,true),req,id,body));
    }
    if(mutate&&req.method==='POST'&&parts.length===1&&parts[0]==='invitations')
      return Response.json(await invite(workspace,req,body),{headers,status:202});
    if(mutate&&req.method==='POST'&&resource==='members'&&id&&parts.length===2)
      return Response.json(await editMember(workspace,req,id,body),{headers});
    if(parts.length===1 && parts[0]==='email-delivery') {
      const retry=req.method==='POST';
      if(req.method==='DELETE') throw absent();
      const counts=await transaction(retry,async db=>{
        const ctx=retry
          ? await protectedWriteContext(db,workspace,req,{authorize:ctx=>insist(manager(requireUser(ctx).role))})
          : await context(db,workspace,req,false);
        return emailCounts(ctx,retry);
      });
      const preview=!publishedEmailRuntime();
      if(preview && retry && mailEnabled()) after(async()=>{
        await drainFeedbackEmail().catch(()=>console.error('Echo could not drain preview feedback email.'));
      });
      const scheduled=retry?await ensureEmailSchedule(true):await emailScheduleStatus();
      return Response.json({counts,scheduled,preview},{headers});
    }
    // These mutations can invalidate a queued recipient while dispatch is using it.
    const boardAccessChange=resource==='boards' && id && (!action || action==='grants');
    const voteRemoval=action==='vote' && typeof body==='object' && body!==null && 'active' in body && body.active===false;
    const postEligibilityChange=resource==='posts' && id && (voteRemoval || action==='merge' || action==='unmerge' || action==='archive');
    const preferenceChange=resource==='email-preference' && !id;
    const changesFeedbackEligibility=req.method==='POST' && parts.length<=3 && Boolean(boardAccessChange || postEligibilityChange || preferenceChange);
    const requiredRole=boardAccessChange?'admin':preferenceChange?'customer':undefined;
    const result=await transaction(mutate,async db=>{
      const ctx=mutate && !uploadId
        ? await protectedWriteContext(db,workspace,req,{
          changesFeedbackEligibility,
          authorize:changesFeedbackEligibility && requiredRole ? ctx=>insist(requireUser(ctx).role===requiredRole) : undefined,
        })
        : await context(db,workspace,req,mutate);
      if(uploadId) return upload(ctx,uploadId,body);
      return mutate?write(ctx,req,parts,body):read(ctx,parts,new URL(req.url).searchParams);
    });
    if(result && 'emailQueued' in result && 'staffEmailCapped' in result) {
      const {staffEmailCapped,...response}=result;
      if(Number(response.emailQueued)>0 || staffEmailCapped===true) after(async()=>{
        if(publishedEmailRuntime()) {
          if(!await ensureEmailSchedule()) console.error('Echo feedback email is queued while scheduling is unavailable.');
        } else if(mailEnabled()) {
          await drainFeedbackEmail().catch(()=>console.error('Echo could not drain preview feedback email.'));
        }
      });
      return Response.json(response,{headers});
    }
    return result instanceof Response?result:Response.json(result,{headers});
  } catch(error) {
    if(error instanceof Problem) return Response.json({error:error.message},{status:error.status,headers});
    const code=typeof error==='object' && error!==null && 'code' in error?error.code:undefined;
    if(code==='23505') return Response.json({error:'That name or slug is already in use. Choose another.'},{status:409,headers});
    console.error('Echo request failed',code??(error instanceof Error?error.name:'unknown'));
    return Response.json({error:'The workspace could not complete this request. Try again.'},{status:503,headers});
  }
}
export const GET=(req:Request,params:Params)=>handle(req,params,false);
export const POST=(req:Request,params:Params)=>handle(req,params,true);
export const DELETE=(req:Request,params:Params)=>handle(req,params,true);
