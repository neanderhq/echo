import { changePassword, saveName } from '../../../../../lib/echo/account';
import { embedSites, saveEmbedSite } from '../../../../../lib/echo/embed';
import { addVoter, removeVoter, voters } from '../../../../../lib/echo/voters';
import { createCustomerSignin, customerSignin, revokeCustomerSignin } from '../../../../../lib/echo/customer-signin';
import { after } from 'next/server';
import { answer,problem,sendPreviewEmail,resultHeaders as headers } from '../../../../../lib/echo/respond';
import { viewerEmail } from '../../../../../lib/echo/team';
import { emailCounts, emailPreference } from '../../../../../lib/echo/feedback-email';
import { emailScheduleStatus,ensureEmailSchedule,publishedEmailRuntime } from '../../../../../lib/echo/email-schedule';
import { authenticate,context,protectedWriteContext,sameOrigin } from '../../../../../lib/echo/auth';
import { absent,insist,readBody,requireUser,slug,transaction,validate,type Context } from '../../../../../lib/echo/db';
import { boards,csvCell,dashboard,detail,listPosts,tags } from '../../../../../lib/echo/feedback-read';
import { archive,authorizeUpload,comment,createPost,editPost,feedbackPreference,file,merge,removeComment,statusEmailPreview,triage,upload } from '../../../../../lib/echo/feedback-write';
import { candidateEvidence,captureSupport,linkEvidence,supportObservations } from '../../../../../lib/echo/evidence';
import { candidateRanking,saveCandidateScore,savePrioritizationSettings } from '../../../../../lib/echo/prioritization';
import { mailEnabled } from '../../../../../lib/echo/mail';
import { logoAddress, saveCompany, saveLogo } from '../../../../../lib/echo/logo';
import { cancelInvitation, invite, pendingInvitations } from '../../../../../lib/echo/onboarding';
import { manager,staff } from '../../../../../lib/echo/model';
import { customerContent,deletePost,eraseCustomer } from '../../../../../lib/echo/removal';
import { activity,archiveBoard,boardGrants,changeBoard,changeCategory,deleteRelease,orderBoards,readNotices,unreadNotices,editMember,memberOptions,members,notices,publishRelease,releases,saveBoard,saveRelease } from '../../../../../lib/echo/workspace';

type Params={ params:Promise<{workspace:string;resource?:string[]}> };
async function read(ctx:Context,parts:string[],query:URLSearchParams) {
  const [resource,id,action]=parts;
  if(parts.length>3) throw absent();
  if(!resource) return {workspace:{slug:ctx.workspace.slug,name:ctx.workspace.name},
    viewer:ctx.viewer&&(staff(ctx.viewer.role)?{...ctx.viewer,email:await viewerEmail(ctx)}:ctx.viewer),boards:await boards(ctx),verifiedSignup:mailEnabled(),logo:await logoAddress(ctx)};
  if(resource==='dashboard' && !id) return dashboard(ctx);
  if(resource==='tags' && !id) return tags(ctx);
  if(resource==='boards' && id && action==='grants') return boardGrants(ctx,id);
  if(resource==='posts' && !action) {
    const staffView=query.get('staff')==='1';
    query.delete('staff');
    return id?detail(ctx,id,staffView,query):listPosts(ctx,query,staffView?'staff':'portal');
  }
  if(resource==='prioritization' && !id) return candidateRanking(ctx,query);
  if(resource==='support-observations' && !id) return supportObservations(ctx,query);
  if(resource==='posts' && id && action==='evidence') return candidateEvidence(ctx,id);
  if(resource==='posts' && id && action==='voters') return voters(ctx,id,query);
  if(resource==='posts' && id && action==='status-email-preview') return statusEmailPreview(ctx,id);
  if(resource==='release-options' && !id) {
    insist(manager(requireUser(ctx).role));
    return listPosts(ctx,query,'release-options');
  }
  if(resource==='roadmap' && !id) return listPosts(ctx,query,'roadmap');
  if(resource==='releases' && !action) return releases(ctx,id,query.get('staff')==='1');
  if(resource==='invitations' && !id) return pendingInvitations(ctx);
  if(resource==='staff' && !id) return memberOptions(ctx);
  if(resource==='members' && id && action==='content') return customerContent(ctx,id);
  if(resource==='members' && !id) return members(ctx,query);
  if(resource==='files' && id && !action) return file(ctx,id,false);
  if(resource==='notices' && id==='unread' && !action) return unreadNotices(ctx);
  if(resource==='notices' && !id) return notices(ctx);
  if(resource==='email-preference' && !id) return emailPreference(ctx);
  if(resource==='activity' && !id) return activity(ctx,query);
  if(resource==='customer-signin' && !id) return customerSignin(ctx);
  if(resource==='embed-sites' && !id) return embedSites(ctx);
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
        case 'edit': if(!child) return editPost(ctx,id,value); break;
        case 'triage': if(!child) return triage(ctx,id,value); break;
        case 'merge': case 'unmerge': if(!child) return merge(ctx,id,value,action==='unmerge'); break;
        case 'archive': if(!child) return archive(ctx,id,value); break;
      }
    }
  }
  if(resource==='account' && !id && req.method==='POST') return saveName(ctx,value);
  if(resource==='company' && !id && req.method==='POST') return saveCompany(ctx,value);
  if(resource==='logo' && !id && req.method==='POST') return saveLogo(ctx,value);
  if(resource==='embed-sites' && !id && req.method==='POST') return saveEmbedSite(ctx,value);
  if(resource==='customer-signin' && req.method==='POST' && !child) {
    if(!id) return createCustomerSignin(ctx);
    if(action==='revoke') return revokeCustomerSignin(ctx,id);
  }
  if(resource==='boards' && req.method==='POST' && id && action==='categories' && child) return changeCategory(ctx,id,child,value);
  if(resource==='boards' && req.method==='POST' && !child) {
    if(id==='order' && !action) return orderBoards(ctx,value);
    if(id && action==='archive') return archiveBoard(ctx,id,value);
    if(!action) return saveBoard(ctx,id,value);
    if(id && (action==='categories'||action==='grants')) return changeBoard(ctx,id,action,value);
  }
  if(resource==='releases' && req.method==='POST' && !child) {
    if(!action) return saveRelease(ctx,id,value);
    if(id && action==='publication') return publishRelease(ctx,id,value);
    if(id && action==='delete') return deleteRelease(ctx,id,value);
  }
  if(resource==='invitations' && req.method==='POST' && id && action==='cancel' && !child) return cancelInvitation(ctx,id);
  if(resource==='notices' && req.method==='POST' && id==='read' && !action) return readNotices(ctx);
  if(resource==='notices' && req.method==='POST' && id && !action) return notices(ctx,id);
  if(resource==='posts' && req.method==='DELETE' && id && !action) return deletePost(ctx,id);
  if(resource==='posts' && req.method==='DELETE' && id && action==='comments' && child) return removeComment(ctx,id,child);
  if(resource==='posts' && req.method==='DELETE' && id && action==='voters' && child) return removeVoter(ctx,id,child);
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
    const body=mutate && req.method!=='DELETE'?await readBody(req,uploadId?2_820_000:resource==='logo'?300_000:32768):undefined;
    if(mutate && req.method==='POST' && resource==='auth' && id && parts.length===2) {
      if(id!=='login' && id!=='signup' && id!=='logout') throw absent();
      return await transaction(true,async db=>authenticate(await context(db,workspace,req,true),req,id,body));
    }
    if(mutate&&req.method==='POST'&&parts.length===1&&parts[0]==='invitations')
      return Response.json(await invite(workspace,req,body),{headers,status:202});
    if(mutate&&req.method==='POST'&&resource==='posts'&&id&&action==='voters'&&parts.length===3)
      return Response.json(await addVoter(workspace,req,id,body),{headers});
    if(mutate&&req.method==='POST'&&resource==='account'&&id==='password'&&parts.length===2)
      return Response.json(await changePassword(workspace,req,body),{headers});
    if(mutate&&req.method==='POST'&&resource==='members'&&id&&action==='erase'&&parts.length===3)
      return Response.json(await eraseCustomer(workspace,req,id,body),{headers});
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
      if(preview && retry && mailEnabled()) after(sendPreviewEmail);
      const scheduled=retry?await ensureEmailSchedule(true):await emailScheduleStatus();
      return Response.json({counts,scheduled,preview},{headers});
    }
    // These mutations can invalidate a queued recipient while dispatch is using it.
    const boardAccessChange=resource==='boards' && id && id!=='order' && (!action || action==='grants' || action==='archive');
    const voteRemoval=action==='vote' && typeof body==='object' && body!==null && 'active' in body && body.active===false;
    const postEligibilityChange=resource==='posts' && id && (voteRemoval || action==='merge' || action==='unmerge' || action==='archive' || action==='edit');
    const preferenceChange=resource==='email-preference' && !id;
    const commentRemoval=req.method==='DELETE' && resource==='posts';
    const changesFeedbackEligibility=commentRemoval || (req.method==='POST' && parts.length<=3 && Boolean(boardAccessChange || postEligibilityChange || preferenceChange));
    const requiredRole=boardAccessChange?'admin':undefined;
    const result=await transaction(mutate,async db=>{
      const ctx=mutate && !uploadId
        ? await protectedWriteContext(db,workspace,req,{
          changesFeedbackEligibility,
          authorize:commentRemoval ? ctx=>insist(action==='voters' ? staff(requireUser(ctx).role) : manager(requireUser(ctx).role)) : changesFeedbackEligibility && requiredRole ? ctx=>insist(requireUser(ctx).role===requiredRole) : undefined,
        })
        : await context(db,workspace,req,mutate);
      if(uploadId) return upload(ctx,uploadId,body);
      return mutate?write(ctx,req,parts,body):read(ctx,parts,new URL(req.url).searchParams);
    });
    return answer(result);
  } catch(error) {
    return problem(error);
  }
}
export const GET=(req:Request,params:Params)=>handle(req,params,false);
export const POST=(req:Request,params:Params)=>handle(req,params,true);
export const DELETE=(req:Request,params:Params)=>handle(req,params,true);
