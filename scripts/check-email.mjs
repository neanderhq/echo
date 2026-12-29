import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { galleryBrowser } from './gallery-browser.mjs';
import { expect } from '@playwright/test';
import { handler } from '../functions/feedback-email/dispatch.mjs';
import { checkReviewerNotifications, reviewPostActions } from '../.neander/certify.mjs';
import { checkEmailFormat } from './check-email-format.mjs';

const workspace='mail-workshop';
const longWorkspaceName='W'.repeat(80);
const portal='/w/'+workspace;
const apiRoot='/api/echo/'+workspace;
// Customers have a session of the public page, which has its own routes.
const rootFor=(person,slug=workspace)=>(person.portal?'/api/portal/':'/api/echo/')+slug;
const email=handle=>handle+'@workshop.example';
const password='echo-mail-fixture-'+randomUUID();
const size={width:375,height:812};

export async function checkEmail(origin, mailbox, check, {sql,awsFixture,dispatchArn,restart}) {
  const browser=await galleryBrowser();
  const accountIds={};
  const resultDir='test-results/';
  const errors=[];
  let schedule;
  async function mode(mode){
    const response=await fetch(awsFixture,{method:'POST',body:JSON.stringify({mode}),signal:AbortSignal.timeout(3000)});
    assert.equal(response.status,200);
    return response.json();
  }
  async function heldResponses(){
    const response=await fetch(awsFixture,{signal:AbortSignal.timeout(1000)});
    assert.equal(response.status,200);
    return (await response.json()).heldResponses;
  }
  async function runSchedule(){
    process.env.ECHO_DISPATCH_URL=origin+'/api/email/dispatch';
    const response=await handler(JSON.parse(schedule.Target.Input));
    assert.deepEqual(response,{status:200});
  }
  async function request(ctx,path,data,status=200,originHeader=origin) {
    const options={headers:{Origin:originHeader,'Content-Type':'application/json'},failOnStatusCode:false};
    const response=data===undefined?await ctx.request.get(origin+path,options):await ctx.request.post(origin+path,{...options,data});
    const result=await response.json();
    assert.equal(response.status(),status,JSON.stringify({path,result}));
    return result;
  }
  async function actor(viewport={width:1440,height:900}){
    const ctx=await browser.newContext({viewport});
    const page=await ctx.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    return {ctx,page,portal:false};
  }
  async function messages(){
    const response=await fetch(mailbox+'/api/v1/messages?limit=200',{signal:AbortSignal.timeout(3000)});
    return (await response.json()).messages;
  }
  async function readMessage(id){
    const response=await fetch(mailbox+'/api/v1/message/'+id,{signal:AbortSignal.timeout(3000)});
    return response.json();
  }
  async function signup(person,handle,kind='customer',targetWorkspace=workspace){
    await request(person.ctx,'/api/onboarding/'+kind,kind==='company'?{email:email(handle)}:
      {email:email(handle),workspace:targetWorkspace, ...(kind==='customer'?{board:'feature-requests'}:{})},202);
    const mail=(await messages()).find(row=>row.To.some(a=>a.Address===email(handle))&&
      row.Subject.includes(kind==='company'?'create a Neander Customer Feedback workspace':'Confirm your email for '));
    assert(mail,'missing verification email for '+handle);
    const text=(await readMessage(mail.ID)).Text;
    const link=new URL(text.match(/https?:\/\/[^\s]+#token=[\w-]{43}/)[0]);
    const data={token:new URLSearchParams(link.hash.slice(1)).get('token'),name:handle,password};
    const joined=await request(person.ctx,'/api/onboarding/complete',kind==='company'?{...data,workspaceName:longWorkspaceName,slug:targetWorkspace}:data);
    accountIds[handle]=joined.viewer.id;
    person.portal=kind==='customer';
  }
  const api=(person,path,data,status)=>request(person.ctx,rootFor(person)+path,data,status);
  const createBoard=(owner,name,slug,audience)=>api(owner,'/boards',{name,slug,audience,description:'Fictional feedback for Mail Workshop.'});
  const addPost=(person,board,title)=>api(person,'/posts',{board,title,category:null,body:'Help the fictional customer team keep track of progress.',key:randomUUID()});
  const addComment=(person,post,body,{parent=null,internal=false,key=randomUUID()}={})=>api(person,'/posts/'+post+'/comments',{body,parent,internal,key});
  const interact=(person,post,kind,active=true)=>api(person,'/posts/'+post+'/'+kind,{active});
  async function statusPayload(owner,id,status,notifyCustomers=true){
    const {post}=await api(owner,'/posts/'+id+'?staff=1');
    return {version:post.version,status,priority:'normal',owner:null,category:null,tags:['Priority research'],notifyCustomers};
  }
  async function status(owner,id,value,notifyCustomers=true){
    return api(owner,'/posts/'+id+'/triage',await statusPayload(owner,id,value,notifyCustomers));
  }
  async function feedback() {
    return (await messages()).filter(row=>row.To.some(recipient=>recipient.Address.endsWith('@workshop.example')) &&
      ['Your feedback has a new update','New reply to your comment','Feedback status changed'].includes(row.Subject));
  }
  const recipients=(rows,subject)=>rows.filter(row=>row.Subject===subject).flatMap(row=>row.To.map(a=>a.Address)).sort();
  function assertRecipients(rows,subject,handles){
    assert.deepEqual(recipients(rows,subject),handles.map(email).sort(),subject);
  }
  async function focusByTab(page,target){
    for(let i=0;i<50;i++){
      if(await target.evaluate(el=>document.activeElement===el)){
        assert(await target.evaluate(el=>el.matches(':focus-visible')),'expected visible keyboard focus');
        return;
      }
      await page.keyboard.press('Tab');
    }
    throw new Error('Keyboard target did not receive focus.');
  }
  async function noOverflow(page){
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'document overflows at 375px');
  }
  const states=post=>Object.fromEntries(sql("SELECT state,count(*) FROM feedback_emails WHERE post_id='"+post+"' GROUP BY state")
    .split('\n').filter(Boolean).map(line=>{const [state,count]=line.split('|');return [state,Number(count)];}));
  async function checkWriteDuringDelivery(post, checkWhileHeld) {
    await mode('hold-response');
    const drain=runSchedule();
    const pending=[drain];
    void drain.catch(()=>{});
    try {
      await expect.poll(heldResponses,{timeout:2000}).toBe(1);
      const checks=checkWhileHeld();
      pending.push(checks);
      const completed=await Promise.race([checks.then(()=>true),setTimeout(2000,false,{ref:false})]);
      assert(completed,'Requests must complete promptly while feedback delivery is held.');
      assert.equal(await heldResponses(),1);
      assert.deepEqual(states(post),{sending:1});
    } finally {
      await mode('normal');
      await Promise.allSettled(pending);
    }
    await drain;
    assert.deepEqual(states(post),{accepted:1});
  }
  const setWorkspaceName=name=>sql("UPDATE workspaces SET name='"+name+"' WHERE slug='"+workspace+"'");
  try {
    const admin=await actor(size), author=await actor(), voter=await actor(size), follower=await actor();
    const parent=await actor(), visitor=await actor(size), legacy=await actor(), outsider=await actor();
    await signup(admin,'owner','company');
    assert.equal(sql("SELECT name FROM workspaces WHERE slug='"+workspace+"'"),longWorkspaceName);
    // Keep the normal app layout fixture independent of the email width edge case.
    setWorkspaceName('Mail Workshop');
    const board=(await createBoard(admin,'Feature requests','feature-requests','public')).id;
    const restricted=(await createBoard(admin,'Customer council','council','custom')).id;
    const privateBoard=(await createBoard(admin,'Staff planning','staff-planning','staff')).id;
    for(const [person,handle] of [[author,'author'],[voter,'voter'],[follower,'follower'],[parent,'parent'],[legacy,'legacy']]) await signup(person,handle);
    const foreignWorkspace='outside-mail';
    await request(outsider.ctx,'/api/onboarding/company',{email:email('outsider')},202);
    const other=(await messages()).find(m=>m.To.some(a=>a.Address===email('outsider')));
    const otherToken=(await readMessage(other.ID)).Text.match(/#token=([\w-]{43})/)[1];
    await request(outsider.ctx,'/api/onboarding/complete',{token:otherToken,workspaceName:'Outside Mail',slug:foreignWorkspace,name:'Outside Member',password});
    const foreignApi=(person,path,data)=>request(person.ctx,rootFor(person,foreignWorkspace)+path,data);
    const foreignBoard=(await foreignApi(outsider,'/boards',
      {name:'Feature requests',slug:'feature-requests',audience:'public',description:''})).id;
    const voterElsewhere=await actor();
    const existingMailIds=new Set((await messages()).map(row=>row.ID));
    await request(voterElsewhere.ctx,'/api/onboarding/customer',{workspace:foreignWorkspace,board:'feature-requests',email:email('voter')},202);
    const otherVoterLink=(await messages()).find(row=>!existingMailIds.has(row.ID)&&row.To.some(a=>a.Address===email('voter')));
    assert(otherVoterLink);
    const otherVoterToken=(await readMessage(otherVoterLink.ID)).Text.match(/#token=([\w-]{43})/)[1];
    await request(voterElsewhere.ctx,'/api/onboarding/complete',{token:otherVoterToken,password});
    voterElsewhere.portal=true;
    sql("UPDATE accounts SET email_verified_at=NULL WHERE id='"+accountIds.legacy+"'");
    await api(outsider,'/email-preference',{enabled:false},401);
    await api(voter,'/email-delivery',undefined,404);
    await api(admin,'/email-preference',undefined,403);
    assert.equal((await fetch(origin+'/api/email/dispatch',{method:'POST'})).status,404);
    assert.equal((await fetch(origin+'/api/email/dispatch',{method:'POST',headers:{Authorization:'Bearer invalid'}})).status,404);
    for(let i=0;i<20;i++){
      schedule=(await mode('normal')).schedule;
      if(schedule)break;
      await setTimeout(200);
    }
    assert(schedule,'normal startup requested a managed schedule');
    assert.equal(schedule.Target.Arn,dispatchArn);
    assert.equal(schedule.GroupName,'echo-fixture');
    assert.equal(schedule.ScheduleExpression,'rate(1 minute)');
    assert.equal(schedule.State,'ENABLED');
    assert.equal((await api(admin,'/email-delivery')).scheduled,true);

    const post=(await addPost(author,board,'Export a monthly activity summary')).id;
    await interact(author,post,'vote',false);
    await interact(voter,post,'vote');
    await interact(follower,post,'follow');
    await interact(legacy,post,'vote');
    await api(outsider,'/posts/'+post+'/vote',{active:true},401);
    const parentComment=(await addComment(parent,post,'Could this exclude archived work?')).id;
    const key=randomUUID();
    const announcement=await addComment(admin,post,'Our public progress update.',{key});
    assert.equal(announcement.emailQueued,2);
    assert.deepEqual(await addComment(admin,post,'Our public progress update.',{key}),{id:announcement.id,emailQueued:0});
    await api(admin,'/posts/'+post+'/comments/'+announcement.id,{body:'Corrected update.',version:1});
    assert.equal((await addComment(admin,post,'Private internal strategy.',{internal:true})).emailQueued,0);
    assert.equal((await addComment(admin,post,'Yes, it can.',{parent:parentComment})).emailQueued,1);
    assert.equal((await addComment(parent,post,'A self reply.',{parent:parentComment})).emailQueued,0);
    assert.equal((await status(admin,post,'planned',false)).emailQueued,0);

    await admin.page.goto(origin+portal+'/staff/post/'+post);
    await admin.page.getByRole('button',{name:'Edit triage'}).click();
    const triage=admin.page.getByRole('dialog');
    await triage.getByRole('combobox',{name:'Status'}).click();
    await admin.page.getByRole('option',{name:'Complete',exact:true}).click();
    await expect(triage.getByRole('checkbox',{name:'Email eligible voters'})).toBeChecked();
    await expect(triage.getByText('1 eligible voter.',{exact:true})).toBeVisible();
    await noOverflow(admin.page);
    await admin.page.screenshot({path:resultDir+'email-triage-phone.png'});
    await triage.getByRole('button',{name:'Save triage'}).click();
    await expect(admin.page.getByText('1 feedback email queued.')).toBeVisible();
    await expect(triage).toBeHidden();
    await expect(admin.page.getByText('Complete',{exact:true})).toBeVisible();
    await api(admin,'/posts/'+post+'/triage',{version:1,status:'complete',priority:'normal',category:null,owner:null,tags:[],notifyCustomers:true},409);
    assert.equal((await status(admin,post,'complete')).emailQueued,0);
    assert.deepEqual(states(post),{queued:4});
    assert.equal((await feedback()).length,0);
    setWorkspaceName(longWorkspaceName);
    await Promise.all([runSchedule(),runSchedule()]);
    setWorkspaceName('Mail Workshop');
    let received=await feedback();
    assert.equal(received.length,4);
    assert.deepEqual(states(post),{accepted:4});
    assertRecipients(received,'Your feedback has a new update',['author','voter']);
    assertRecipients(received,'New reply to your comment',['parent']);
    assertRecipients(received,'Feedback status changed',['voter']);
    check('email-events');
    for(const [subject,kind,action] of [
      ['Your feedback has a new update','feedback-announcement','The team posted an update.'],
      ['New reply to your comment','discussion-reply','Someone replied to your comment.'],
      ['Feedback status changed','status-change','The request moved to Complete.'],
    ]){
      const delivered=await readMessage(received.find(row=>row.Subject===subject).ID);
      const unsubscribe=delivered.Text.match(/https?:\/\/[^\s]+/g)?.[1];
      assert.equal(new URL(unsubscribe).origin,origin);
      assert.equal(new URL(unsubscribe).pathname,'/email/unsubscribe');
      assert.match(new URL(unsubscribe).hash,/^#token=[0-9a-f-]{36}$/);
      await checkEmailFormat(browser,kind,delivered,{
        copy:[longWorkspaceName,action,'Export a monthly activity summary','View feedback','Unsubscribe from feedback emails'],
        links:[{label:'View feedback',href:origin+portal+'/post/'+post},{label:'Unsubscribe from feedback emails',href:unsubscribe}],
      });
    }
    check('three feedback email alternatives and actions');

    const update=received.find(row=>row.Subject==='Feedback status changed');
    const message=await readMessage(update.ID);
    assert(message.Text.includes(longWorkspaceName));
    assert.match(message.Text,/moved to Complete/);
    assert.match(message.Text,/Export a monthly activity summary/);
    assert.doesNotMatch(message.Text,/Priority research|strategy|Corrected update/);
    assert(update.From.Address==='echo@sender.example');
    assert.match(message.HTML,/View feedback/);
    assert.match(message.HTML,/Unsubscribe from feedback emails/);
    const [postLink,optOut]=message.Text.match(/http[^\s]+/g);
    assert.equal(postLink,origin+portal+'/post/'+post);
    assert.equal(new URL(optOut).pathname,'/email/unsubscribe');
    await voter.page.goto(postLink);
    await expect(voter.page.getByRole('heading',{name:'Export a monthly activity summary'})).toBeVisible();
    await noOverflow(voter.page);
    await visitor.page.goto(optOut);
    await expect(visitor.page.getByRole('heading',{name:'Unsubscribe from feedback emails'})).toBeVisible();
    assert.equal((await api(voter,'/email-preference')).enabled,true);
    await noOverflow(visitor.page);
    await expect(visitor.page.getByRole('button',{name:'Unsubscribe',exact:true})).toBeEnabled();
    await visitor.page.screenshot({path:resultDir+'email-unsubscribe-phone.png',animations:'disabled'});
    await focusByTab(visitor.page,visitor.page.getByRole('button',{name:'Unsubscribe',exact:true}));
    await visitor.page.keyboard.press('Enter');
    await expect(visitor.page.getByRole('heading',{name:'You’re unsubscribed'})).toBeVisible();
    assert.equal((await api(voter,'/email-preference')).enabled,false);
    assert.equal((await foreignApi(voterElsewhere,'/email-preference')).enabled,true);
    await interact(voter,post,'follow');
    assert.equal((await status(admin,post,'review')).emailQueued,0);
    assert((await api(voter,'/notices')).some(row=>row.event==='status'));
    assert.equal((await feedback()).length,4);

    const notifications=voter.page.getByRole('button',{name:'Notifications',exact:true});
    await focusByTab(voter.page,notifications);
    await voter.page.keyboard.press('Enter');
    const modal=voter.page.getByRole('dialog');
    const toggle=modal.getByRole('switch',{name:'Feedback emails'});
    await expect(toggle).not.toBeChecked();
    await focusByTab(voter.page,toggle);
    await voter.page.keyboard.press('Space');
    const save=modal.getByRole('button',{name:'Save email settings'});
    await focusByTab(voter.page,save);
    await voter.page.screenshot({path:resultDir+'email-preferences-keyboard.png',animations:'disabled'});
    await voter.page.keyboard.press('Enter');
    await expect(modal.getByText('Email settings saved.')).toBeVisible();
    await noOverflow(voter.page);
    await voter.page.keyboard.press('Escape');
    await expect(notifications).toBeFocused();
    assert.equal((await api(voter,'/email-preference')).enabled,true);
    await visitor.page.goto(optOut);
    await visitor.page.getByRole('button',{name:'Unsubscribe',exact:true}).click();
    await expect(visitor.page.getByText('This link has already been used or your email settings have changed.')).toBeVisible();
    assert.equal((await api(voter,'/email-preference')).enabled,true);
    await request(visitor.ctx,'/api/email/unsubscribe',{token:randomUUID()},404);
    await request(visitor.ctx,'/api/email/unsubscribe',{token:randomUUID()},403,'https://elsewhere.example');
    assert((await api(follower,'/notices')).length>0);
    check('email-preferences');
    check('email-phone');
    check('email-keyboard');

    const grant=(person,active,version,status)=>api(admin,'/boards/'+restricted+'/grants',{account:accountIds[person],active,version},status);
    await grant('author',true,1);
    await grant('voter',true,2);
    const restrictedPost=(await addPost(author,restricted,'Confidential prototype fixture')).id;
    await interact(voter,restrictedPost,'vote');
    const staffPost=(await addPost(admin,privateBoard,'Internal launch fixture')).id;
    assert.equal((await addComment(admin,staffPost,'Staff update.')).emailQueued,0);
    const staffDuplicate=(await addPost(admin,privateBoard,'Internal launch duplicate')).id;
    await api(admin,'/posts/'+staffDuplicate+'/merge',{target:staffPost,version:1,targetVersion:1});
    await api(voter,'/posts/'+staffPost,undefined,404);
    assert.deepEqual(await api(admin,'/posts/'+staffPost+'/status-email-preview'),{eligibleRecipients:0});
    await admin.page.goto(origin+portal+'/staff/post/'+staffPost);
    await admin.page.getByRole('button',{name:'Edit triage'}).click();
    await triage.getByRole('combobox',{name:'Status'}).click();
    await admin.page.getByRole('option',{name:'Planned',exact:true}).click();
    await expect(triage.getByText('This staff-only board is hidden from customers.')).toBeVisible();
    await triage.getByRole('button',{name:'Save triage'}).click();
    await expect(admin.page.getByText('Status updated. No customers were eligible for email.')).toBeVisible();
    assert.deepEqual(states(staffPost),{});
    assert.equal((await addComment(admin,restrictedPost,'A sensitive statement visible only on the board.')).emailQueued,2);
    await grant('voter',false,3);
    await api(voter,'/posts/'+restrictedPost,undefined,404);
    await runSchedule();
    assert.deepEqual(states(restrictedPost),{accepted:1,suppressed:1});
    received=await feedback();
    const newest=await Promise.all(received.filter(row=>row.To.some(a=>a.Address===email('author'))).map(row=>readMessage(row.ID)));
    const restrictedMessage=newest.find(mail=>mail.Text.includes(restrictedPost));
    assert(restrictedMessage);
    assert.doesNotMatch(restrictedMessage.Text,/Confidential prototype|sensitive statement|Customer council/);
    await api(outsider,'/posts/'+restrictedPost,undefined,404);
    const privateParent=await addComment(author,restrictedPost,'Private question from the granted customer.');
    const privateReply=await addComment(admin,restrictedPost,'Private reply from the team.',{parent:privateParent.id});
    assert.equal(privateReply.emailQueued,1);
    setWorkspaceName(longWorkspaceName);
    await runSchedule();
    setWorkspaceName('Mail Workshop');
    const privateRow=(await feedback()).find(row=>row.Subject==='New reply to your comment'&&row.To.some(a=>a.Address===email('author')));
    assert(privateRow);
    const privateMessage=await readMessage(privateRow.ID);
    for(const alternative of [privateMessage.Text,privateMessage.HTML]){
      assert.doesNotMatch(alternative,/Confidential prototype|Private question|Private reply|Customer council/);
    }
    const privateUnsubscribe=privateMessage.Text.match(/https?:\/\/[^\s]+/g)[1];
    await checkEmailFormat(browser,'restricted-discussion-reply',privateMessage,{
      copy:[longWorkspaceName,'There is an update to a request you can access.'],
      links:[{label:'View feedback',href:origin+portal+'/post/'+restrictedPost},
        {label:'Unsubscribe from feedback emails',href:privateUnsubscribe}],
    });
    check('feedback email fits a maximum-length workspace name, including restricted-board reply');

    const duplicate=(await addPost(voter,board,'Duplicate voter fixture')).id;
    const canonical=(await addPost(author,board,'Canonical voter fixture')).id;
    await api(admin,'/posts/'+duplicate+'/merge',{target:canonical,version:1,targetVersion:1});
    assert.equal((await status(admin,canonical,'planned')).emailQueued,2);
    await interact(voter,canonical,'vote',false);
    await runSchedule();
    assert.deepEqual(states(canonical),{accepted:1,suppressed:1});
    const archived=(await addPost(author,board,'Archive before delivery fixture')).id;
    await status(admin,archived,'planned');
    const archivedVersion=(await api(admin,'/posts/'+archived+'?staff=1')).post.version;
    await api(admin,'/posts/'+archived+'/archive',{version:archivedVersion,archived:true});
    await runSchedule();
    assert.deepEqual(states(archived),{suppressed:1});

    const suppressed=(await addPost(author,board,'Preference and access changes')).id;
    await interact(voter,suppressed,'vote');
    await interact(parent,suppressed,'vote');
    assert.equal((await status(admin,suppressed,'planned')).emailQueued,3);
    await api(author,'/email-preference',{enabled:false});
    await api(author,'/email-preference',{enabled:true});
    const membership=(await api(admin,'/members?kind=customer')).members;
    await api(admin,'/members/'+accountIds.voter,{role:'contributor',active:true,version:membership.find(m=>m.id===accountIds.voter).version});
    await api(admin,'/members/'+accountIds.parent,{role:'customer',active:false,version:membership.find(m=>m.id===accountIds.parent).version});
    const priorLength=(await feedback()).length;
    await runSchedule();
    assert.deepEqual(states(suppressed),{suppressed:3});
    assert.equal((await feedback()).length,priorLength);
    await api(voter,'/email-preference',undefined,401);
    voter.portal=false;
    const {viewer: promotedVoter}=await api(voter,'/auth/login',{email:email('voter'),password});
    assert.equal(promotedVoter.id,accountIds.voter);
    assert.equal(promotedVoter.role,'contributor');
    await api(voter,'/email-preference',undefined,403);
    assert.equal((await foreignApi(voterElsewhere,'/email-preference')).enabled,true);
    check('email-privacy');
    check('feedback email rechecks committed preference and access revocation before sending');

    const slowPost=(await addPost(author,board,'Feedback with a pending provider receipt')).id;
    assert.equal((await status(admin,slowPost,'planned')).emailQueued,1);
    const optOutAuthor=(status)=>api(author,'/email-preference',{enabled:false},status);
    await checkWriteDuringDelivery(slowPost,async()=>{
      const [first,second,third,otherPreference]=await Promise.all([
        optOutAuthor(503),optOutAuthor(503),optOutAuthor(503),
        foreignApi(voterElsewhere,'/email-preference'),
      ]);
      for(const busy of [first,second,third]) assert.match(busy.error,/Try again shortly/);
      assert.equal(typeof otherPreference.enabled,'boolean');
      assert.equal((await api(author,'/email-preference')).enabled,true);
      assert((await addPost(author,board,'Independent feedback during delivery')).id);
    });
    const laterPost=(await addPost(author,board,'Feedback queued before retrying opt-out')).id;
    assert.equal((await status(admin,laterPost,'planned')).emailQueued,1);
    assert.equal((await optOutAuthor(200)).enabled,false);
    await runSchedule();
    assert.deepEqual(states(laterPost),{suppressed:1});
    await api(author,'/email-preference',{enabled:true});
    check('concurrent opt-outs return promptly during feedback delivery and another workspace can read');
    check('an opt-out retried after delivery suppresses a later queued email');

    const slowRestrictedPost=(await addPost(author,restricted,'Restricted feedback with a pending provider receipt')).id;
    assert.equal((await status(admin,slowRestrictedPost,'planned')).emailQueued,1);
    await checkWriteDuringDelivery(slowRestrictedPost,async()=>{
      assert.match((await grant('author',false,4,503)).error,/Try again shortly/);
      await api(author,'/posts/'+slowRestrictedPost);
      assert((await addPost(author,board,'Independent feedback during board access revocation')).id);
    });
    await grant('author',false,4);
    await api(author,'/posts/'+slowRestrictedPost,undefined,404);
    check('board grant revocation can retry after feedback delivery while unrelated writes commit');

    await mode('schedule-unavailable');
    assert.equal((await api(admin,'/email-delivery')).scheduled,false);
    await mode('normal');
    assert.equal((await api(admin,'/email-delivery')).scheduled,true);

    const interrupted=(await addPost(author,board,'Check an interrupted acknowledgement after restart')).id;
    await status(admin,interrupted,'complete');
    assert.deepEqual(states(interrupted),{queued:1});
    const delivery=await api(admin,'/email-delivery',{});
    assert.equal(delivery.counts.find(row=>row.state==='failed')?.count??0,0);
    const disabled=await mode('disable-schedule');
    assert.equal(disabled.schedule.State,'DISABLED');
    await admin.page.goto(origin+portal+'/staff/post/'+interrupted);
    await admin.page.getByRole('button',{name:'Notifications',exact:true}).click();
    await admin.page.getByRole('button',{name:'View email delivery'}).click();
    const restoreSchedule=admin.page.getByRole('button',{name:'Restore delivery schedule',exact:true});
    await expect(restoreSchedule).toBeEnabled();
    const refreshed=admin.page.waitForResponse(response=>new URL(response.url()).pathname===apiRoot+'/email-delivery' &&
      response.request().method()==='GET');
    await admin.page.getByRole('button',{name:'Refresh status',exact:true}).click();
    assert.equal((await (await refreshed).json()).scheduled,false);
    assert.equal((await mode('normal')).scheduleWrites,disabled.scheduleWrites);
    await restoreSchedule.click();
    await expect(admin.page.getByText('The delivery schedule is active.')).toBeVisible();
    assert.equal((await mode('normal')).scheduleWrites,disabled.scheduleWrites+1);
    assert.deepEqual(states(interrupted),{queued:1});

    await mode('lose-response');
    const beforeLoss=(await feedback()).length;
    await runSchedule();
    assert.deepEqual(states(interrupted),{uncertain:1});
    assert.equal((await feedback()).length,beforeLoss+1);

    const longTitle='Export alerts <b> for the 東京 team '+ 'Interoperability'.repeat(4);
    const retry=(await addPost(author,board,longTitle)).id;
    await mode('throttle');
    await status(admin,retry,'planned');
    await runSchedule();
    assert.deepEqual(states(retry),{queued:1});
    assert.equal(sql("SELECT attempts FROM feedback_emails WHERE post_id='"+retry+"'"),'1');
    await restart();
    await mode('normal');
    sql("UPDATE feedback_emails SET due_at=now() WHERE post_id='"+retry+"'");
    await Promise.all([runSchedule(),runSchedule()]);
    assert.deepEqual(states(retry),{accepted:1});
    assert.deepEqual(states(interrupted),{uncertain:1});
    assert.equal((await feedback()).length,beforeLoss+2);
    check('restart and concurrent claims preserve pending and interrupted sends');
    const escaped=await readMessage((await feedback())[0].ID);
    assert.match(escaped.HTML,/Export alerts &lt;b&gt; for the 東京 team/);
    assert.doesNotMatch(escaped.HTML,/<b> for the 東京 team/);
    const unsubscribe=escaped.Text.match(/https?:\/\/[^\s]+/g)[1];
    await checkEmailFormat(browser,'status-change-long',escaped,{
      copy:[longTitle,'The request moved to Planned.'],
      links:[{label:'View feedback',href:origin+portal+'/post/'+retry},{label:'Unsubscribe from feedback emails',href:unsubscribe}],
    });

    await mode('reject');
    await status(admin,retry,'progress');
    await runSchedule();
    assert.deepEqual(states(retry),{accepted:1,failed:1});
    await mode('normal');
    await api(admin,'/email-delivery',{});
    await runSchedule();
    assert.deepEqual(states(retry),{accepted:2});

    await mode('lose-response');
    await status(admin,retry,'complete');
    await runSchedule();
    assert.deepEqual(states(retry),{accepted:2,uncertain:1});
    const afterLoss=(await feedback()).length;
    await mode('normal');
    const recovery=(await addPost(author,board,'Recover an interrupted claim')).id;
    await status(admin,recovery,'progress');
    sql("UPDATE feedback_emails SET state='sending',claimed_at=now()-interval '3 minutes' WHERE post_id='"+recovery+"'");
    await restart();
    await api(admin,'/email-delivery',{});
    await runSchedule();
    assert.deepEqual(states(recovery),{uncertain:1});
    assert.equal((await feedback()).length,afterLoss);
    assert.equal((await api(admin,'/email-delivery')).counts.find(row=>row.state==='uncertain').count,3);
    check('email-delivery');

    const desktop=await actor();
    await api(desktop,'/auth/login',{email:email('owner'),password});
    await desktop.page.goto(origin+portal+'/staff/post/'+post);
    await desktop.page.getByRole('button',{name:'Notifications',exact:true}).click();
    await desktop.page.getByRole('button',{name:'View email delivery'}).click();
    await expect(desktop.page.getByText('The delivery schedule is active.')).toBeVisible();
    await expect(desktop.page.getByText('Unconfirmed by email provider')).toBeVisible();
    await desktop.page.screenshot({path:resultDir+'email-delivery-desktop.png'});
    await desktop.page.goto(mailbox+'/view/'+update.ID);
    const emailFrame=desktop.page.frameLocator('iframe').first();
    await expect(emailFrame.getByRole('link',{name:'View feedback'})).toHaveAttribute('href',postLink);
    await desktop.page.screenshot({path:resultDir+'feedback-email-mailbox.png',animations:'disabled'});
    await desktop.page.setViewportSize(size);
    await expect(emailFrame.getByRole('link',{name:'Unsubscribe from feedback emails'})).toBeVisible();
    await desktop.page.screenshot({path:resultDir+'feedback-email-mailbox-phone.png',animations:'disabled'});

    const budgetPost=(await addPost(author,board,'Feedback update budget')).id;
    const priorAdmissions=Number(sql(`
      SELECT count(*) FROM feedback_emails e JOIN workspaces w ON w.id=e.workspace_id
      WHERE w.slug='${workspace}' AND e.created_at>now()-interval '1 hour'
        AND e.customer_reply=false
    `));
    const remaining=30-priorAdmissions;
    assert.ok(remaining>2);
    for(let i=1;i<remaining;i++){
      assert.equal((await status(admin,budgetPost,i%2?'review':'planned')).emailQueued,1);
    }
    await interact(follower,budgetPost,'vote');
    assert.deepEqual(await api(admin,'/posts/'+budgetPost+'/status-email-preview'),{eligibleRecipients:2});
    assert.deepEqual(await status(admin,budgetPost,remaining%2?'review':'planned'),
      {id:budgetPost,emailQueued:1,emailOutcome:'partial'});
    assert.deepEqual(states(budgetPost),{queued:remaining});

    const disabledAtCapacity=await mode('disable-schedule');
    assert.equal(disabledAtCapacity.schedule.State,'DISABLED');
    await mode('schedule-unavailable');
    await restart();
    await mode('normal');
    assert.equal((await api(admin,'/email-delivery')).scheduled,false);
    const before=new Set((await api(author,'/notices')).map(notice=>notice.id));
    const body='The team will share the next update here.';
    const saved=await addComment(admin,budgetPost,body);
    assert.ok(saved.id);
    assert.deepEqual(saved,{id:saved.id,emailQueued:0});
    await expect.poll(async()=>(await api(admin,'/email-delivery')).scheduled).toBe(true);
    assert.equal((await mode('normal')).scheduleWrites,disabledAtCapacity.scheduleWrites+1);
    assert.deepEqual(states(budgetPost),{queued:remaining});
    check('a capped published update restores the schedule without admitting email');

    await admin.page.goto(origin+portal+'/staff/post/'+budgetPost);
    await admin.page.getByRole('button',{name:'Edit triage'}).click();
    await triage.getByRole('combobox',{name:'Status'}).click();
    await admin.page.getByRole('option',{name:'Complete',exact:true}).click();
    await expect(triage.getByText('2 eligible voters.',{exact:true})).toBeVisible();
    await triage.getByRole('button',{name:'Save triage'}).click();
    await expect(admin.page.getByText('Status updated. Could not queue feedback emails for eligible voters.')).toBeVisible();
    const updated=await api(author,'/posts/'+budgetPost);
    assert.equal(updated.post.status,'complete');
    assert.equal(updated.discussion.find(row=>row.id===saved.id)?.body,body);
    const notices=await api(author,'/notices');
    assert.deepEqual(notices.filter(row=>row.post_id===budgetPost&&!before.has(row.id)).map(row=>row.event).sort(),
      ['comment','status']);
    assert.deepEqual(states(budgetPost),{queued:remaining});

    sql(`
      WITH older_jobs AS (
        SELECT id,row_number() OVER (ORDER BY id) AS position FROM feedback_emails
        WHERE post_id='${budgetPost}' ORDER BY id LIMIT 2
      )
      UPDATE feedback_emails e SET created_at=now()-interval '2 hours',
        state=CASE WHEN older_jobs.position=1 THEN 'queued' ELSE 'sending' END,
        claimed_at=CASE WHEN older_jobs.position=2 THEN now() END
      FROM older_jobs WHERE e.id=older_jobs.id
    `);
    assert.deepEqual(states(budgetPost),{queued:remaining-1,sending:1});
    assert.equal((await addComment(admin,budgetPost,'The team is still working on this.')).emailQueued,0);
    assert.deepEqual(states(budgetPost),{queued:remaining-1,sending:1});

    sql(`UPDATE feedback_emails SET state='uncertain' WHERE post_id='${budgetPost}' AND state='sending'`);
    assert.equal((await addComment(admin,budgetPost,'Here is the latest update from the team.')).emailQueued,1);
    assert.deepEqual(states(budgetPost),{queued:remaining,uncertain:1});
    check('older queued and sending staff email count until they reach a terminal state');

    sql(`
      WITH recent_jobs AS (
        SELECT id,row_number() OVER (ORDER BY id) AS position FROM feedback_emails
        WHERE post_id='${budgetPost}' AND state='queued' AND created_at>now()-interval '1 hour'
        ORDER BY id LIMIT 2
      )
      UPDATE feedback_emails e SET state='failed',attempts=5,
        created_at=CASE WHEN recent_jobs.position=1 THEN now()-interval '2 hours' ELSE e.created_at END
      FROM recent_jobs WHERE e.id=recent_jobs.id;
      INSERT INTO feedback_emails(workspace_id,recipient_id,post_id,actor_id,event,event_key,status,
        preference_revision,customer_reply,state,attempts,created_at)
      SELECT workspace_id,recipient_id,post_id,actor_id,event,'older-staff-failure',status,
        preference_revision,false,'failed',5,now()-interval '3 hours'
      FROM feedback_emails WHERE post_id='${budgetPost}' AND event='status' LIMIT 1;
    `);
    assert.deepEqual(states(budgetPost),{queued:remaining-2,uncertain:1,failed:3});
    await api(admin,'/email-delivery',{});
    assert.deepEqual(states(budgetPost),{queued:remaining,uncertain:1,failed:1});
    assert.equal(sql(`
      SELECT count(*) FROM feedback_emails
      WHERE post_id='${budgetPost}' AND state='failed' AND created_at<now()-interval '1 hour'
    `),'1');
    await api(admin,'/email-delivery',{});
    assert.deepEqual(states(budgetPost),{queued:remaining,uncertain:1,failed:1});
    check('delivery retries use remaining staff capacity and preserve retries already counted');

    const foreignPost=(await foreignApi(voterElsewhere,'/posts',{
      board:foreignBoard,title:'Feedback from another workspace',body:'An update for the other workspace.',category:null,key:randomUUID(),
    })).id;
    assert.equal((await foreignApi(outsider,'/posts/'+foreignPost+'/comments',{
      body:'The team has an update.',parent:null,internal:false,key:randomUUID(),
    })).emailQueued,1);
    assert.deepEqual(states(foreignPost),{queued:1});
    for(let i=0;i<4&&states(foreignPost).queued;i++) await runSchedule();
    assert.deepEqual(states(foreignPost),{accepted:1});
    check('staff feedback email admissions stay bounded per workspace while product updates save');
    const reviewWorkspace = 'fictional-reviewer-notifications';
    const productLead = await actor(), firstSubmitter = await actor(), secondSubmitter = await actor(), optedOut = await actor();
    await signup(productLead, 'review-lead', 'company', reviewWorkspace);
    const reviewApi = async (path, person, value, expected) => {
      const result = await request(person.ctx, rootFor(person, reviewWorkspace) + path, value, expected);
      return { json: async () => result };
    };
    const reviewBoard = await (await reviewApi('/boards', productLead, {
      name: 'Reviewer feedback', slug: 'feature-requests', audience: 'public', description: 'Fictional submissions only.',
    })).json();
    await signup(firstSubmitter, 'review-first', 'customer', reviewWorkspace);
    await signup(secondSubmitter, 'review-second', 'customer', reviewWorkspace);
    await signup(optedOut, 'review-opted-out', 'customer', reviewWorkspace);
    const review = reviewPostActions(reviewApi, productLead, reviewBoard, 'Fictional reviewer');
    review.first = await review.makePost(firstSubmitter, 'Independent submission');
    review.candidate = await review.makePost(productLead, 'Feature candidate');
    await reviewApi(review.first.path + '/vote', secondSubmitter, { active: true });
    review.observation = { id: randomUUID(), channel: 'Support', summary: 'Private reviewer observation', sourceReference: 'Fictional private reference' };
    await reviewApi(review.candidate.path + '/evidence/capture', productLead, review.observation);
    const statusReceipt = await checkReviewerNotifications({
      api: reviewApi, review, manager: productLead, customer: firstSubmitter, second: secondSubmitter, optedOut,
      customerBox: email('review-first'), secondBox: email('review-second'),
      optedOutBox: email('review-opted-out'),
      existing: async address => new Set((await messages()).filter(row => row.To.some(to => to.Address === address)).map(row => row.ID)),
      received: async (address, subject, previous, link) => {
        const find = async () => {
          for (const row of await messages()) {
            if (previous.has(row.ID) || row.Subject !== subject || !row.To.some(recipient => recipient.Address === address)) continue;
            const mail = await readMessage(row.ID);
            if (mail.Text.includes(link)) return { id: row.ID, text: mail.Text, html: [mail.HTML] };
          }
        };
        for (let attempt = 0; attempt < 4; attempt++) {
          const receipt = await find();
          if (receipt) return receipt;
          await runSchedule();
        }
        const receipt = await find();
        assert(receipt, 'Expected a new inbox receipt for the fictional canonical or independent request');
        return receipt;
      },
      portal: origin + '/w/' + reviewWorkspace,
    });
    assert.equal(statusReceipt.mergeMail.length, 2);
    check('merged status email preview and delivery include only the two opted-in voters');
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
}
