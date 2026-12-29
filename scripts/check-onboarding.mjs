import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout } from 'node:timers/promises';
import { galleryBrowser } from './gallery-browser.mjs';
import { expect } from '@playwright/test';
import { checkEmailFormat } from './check-email-format.mjs';

const companyEmail='nora@harbor.example';
const staffEmail='sam@harbor.example';
const customerEmail='imani@customer.example';
const password='verified-echo-fixture-'+randomUUID();
const resetPassword='reset-echo-fixture-'+randomUUID();
const portal='/w/harbor-studio';
const base='/api/echo/harbor-studio';
const visitorBase='/api/portal/harbor-studio';
const boardPath=portal+'/board/feature-requests';
const ignoredMail='If you did not request this, you can ignore this email.';
const longWorkspace='Harbor 東京 <b> R&D '+ 'Interoperability'.repeat(3);

export async function checkOnboarding(origin, mailbox, check, {sql,pauseMail,resumeMail,expireMail,dispatchFeedback,requireHtml=true}) {
  const browser=await galleryBrowser();
  const recordDir=process.env.ECHO_FIRST_USE_VIDEO_DIR;
  const actors=[];
  const chapters=[];
  let activeChapter;
  if(recordDir) await mkdir(recordDir,{recursive:true});
  const hold=()=>recordDir?setTimeout(1250):undefined;
  function endChapter(){
    if(activeChapter){
      chapters.push({...activeChapter,end:(performance.now()-activeChapter.actor.started)/1000});
      activeChapter=undefined;
    }
  }
  function chapter(actor,title){
    if(!recordDir)return;
    endChapter();
    activeChapter={actor,title,start:(performance.now()-actor.started)/1000};
  }
  async function keyboardActivate(page,target){
    await expect(target).toBeVisible();
    for(let i=0;i<55;i++){
      if(await target.evaluate(el=>document.activeElement===el)){
        assert(await target.evaluate(el=>el.matches(':focus-visible')));
        await page.keyboard.press('Enter');
        return;
      }
      await page.keyboard.press('Tab');
    }
    throw new Error('First-use control did not receive keyboard focus.');
  }
  async function api(context,path,data,status=200,originHeader=origin) {
    const url=origin+path;
    const headers={Origin:originHeader,'Content-Type':'application/json'};
    const options={headers,failOnStatusCode:false};
    const res=data===undefined?await context.request.get(url,options):
      await context.request.post(url,{...options,data});
    const result=await res.json();
    assert.equal(res.status(),status,JSON.stringify({path,result}));
    return result;
  }
  async function mail(email,subject,format,previousId,path='/join') {
    for(let attempt=0;attempt<60;attempt++){
      const response=await fetch(mailbox+'/api/v1/messages',{signal:AbortSignal.timeout(3000)});
      const data=await response.json();
      const row=data.messages.find(m=>m.ID!==previousId&&m.Subject.includes(subject)&&m.To.some(a=>a.Address===email));
      if(row){
        const message=await (await fetch(mailbox+'/api/v1/message/'+row.ID)).json();
        const link=new URL(message.Text.match(/https?:\/\/[^\s]+#token=[\w.-]+/)?.[0]);
        assert.equal(link.origin,origin);
        assert.equal(link.pathname,path);
        if(format){
          const [kind,label,introduction]=format;
          assert.equal(message.Text.replaceAll('\r\n','\n').trim(),introduction+'\n\n'+link.href+'\n\n'+ignoredMail);
          await checkEmailFormat(browser,kind,message,{copy:[introduction,ignoredMail],
            links:[{label,href:link.href}],requireHtml});
        }
        return {id:row.ID,url:link.href,token:new URLSearchParams(link.hash.slice(1)).get('token')};
      }
      await setTimeout(200);
    }
    throw new Error('Expected verification email was not received by the test mailbox.');
  }
  const customerSubject='Confirm your email for Harbor Studio feedback';
  async function createBoard(page) {
    await page.getByRole('button',{name:'New board'}).click();
    const form=page.getByRole('dialog');
    await form.getByLabel('Name',{exact:true}).fill('Feature requests');
    await form.getByLabel('Description').fill('Share product ideas for Harbor Studio.');
    await form.getByRole('combobox',{name:'Audience'}).click();
    await page.getByRole('option',{name:'Public',exact:true}).click();
    await form.getByRole('button',{name:'Save board'}).click();
    await expect(page.getByRole('button',{name:'Feature requests',exact:true})).toBeVisible();
  }
  const browserErrors=[];
  async function newActor(viewport={width:1440,height:900},record=false){
    const ctx=await browser.newContext({viewport,
      ...(recordDir&&record?{recordVideo:{dir:recordDir,size:viewport}}:{})});
    const started=performance.now();
    const page=await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>browserErrors.push(error.message));
    const actor={ctx,page,started};
    actors.push(actor);
    return actor;
  }
  try {
    const admin=await newActor(undefined,true);
    const guest=await newActor();
    chapter(admin,'Company admin | Create and share a board');
    await admin.page.goto(origin+'/');
    await expect(admin.page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
    await admin.page.getByRole('link',{name:'Create a company workspace'}).click();
    await expect(admin.page.getByRole('heading',{name:'Create a workspace'})).toBeVisible();
    await admin.page.screenshot({path:'test-results/onboarding-company-desktop.png'});
    await hold();
    await admin.page.getByLabel('Work email').fill(companyEmail);
    await admin.page.getByRole('button',{name:'Email me a link'}).click();
    await expect(admin.page.getByRole('heading',{name:'Check your inbox'})).toBeVisible();
    await api(guest.ctx,base,undefined,404);
    const company=await mail(companyEmail,'create a Neander Customer Feedback workspace',[
      'company-verification','Verify email','Verify this email address to create your company’s Neander Customer Feedback workspace. This link is valid for 30 minutes.',
    ]);
    if(recordDir){await admin.page.goto(mailbox+'/view/'+company.id);await hold();}
    await admin.page.goto(company.url);
    await expect(admin.page.getByRole('heading',{name:'Set up your company'})).toBeVisible();
    await hold();
    assert.equal(new URL(admin.page.url()).hash,'');
    await admin.page.getByLabel('Company name').fill('Harbor Studio');
    await expect(admin.page.getByLabel('Workspace address')).toHaveValue('harbor-studio');
    await admin.page.getByLabel('Full name').fill('Nora Park');
    await admin.page.getByLabel('Password',{exact:true}).fill(password);
    await admin.page.getByRole('button',{name:'Create workspace'}).click();
    await expect(admin.page).toHaveURL(origin+portal+'/staff/settings/boards');
    await expect(admin.page.getByRole('heading',{name:'No boards yet'})).toBeVisible();
    const workspace=await api(admin.ctx,base);
    assert.equal(workspace.viewer.role,'admin');
    assert.equal(workspace.workspace.name,'Harbor Studio');
    assert.equal(workspace.boards.length,0);
    await api(guest.ctx,'/api/onboarding/complete',{token:company.token,name:'Wrong',password,workspaceName:'Replay',slug:'replay-workspace'},410);
    check('verified company onboarding and first administrator');

    await createBoard(admin.page);
    await admin.page.getByRole('button',{name:'More actions for Feature requests'}).click();
    await admin.page.getByRole('menuitem',{name:'Share link'}).click();
    await expect(admin.page.getByRole('dialog').getByLabel('Board link')).toHaveValue(origin+boardPath);
    await admin.page.screenshot({path:'test-results/onboarding-share-board.png',animations:'disabled'});
    await hold();
    await admin.page.keyboard.press('Escape');
    await guest.page.goto(origin+boardPath);
    await expect(guest.page.getByRole('heading',{name:'Feature requests'})).toBeVisible();
    assert.match(await guest.page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily),/^Inter, ui-sans-serif, system-ui/);
    await expect(guest.page.getByText('Share product ideas for Harbor Studio.')).toBeVisible();
    const oldSignup={name:'Unverified',email:'fake@customer.example',password};
    await api(guest.ctx,visitorBase+'/auth/signup',oldSignup,403);

    const staff=await newActor(undefined,true);
    await admin.page.getByRole('navigation',{name:'Manage'}).getByRole('link',{name:'People',exact:true}).click();
    await admin.page.getByRole('button',{name:'Invite teammate'}).click();
    let form=admin.page.getByRole('dialog');
    await form.getByLabel('Email').fill(staffEmail);
    await form.getByRole('combobox',{name:'Role'}).click();
    await admin.page.getByRole('option',{name:'Manager',exact:true}).click();
    await form.getByRole('button',{name:'Send invitation'}).click();
    await expect(admin.page.getByText('Invitation sent.')).toBeVisible();
    await expect(admin.page.getByRole('region',{name:'Pending invitations'}).getByRole('row').filter({hasText:staffEmail})).toBeVisible();
    await hold();
    const invite=await mail(staffEmail,'invited to a Neander Customer Feedback workspace',[
      'staff-invitation','Accept invitation','You’ve been invited to join Harbor Studio in Neander Customer Feedback as manager. The invitation is valid for 48 hours.',
    ]);
    chapter(staff,'Invited manager | Accept the scoped invitation');
    await staff.page.goto(invite.url);
    const inviteHeading=staff.page.getByRole('heading',{name:'Accept your invitation'});
    await expect(inviteHeading).toBeVisible();
    await staff.page.screenshot({path:'test-results/first-use-invite.png',animations:'disabled'});
    await hold();
    await staff.page.getByLabel('Full name').fill('Sam Kim');
    await staff.page.getByLabel('Password',{exact:true}).fill(password);
    await staff.page.getByRole('button',{name:'Join workspace'}).click();
    await expect(staff.page).toHaveURL(origin+portal+'/staff');
    await expect(staff.page.getByRole('heading',{name:'Dashboard'})).toBeVisible();
    assert.equal((await api(staff.ctx,base)).viewer.role,'manager');
    await hold();
    endChapter();
    await api(staff.ctx,base+'/invitations',{email:'other@harbor.example',role:'admin'},403);
    await api(guest.ctx,base+'/invitations',{email:'other@harbor.example',role:'admin'},401);
    await api(guest.ctx,'/api/onboarding/inspect',{token:invite.token},410);
    const cancelEmail='cancelled@harbor.example';
    await api(admin.ctx,base+'/invitations',{email:cancelEmail,role:'contributor'},202);
    const pending=(await api(admin.ctx,base+'/invitations')).find(invite=>invite.email===cancelEmail);
    const cancelled=await mail(cancelEmail,'invited to a Neander Customer Feedback workspace');
    await api(admin.ctx,base+'/invitations/'+pending.id+'/cancel',{});
    await api(guest.ctx,'/api/onboarding/inspect',{token:cancelled.token},410);
    check('staff invitation, role boundaries and cancellation');

    const phone=await newActor({width:375,height:812},true);
    chapter(phone,'Customer | Open the shared board and submit');
    await phone.page.goto(origin+boardPath);
    await expect(phone.page.getByRole('heading',{name:'No feedback yet'})).toBeVisible();
    await expect(phone.page.getByText('Use New post to share the first request on this board.')).toBeVisible();
    await expect(phone.page.getByRole('button',{name:'Clear filters'})).toHaveCount(0);
    await phone.page.screenshot({path:'test-results/first-use-empty-board.png',animations:'disabled'});
    await hold();
    await keyboardActivate(phone.page,phone.page.getByRole('button',{name:'New post'}));
    form=phone.page.getByRole('dialog');
    await expect(form).toHaveAttribute('data-slot','dialog-content');
    const title='Send a weekly project digest';
    const details='A regular summary would help our product team plan the week.';
    await expect(form.getByLabel('Title',{exact:true})).toHaveAttribute('data-slot','input');
    await form.getByLabel('Title',{exact:true}).fill(title);
    await form.getByLabel('Details').fill(details);
    await form.getByRole('button',{name:'Create post'}).click();
    // Only now does the page ask who they are, and the draft waits.
    form=phone.page.getByRole('dialog',{name:'Before we share your idea'});
    await expect(form.getByLabel('Password')).toHaveCount(0);
    await form.getByLabel('Email address').fill(customerEmail);
    await form.getByRole('button',{name:'Email me a link'}).click();
    await expect(phone.page.getByRole('dialog',{name:'Check your inbox'})).toBeVisible();
    assert.equal((await api(guest.ctx,visitorBase+'/posts')).total,0);
    const verify=await mail(customerEmail,customerSubject,[
      'visitor-confirmation','Confirm email','Confirm your email address to share your idea on the Harbor Studio feedback page. This link is valid for 30 minutes.',
    ],undefined,portal+'/confirm');
    if(recordDir){await phone.page.goto(mailbox+'/view/'+verify.id);await hold();}
    await phone.page.goto(verify.url);
    await expect(phone.page.getByRole('heading',{name:'Share your idea'})).toBeVisible();
    await expect(phone.page.getByText(details)).toBeVisible();
    assert.equal(new URL(phone.page.url()).hash,'');
    assert(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await phone.page.screenshot({path:'test-results/onboarding-customer-phone.png',animations:'disabled'});
    await hold();
    await phone.page.getByLabel('Your name').fill('Imani Reed');
    await phone.page.getByRole('button',{name:'Confirm and share'}).click();
    await expect(phone.page.getByText('Thank you! Your idea is live.')).toBeVisible();
    await expect(phone.page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    assert.equal((await api(phone.ctx,visitorBase)).viewer.role,'customer');
    assert.equal((await api(phone.ctx,base)).viewer,null);
    await phone.page.reload();
    await expect(phone.page.getByRole('button',{name:'Remove vote for '+title+', 1 votes'})).toBeVisible();
    assert(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    check('first-use-keyboard');
    await hold();
    endChapter();
    await guest.page.goto(origin+boardPath);
    await guest.page.getByRole('link',{name:title,exact:true}).click();
    await expect(guest.page.getByText('Imani Reed',{exact:true})).toBeVisible();
    await admin.page.goto(origin+portal+'/staff/feedback');
    await expect(admin.page.getByRole('link',{name:title,exact:true})).toBeVisible();
    check('shareable board link and verified customer feedback on phone');

    chapter(staff,'Invited manager | Complete the first request');
    await staff.page.goto(origin+portal+'/staff/feedback');
    await staff.page.getByRole('link',{name:title,exact:true}).click();
    await expect(staff.page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await staff.page.getByRole('button',{name:'Edit details'}).click();
    const triage=staff.page.getByRole('dialog');
    await triage.getByRole('combobox',{name:'Status'}).click();
    await staff.page.getByRole('option',{name:'Complete',exact:true}).click();
    await expect(triage.getByRole('checkbox',{name:'Email people who voted'})).toBeChecked();
    await staff.page.screenshot({path:'test-results/first-use-staff-status.png',animations:'disabled'});
    await hold();
    await triage.getByRole('button',{name:'Save details'}).click();
    await expect(staff.page.getByText('1 feedback email queued.')).toBeVisible();
    await hold();
    const postUrl=phone.page.url();
    await dispatchFeedback();
    const mailResponse=await fetch(mailbox+'/api/v1/messages?limit=100',{signal:AbortSignal.timeout(3000)});
    const update=(await mailResponse.json()).messages.find(row=>row.Subject==='Feedback status changed'&&
      row.To.some(recipient=>recipient.Address===customerEmail));
    assert(update,'First customer received no feedback status email.');
    chapter(phone,'Customer | Open the status email and reload');
    await phone.page.goto(mailbox+'/view/'+update.ID);
    const emailBody=phone.page.frameLocator('iframe').first();
    await expect(emailBody.getByText('The request moved to Complete.')).toBeVisible();
    await expect(emailBody.getByRole('link',{name:'View feedback'})).toHaveAttribute('href',postUrl);
    await phone.page.screenshot({path:'test-results/first-use-received-email.png',animations:'disabled'});
    await hold();
    await phone.page.goto(postUrl);
    await expect(phone.page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await hold();
    await phone.page.reload();
    await expect(phone.page.getByText('Complete',{exact:true})).toBeVisible();
    await expect(phone.page.getByText('Imani Reed',{exact:true})).toBeVisible();
    await phone.page.screenshot({path:'test-results/first-use-reloaded-post.png',animations:'disabled'});
    await hold();
    await phone.page.getByRole('button',{name:'Notifications',exact:true}).click();
    const prefs=phone.page.getByRole('dialog');
    const toggle=prefs.getByRole('switch',{name:'Feedback emails'});
    await expect(toggle).toHaveAttribute('data-slot','switch');
    await expect(toggle).toBeChecked();
    await hold();
    endChapter();
    const foundation=JSON.parse(await readFile(new URL('../.neander/foundation.json',import.meta.url),'utf8'));
    assert.equal(foundation.foundation_id,'shadcn');
    assert.equal(foundation.foundation_version,'1.0.0');
    check('first-use-foundation');
    check('first-use-handoff');

    const second=await newActor();
    await api(second.ctx,'/api/onboarding/company',{email:companyEmail},202);
    const newMail=await mail(companyEmail,'create a Neander Customer Feedback workspace');
    assert.notEqual(newMail.token,company.token);
    const next={token:newMail.token,password,workspaceName:longWorkspace,slug:'juniper-studio'};
    await api(second.ctx,'/api/onboarding/complete',{...next,slug:'harbor-studio'},409);
    await api(second.ctx,'/api/onboarding/complete',{...next,password:'wrong password'},401);
    await api(second.ctx,'/api/onboarding/complete',next);
    assert.equal((await api(second.ctx,'/api/echo/juniper-studio')).viewer.id,workspace.viewer.id);
    assert.equal((await api(second.ctx,base)).viewer,null);
    await api(second.ctx,base+'/invitations',{email:'isolated@harbor.example',role:'contributor'},401);
    await api(staff.ctx,'/api/echo/juniper-studio/invitations',{email:'isolated@harbor.example',role:'contributor'},401);
    const longInvite='long-invite@harbor.example';
    await api(second.ctx,'/api/echo/juniper-studio/invitations',{email:longInvite,role:'contributor'},202);
    const longMail=await mail(longInvite,'invited to a Neander Customer Feedback workspace',[
      'staff-invitation-long','Accept invitation','You’ve been invited to join '+longWorkspace+' in Neander Customer Feedback as contributor. The invitation is valid for 48 hours.',
    ]);
    const longPreview=await api(second.ctx,'/api/onboarding/inspect',{token:longMail.token});
    assert.equal(longPreview.workspace,longWorkspace);

    check('workspace URL collision and account reuse preserve tenant boundaries');

    const hidden=await api(admin.ctx,base+'/boards',{name:'Temporary public board',slug:'temporary',description:'Changes audience during onboarding.',audience:'public'});
    const blockedAddress='blocked@customer.example';
    await api(guest.ctx,'/api/onboarding/customer',{workspace:'harbor-studio',board:'temporary',email:blockedAddress},202);
    const blocked=await mail(blockedAddress,customerSubject);
    const hiddenPath=base+'/boards/'+hidden.id;
    await api(admin.ctx,hiddenPath,{name:'Private now',slug:'temporary',description:'Private board',audience:'staff',version:1});
    await api(guest.ctx,'/api/onboarding/complete',{token:blocked.token,password,name:'Blocked'},403);
    await api(guest.ctx,'/api/onboarding/customer',{workspace:'harbor-studio',board:'temporary',email:blockedAddress},403);
    await guest.page.goto(origin+portal+'/board/temporary');
    await expect(guest.page.getByRole('heading',{name:'This board is not public'})).toBeVisible();
    await api(guest.ctx,'/api/onboarding/company',{email:'blocked-origin@harbor.example'},403,'https://another.example');
    const expiredEmail='expired@harbor.example';
    await api(guest.ctx,'/api/onboarding/company',{email:expiredEmail},202);
    const expired=await mail(expiredEmail,'create a Neander Customer Feedback workspace');
    expireMail();
    await api(guest.ctx,'/api/onboarding/inspect',{token:expired.token},410);
    // The next link, opened in the same tab, starts the page again.
    await guest.page.goto(expired.url);
    await expect(guest.page.getByRole('heading',{name:'This link does not work'})).toBeVisible();
    await api(guest.ctx,'/api/onboarding/company',{email:expiredEmail},202);
    const newer=await mail(expiredEmail,'create a Neander Customer Feedback workspace',undefined,expired.id);
    assert.notEqual(newer.token,expired.token);
    await guest.page.goto(newer.url);
    await expect(guest.page.getByRole('heading',{name:'Set up your company'})).toBeVisible();
    check('expired links and board access are enforced at acceptance');

    // A confirmed visitor can still choose a password, for example to use a board they were invited to.
    await guest.page.goto(origin+'/');
    await guest.page.getByLabel('Email address').fill(customerEmail);
    await guest.page.getByRole('button',{name:'Forgot password?'}).click();
    await expect(guest.page.getByText('If this address belongs to an account, a link to choose a new password is on its way.')).toBeVisible();
    const reset=await mail(customerEmail,'Reset your Harbor Studio feedback password',[
      'password-reset','Reset password','Use this link to set a new password for your Harbor Studio feedback account. It is valid for 30 minutes.',
    ]);
    await guest.page.goto(reset.url);
    await guest.page.getByLabel('New password').fill(resetPassword);
    await guest.page.getByRole('button',{name:'Update password'}).click();
    await expect(guest.page.getByRole('heading',{name:'Password updated'})).toBeVisible();
    await api(phone.ctx,visitorBase+'/auth/login',{email:customerEmail,password},401);
    assert.equal((await api(phone.ctx,visitorBase)).viewer,null);
    await api(guest.ctx,'/api/onboarding/inspect',{token:reset.token},410);
    await guest.page.getByRole('link',{name:'Continue'}).click();
    await expect(guest.page).toHaveURL(origin+portal);
    await api(guest.ctx,visitorBase+'/auth/login',{email:customerEmail,password:resetPassword});
    check('verified password recovery revokes existing sessions');
    if(requireHtml) check('four account email alternatives and actions, including a long literal workspace name');

    const returning=await newActor();
    const digest=value=>createHash('sha256').update(value).digest('hex');
    const otherBase='/api/portal/juniper-studio';
    const memberId=(await api(guest.ctx,visitorBase)).viewer.id;
    await sql(`INSERT INTO memberships (workspace_id,account_id,role)
      SELECT id,'${memberId}','customer' FROM workspaces WHERE slug='juniper-studio'`);
    const harborId=await sql("SELECT id FROM workspaces WHERE slug='harbor-studio'");
    const juniperId=await sql("SELECT id FROM workspaces WHERE slug='juniper-studio'");
    const passwordKey=digest('login:'+customerEmail);
    await sql(`INSERT INTO login_attempts VALUES (
      '${harborId}','${passwordKey}',7,now()+interval '15 minutes')
      ON CONFLICT (workspace_id,key) DO UPDATE SET attempts=7,expires_at=EXCLUDED.expires_at`);
    await api(phone.ctx,visitorBase+'/auth/login',{email:customerEmail,password},401);
    const harborRecipient=digest('sign-in-recipient:'+harborId+':'+customerEmail);
    const juniperRecipient=digest('sign-in-recipient:'+juniperId+':'+customerEmail);
    await sql(`INSERT INTO onboarding_attempts VALUES
      ('${harborRecipient}',4,now()+interval '15 minutes'),
      ('${juniperRecipient}',5,now()+interval '15 minutes')`);
    const requestLink='/api/onboarding/sign-in';
    const linkCount=workspaceId=>sql(`SELECT count(*) FROM onboarding_links
      WHERE kind='sign-in' AND email='${customerEmail}' AND workspace_id='${workspaceId}'`);
    assert.deepEqual(await api(returning.ctx,requestLink,{email:customerEmail,workspace:'juniper-studio'},202),{accepted:true});
    assert.equal(await linkCount(juniperId),'0');
    await api(returning.ctx,visitorBase+'/auth/login',{email:customerEmail,password:resetPassword},429);
    const finish='/api/onboarding/sign-in-complete';
    const rejectedKey=digest('sign-in-rejected');
    await sql(`INSERT INTO onboarding_attempts VALUES ('${rejectedKey}',299,now()+interval '15 minutes')`);
    await api(returning.ctx,finish,{},400);
    const invalidProof=[
      randomBytes(32).toString('base64url'),Math.floor(Date.now()/1000)+60,randomBytes(32).toString('base64url'),
    ].join('.');
    await api(returning.ctx,finish,{token:invalidProof},410);
    await api(returning.ctx,finish,{token:randomBytes(32).toString('base64url')},429);
    assert.equal((await api(returning.ctx,visitorBase)).viewer,null);
    await returning.page.goto(origin+boardPath);
    await expect(returning.page.getByRole('heading',{name:'Feature requests'})).toBeVisible();
    assert.deepEqual(await api(returning.ctx,requestLink,{email:customerEmail,workspace:'harbor-studio'},202),{accepted:true});
    const signInLink=await mail(customerEmail,'Your Harbor Studio feedback sign-in link');
    assert.deepEqual(await api(returning.ctx,requestLink,{email:customerEmail,workspace:'harbor-studio'},202),{accepted:true});
    assert.equal(await linkCount(harborId),'1');
    await api(returning.ctx,'/api/onboarding/complete',{token:signInLink.token,password:resetPassword},400);
    const proofKey=digest('sign-in-confirm:'+signInLink.token);
    await sql(`INSERT INTO onboarding_attempts VALUES ('${proofKey}',10,now()+interval '15 minutes')`);
    await api(returning.ctx,finish,{token:signInLink.token},429);
    assert.equal((await api(returning.ctx,visitorBase)).viewer,null);
    await sql(`DELETE FROM onboarding_attempts WHERE key='${proofKey}'`);
    const harborMember=`WHERE account_id='${memberId}'
      AND workspace_id=(SELECT id FROM workspaces WHERE slug='harbor-studio')`;
    await sql('UPDATE memberships SET active=false '+harborMember);
    await api(returning.ctx,finish,{token:signInLink.token},410);
    await sql('UPDATE memberships SET active=true '+harborMember);
    assert.equal((await api(returning.ctx,visitorBase)).viewer,null);
    await returning.page.goto(signInLink.url);
    await expect(returning.page.getByRole('heading',{name:'Continue to Harbor Studio'})).toBeVisible();
    await returning.page.getByRole('button',{name:'Continue',exact:true}).click();
    await expect(returning.page).toHaveURL(origin+portal);
    assert.equal((await api(returning.ctx,visitorBase)).viewer.id,memberId);
    assert.equal((await api(returning.ctx,otherBase)).viewer,null);
    await api(phone.ctx,finish,{token:signInLink.token},410);
    await api(phone.ctx,visitorBase+'/auth/login',{email:customerEmail,password:resetPassword},429);
    assert.equal((await api(phone.ctx,visitorBase)).viewer,null);
    check('a one-time email sign-in works for the intended workspace while password sign-in stays limited');

    for (const change of ['people', 'invitation']) {
      const email=`role-${change}@harbor.example`;
      const staleSession=(await newActor()).ctx;
      const separateSession=(await newActor()).ctx;
      const linkSession=(await newActor()).ctx;
      await api(staleSession,'/api/onboarding/customer',{workspace:'harbor-studio',board:'feature-requests',email},202);
      const join=await mail(email,customerSubject);
      const {viewer: customer}=await api(staleSession,'/api/onboarding/complete',{token:join.token,password,name:'Role test member'});
      assert.equal(customer.role,'customer');
      assert.equal((await api(staleSession,visitorBase)).viewer.id,customer.id);
      await api(staleSession,base+'/staff',undefined,401);
      await sql(`INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${juniperId}','${customer.id}','customer')`);
      await api(separateSession,otherBase+'/auth/login',{email,password});

      await api(linkSession,requestLink,{workspace:'harbor-studio',email},202);
      const signInSubject='Your Harbor Studio feedback sign-in link';
      const staleLink=await mail(email,signInSubject);
      await api(linkSession,'/api/onboarding/inspect',{token:staleLink.token});

      if (change==='people') {
        await api(admin.ctx,base+'/members/'+customer.id,{role:'contributor',active:true,version:1});
      } else {
        const inviteSession=(await newActor()).ctx;
        await api(admin.ctx,base+'/invitations',{email,role:'contributor'},202);
        const invitation=await mail(email,'invited to a Neander Customer Feedback workspace');
        const accepted=await api(inviteSession,'/api/onboarding/complete',{token:invitation.token,password});
        assert.equal(accepted.viewer.id,customer.id);
        assert.equal(accepted.viewer.role,'contributor');
        await api(inviteSession,base+'/staff');
      }

      assert.equal((await api(staleSession,visitorBase)).viewer,null);
      await api(linkSession,finish,{token:staleLink.token},410);
      await api(linkSession,base+'/staff',undefined,401);
      const {viewer: separateViewer}=await api(separateSession,otherBase);
      assert.equal(separateViewer.id,customer.id);
      assert.equal(separateViewer.role,'customer');

      await api(linkSession,requestLink,{workspace:'harbor-studio',email},202);
      const freshLink=await mail(email,'Your Neander Customer Feedback sign-in link',undefined,staleLink.id);
      const signedIn=await api(linkSession,finish,{token:freshLink.token});
      assert.equal(signedIn.viewer.id,customer.id);
      assert.equal(signedIn.viewer.role,'contributor');
      await api(linkSession,base+'/staff');
      check(`${change} role increase requires fresh workspace authentication`);
    }

    const retryEmail='retry@harbor.example';
    await pauseMail();
    try {
      await api(second.ctx,'/api/onboarding/company',{email:retryEmail},503);
      await api(second.ctx,'/api/echo/retry-company',undefined,404);
    } finally { await resumeMail(); }
    await api(second.ctx,'/api/onboarding/company',{email:retryEmail},202);
    const retry=await mail(retryEmail,'create a Neander Customer Feedback workspace');
    await api(second.ctx,'/api/onboarding/inspect',{token:retry.token});
    assert.deepEqual(browserErrors,[]);
    check('account email rejection offers a working retry');
  } finally {
    await Promise.all(actors.map(actor=>actor.ctx.close()));
    await browser.close();
    if(recordDir&&chapters.length){
      const index=await Promise.all(chapters.map(async({actor,...part})=>({...part,path:await actor.page.video().path()})));
      await writeFile(join(recordDir,'chapters.json'),JSON.stringify(index,null,2)+'\n');
    }
  }
}
