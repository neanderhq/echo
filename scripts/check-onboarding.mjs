import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

const companyEmail='nora@harbor.example';
const staffEmail='sam@harbor.example';
const customerEmail='imani@customer.example';
const password='verified-echo-fixture-'+randomUUID();
const resetPassword='reset-echo-fixture-'+randomUUID();
const portal='/w/harbor-studio';
const base='/api/echo/harbor-studio';
const boardPath=portal+'/board/feature-requests';

export async function checkOnboarding(origin, mailbox, check, {pauseMail,resumeMail,expireMail}) {
  const browser=await chromium.launch();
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
  async function mail(email,subject) {
    for(let attempt=0;attempt<60;attempt++){
      const response=await fetch(mailbox+'/api/v1/messages',{signal:AbortSignal.timeout(3000)});
      const data=await response.json();
      const row=data.messages.find(m=>m.Subject.includes(subject)&&m.To.some(a=>a.Address===email));
      if(row){
        const message=await (await fetch(mailbox+'/api/v1/message/'+row.ID)).json();
        const link=new URL(message.Text.match(/https?:\/\/[^\s]+#token=[\w-]{43}/)?.[0]);
        assert.equal(link.origin,origin);
        assert.equal(link.pathname,'/join');
        return {url:link.href,token:new URLSearchParams(link.hash.slice(1)).get('token')};
      }
      await setTimeout(200);
    }
    throw new Error('Expected verification email was not received by the test mailbox.');
  }
  async function signIn(page,email,secret=password) {
    await page.getByRole('button',{name:'Sign in',exact:true}).first().click();
    const form=page.getByRole('dialog');
    await form.getByLabel('Email').fill(email);
    await form.getByLabel('Password',{exact:true}).fill(secret);
    await form.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  }
  async function createBoard(page) {
    await page.getByRole('button',{name:'New board'}).click();
    const form=page.getByRole('dialog');
    await form.getByLabel('Name',{exact:true}).fill('Feature requests');
    await form.getByLabel('Description').fill('Share product ideas for Harbor Studio.');
    await form.getByRole('combobox',{name:'Audience'}).click();
    await page.getByRole('option',{name:'Public',exact:true}).click();
    await form.getByRole('button',{name:'Save board'}).click();
    await expect(page.getByRole('heading',{name:'Feature requests'})).toBeVisible();
  }
  const browserErrors=[];
  async function newActor(viewport={width:1440,height:900}){
    const ctx=await browser.newContext({viewport});
    const page=await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>browserErrors.push(error.message));
    return {ctx,page};
  }
  try {
    const admin=await newActor();
    const guest=await newActor();
    await admin.page.goto(origin+'/');
    const startHeading=admin.page.getByRole('heading',{name:'Create a workspace'});
    await expect(startHeading).toBeVisible();
    await expect(startHeading.locator('..')).toHaveAttribute('data-slot','card');
    await expect(admin.page.getByLabel('Work email')).toHaveAttribute('data-slot','input');
    await expect(admin.page.getByRole('button',{name:'Email me a link'})).toHaveAttribute('data-slot','button');
    await admin.page.screenshot({path:'test-results/onboarding-company-desktop.png'});
    await admin.page.getByLabel('Work email').fill(companyEmail);
    await admin.page.getByRole('button',{name:'Email me a link'}).click();
    await expect(admin.page.getByRole('heading',{name:'Check your inbox'})).toBeVisible();
    await api(guest.ctx,base,undefined,404);
    const company=await mail(companyEmail,'create an Echo workspace');
    await admin.page.goto(company.url);
    await expect(admin.page.getByRole('heading',{name:'Set up your company'})).toBeVisible();
    assert.equal(new URL(admin.page.url()).hash,'');
    await admin.page.getByLabel('Company name').fill('Harbor Studio');
    await expect(admin.page.getByLabel('Workspace URL')).toHaveValue('harbor-studio');
    await admin.page.getByLabel('Full name').fill('Nora Park');
    await admin.page.getByLabel('Password',{exact:true}).fill(password);
    await admin.page.getByRole('button',{name:'Create workspace'}).click();
    await expect(admin.page).toHaveURL(origin+portal+'/staff/boards');
    await expect(admin.page.getByRole('heading',{name:'No boards yet'})).toBeVisible();
    const workspace=await api(admin.ctx,base);
    assert.equal(workspace.viewer.role,'admin');
    assert.equal(workspace.workspace.name,'Harbor Studio');
    assert.equal(workspace.boards.length,0);
    await api(guest.ctx,'/api/onboarding/complete',{token:company.token,name:'Wrong',password,workspaceName:'Replay',slug:'replay-workspace'},410);
    check('verified company onboarding and first administrator');

    await createBoard(admin.page);
    await admin.page.getByRole('button',{name:'Share Feature requests'}).click();
    await expect(admin.page.getByRole('dialog').getByLabel('Board link')).toHaveValue(origin+boardPath);
    await admin.page.screenshot({path:'test-results/onboarding-share-board.png'});
    await admin.page.keyboard.press('Escape');
    await guest.page.goto(origin+boardPath);
    await expect(guest.page.getByRole('heading',{name:'Feature requests'})).toBeVisible();
    assert.match(await guest.page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily),/Inter/);
    await expect(guest.page.getByText('Share product ideas for Harbor Studio.')).toBeVisible();
    const oldSignup={name:'Unverified',email:'fake@customer.example',password};
    await api(guest.ctx,base+'/auth/signup',oldSignup,403);

    const staff=await newActor();
    const nav=admin.page.getByRole('navigation',{name:'Staff navigation'});
    await nav.getByRole('link',{name:'People',exact:true}).click();
    await admin.page.getByRole('button',{name:'Invite teammate'}).click();
    let form=admin.page.getByRole('dialog');
    await form.getByLabel('Email').fill(staffEmail);
    await form.getByRole('combobox',{name:'Role'}).click();
    await admin.page.getByRole('option',{name:'Manager',exact:true}).click();
    await form.getByRole('button',{name:'Send invitation'}).click();
    await expect(admin.page.getByText('Invitation sent.')).toBeVisible();
    await expect(admin.page.getByRole('heading',{name:staffEmail})).toBeVisible();
    const invite=await mail(staffEmail,'invited to an Echo workspace');
    await staff.page.goto(invite.url);
    await expect(staff.page.getByRole('heading',{name:'Accept your invitation'})).toBeVisible();
    await staff.page.getByLabel('Full name').fill('Sam Kim');
    await staff.page.getByLabel('Password',{exact:true}).fill(password);
    await staff.page.getByRole('button',{name:'Join workspace'}).click();
    await expect(staff.page).toHaveURL(origin+portal+'/staff');
    await expect(staff.page.getByRole('heading',{name:'Feedback inbox'})).toBeVisible();
    assert.equal((await api(staff.ctx,base)).viewer.role,'manager');
    await api(staff.ctx,base+'/invitations',{email:'other@harbor.example',role:'admin'},403);
    await api(guest.ctx,base+'/invitations',{email:'other@harbor.example',role:'admin'},401);
    await api(guest.ctx,'/api/onboarding/inspect',{token:invite.token},410);
    const cancelEmail='cancelled@harbor.example';
    await api(admin.ctx,base+'/invitations',{email:cancelEmail,role:'contributor'},202);
    const pending=(await api(admin.ctx,base+'/invitations')).find(invite=>invite.email===cancelEmail);
    const cancelled=await mail(cancelEmail,'invited to an Echo workspace');
    await api(admin.ctx,base+'/invitations/'+pending.id+'/cancel',{});
    await api(guest.ctx,'/api/onboarding/inspect',{token:cancelled.token},410);
    check('staff invitation, role boundaries and cancellation');

    const phone=await newActor({width:375,height:812});
    await phone.page.goto(origin+boardPath);
    await phone.page.getByRole('button',{name:'New post'}).click();
    form=phone.page.getByRole('dialog');
    await form.getByRole('button',{name:'New to Echo? Create an account'}).click();
    await form.getByLabel('Email').fill(customerEmail);
    await form.getByRole('button',{name:'Email me a link'}).click();
    await expect(form.getByRole('heading',{name:'Check your inbox'})).toBeVisible();
    const verify=await mail(customerEmail,'join an Echo feedback portal');
    await phone.page.goto(verify.url);
    await expect(phone.page.getByRole('heading',{name:'Create your Echo account'})).toBeVisible();
    assert(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await phone.page.screenshot({path:'test-results/onboarding-customer-phone.png'});
    await phone.page.getByLabel('Full name').fill('Imani Reed');
    await phone.page.getByLabel('Password',{exact:true}).fill(password);
    await phone.page.getByRole('button',{name:'Create account',exact:true}).click();
    await expect(phone.page).toHaveURL(origin+boardPath);
    assert.equal((await api(phone.ctx,base)).viewer.role,'customer');
    const title='Send a weekly project digest';
    await phone.page.getByRole('button',{name:'New post'}).click();
    form=phone.page.getByRole('dialog');
    await form.getByLabel('Title',{exact:true}).fill(title);
    await form.getByLabel('Details').fill('A regular summary would help our product team plan the week.');
    await form.getByRole('button',{name:'Create post'}).click();
    await expect(phone.page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await phone.page.reload();
    await expect(phone.page.getByRole('button',{name:'Remove vote for '+title+', 1 votes'})).toBeVisible();
    await guest.page.goto(origin+boardPath);
    await guest.page.getByRole('link',{name:title,exact:true}).click();
    await expect(guest.page.getByText('Imani Reed',{exact:true})).toBeVisible();
    await admin.page.goto(origin+portal+'/staff');
    await expect(admin.page.getByRole('link',{name:title,exact:true})).toBeVisible();
    check('shareable board link and verified customer feedback on phone');

    const second=await newActor();
    await api(second.ctx,'/api/onboarding/company',{email:companyEmail},202);
    const newMail=await mail(companyEmail,'create an Echo workspace');
    assert.notEqual(newMail.token,company.token);
    const next={token:newMail.token,password,workspaceName:'Juniper Studio',slug:'juniper-studio'};
    await api(second.ctx,'/api/onboarding/complete',{...next,slug:'harbor-studio'},409);
    await api(second.ctx,'/api/onboarding/complete',{...next,password:'wrong password'},401);
    await api(second.ctx,'/api/onboarding/complete',next);
    assert.equal((await api(second.ctx,'/api/echo/juniper-studio')).viewer.id,workspace.viewer.id);
    assert.equal((await api(second.ctx,base)).viewer,null);
    await api(second.ctx,base+'/invitations',{email:'isolated@harbor.example',role:'contributor'},401);
    await api(staff.ctx,'/api/echo/juniper-studio/invitations',{email:'isolated@harbor.example',role:'contributor'},401);
    check('workspace URL collision and account reuse preserve tenant boundaries');

    const hidden=await api(admin.ctx,base+'/boards',{name:'Temporary public board',slug:'temporary',description:'Changes audience during onboarding.',audience:'public'});
    const blockedAddress='blocked@customer.example';
    await api(guest.ctx,'/api/onboarding/customer',{workspace:'harbor-studio',board:'temporary',email:blockedAddress},202);
    const blocked=await mail(blockedAddress,'join an Echo feedback portal');
    const hiddenPath=base+'/boards/'+hidden.id;
    await api(admin.ctx,hiddenPath,{name:'Private now',slug:'temporary',description:'Private board',audience:'staff',version:1});
    await api(guest.ctx,'/api/onboarding/complete',{token:blocked.token,password,name:'Blocked'},403);
    await api(guest.ctx,'/api/onboarding/customer',{workspace:'harbor-studio',board:'temporary',email:blockedAddress},403);
    await guest.page.goto(origin+portal+'/board/temporary');
    await expect(guest.page.getByRole('heading',{name:'Board unavailable'})).toBeVisible();
    await api(guest.ctx,'/api/onboarding/company',{email:'blocked-origin@harbor.example'},403,'https://another.example');
    const expiredEmail='expired@harbor.example';
    await api(guest.ctx,'/api/onboarding/company',{email:expiredEmail},202);
    const expired=await mail(expiredEmail,'create an Echo workspace');
    expireMail();
    await api(guest.ctx,'/api/onboarding/inspect',{token:expired.token},410);
    check('expired links and board access are enforced at acceptance');

    await guest.page.goto(origin+boardPath);
    await guest.page.getByRole('button',{name:'Sign in',exact:true}).click();
    form=guest.page.getByRole('dialog');
    await form.getByRole('button',{name:'Forgot your password?'}).click();
    await form.getByLabel('Email').fill(customerEmail);
    await form.getByRole('button',{name:'Send reset link'}).click();
    await expect(form.getByRole('heading',{name:'Check your inbox'})).toBeVisible();
    const reset=await mail(customerEmail,'Reset your Echo password');
    await guest.page.goto(reset.url);
    await guest.page.getByLabel('New password').fill(resetPassword);
    await guest.page.getByRole('button',{name:'Update password'}).click();
    await expect(guest.page.getByRole('heading',{name:'Password updated'})).toBeVisible();
    await api(phone.ctx,base+'/auth/login',{email:customerEmail,password},401);
    assert.equal((await api(phone.ctx,base)).viewer,null);
    await api(guest.ctx,'/api/onboarding/inspect',{token:reset.token},410);
    await guest.page.getByRole('link',{name:'Return to your workspace'}).click();
    await signIn(guest.page,customerEmail,resetPassword);
    check('verified password recovery revokes existing sessions');

    const retryEmail='retry@harbor.example';
    await pauseMail();
    try {
      await api(second.ctx,'/api/onboarding/company',{email:retryEmail},503);
      await api(second.ctx,'/api/echo/retry-company',undefined,404);
    } finally { await resumeMail(); }
    await api(second.ctx,'/api/onboarding/company',{email:retryEmail},202);
    const retry=await mail(retryEmail,'create an Echo workspace');
    await api(second.ctx,'/api/onboarding/inspect',{token:retry.token});
    assert.deepEqual(browserErrors,[]);
    check('account email rejection offers a working retry');
  } finally {
    await browser.close();
  }
}
