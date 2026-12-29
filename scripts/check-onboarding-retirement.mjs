import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { hashPassword } from '../lib/echo/password.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

export async function checkOnboardingRetirement(origin, sql, mailbox) {
  const workspace = randomUUID();
  const slug = 'retirement-' + workspace.slice(0, 8);
  const legacy = randomUUID();
  const owner = randomUUID();
  let ownerSession = token();
  const legacySession = token();
  const staffInvite = token();
  const portalLink = token();
  const email = legacy + '@example.test';
  const password = token();
  const replacementPassword = token();
  const passwordHash = await hashPassword(password);
  sql(`INSERT INTO workspaces (id,slug,name) VALUES ('${workspace}','${slug}','Retirement test');
    INSERT INTO boards (workspace_id,slug,name,audience) VALUES ('${workspace}','feedback','Feedback','public');
    INSERT INTO accounts (id,email,name,password_hash,email_verified_at) VALUES
      ('${owner}','${owner}@example.test','Verified admin','${passwordHash}',now()),
      ('${legacy}','${email}','Unverified admin','${passwordHash}',NULL);
    INSERT INTO memberships (workspace_id,account_id,role) VALUES
      ('${workspace}','${owner}','admin'),('${workspace}','${legacy}','admin');
    INSERT INTO sessions (token_hash,workspace_id,account_id,expires_at)
      VALUES ('${digest(ownerSession)}','${workspace}','${owner}',now()+interval '1 hour'),
             ('${digest(legacySession)}','${workspace}','${legacy}',now()+interval '1 hour');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,staff_role,board_slug,expires_at) VALUES
      ('${digest(staffInvite)}','staff','${email}','${workspace}','manager',NULL,now()+interval '1 hour'),
      ('${digest(portalLink)}','customer','${email}','${workspace}',NULL,'feedback',now()+interval '1 hour');`);

  async function post(path, payload, status, session) {
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    if (session) headers.Cookie = `echo_session=${session}`;
    const response = await fetch(origin+path, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    assert.equal(response.status, status, path);
    return response.json();
  }
  const complete = (link, status, secret = replacementPassword) =>
    post('/api/onboarding/complete', { token: link, name: 'Verified member', password: secret }, status);
  const member = id => `/api/echo/${slug}/members/${id}`;
  async function mailedToken(address, subject) {
    let message;
    await expect.poll(async () => {
      const result=await fetch(mailbox+'/api/v1/messages?limit=200',{signal:AbortSignal.timeout(3000)});
      message=(await result.json()).messages.find(item=>item.Subject===subject&&item.To.some(to=>to.Address===address));
      return Boolean(message);
    }).toBe(true);
    const response=await fetch(mailbox+'/api/v1/message/'+message.ID,{signal:AbortSignal.timeout(3000)});
    return (await response.json()).Text.match(/#token=([\w-]{43})/)[1];
  }

  const unrelated = randomUUID();
  const unrelatedLink = token();
  sql(`INSERT INTO workspaces (id,slug,name) VALUES ('${unrelated}','portal-${unrelated.slice(0,8)}','Separate portal');
    INSERT INTO boards (workspace_id,slug,name,audience) VALUES ('${unrelated}','feedback','Feedback','public');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,board_slug,expires_at)
      VALUES ('${digest(unrelatedLink)}','customer','${email}','${unrelated}','feedback',now()+interval '1 hour');`);
  const unrelatedViewer=await complete(unrelatedLink,200);
  assert.notEqual(unrelatedViewer.viewer.id,legacy);
  assert.equal(unrelatedViewer.viewer.role,'customer');
  const stillSignedIn = await fetch(`${origin}/api/echo/${slug}`, { headers: { Cookie: `echo_session=${legacySession}` } });
  assert.equal(stillSignedIn.status,200);
  assert.equal((await stillSignedIn.json()).viewer?.id,legacy);
  assert.equal(sql(`SELECT active::text FROM memberships WHERE workspace_id='${workspace}' AND account_id='${legacy}'`),'true');

  await complete(staffInvite,410);
  await complete(portalLink,409);
  assert.equal((await (await fetch(origin+'/api/echo/'+slug,{
    headers:{Cookie:`echo_session=${legacySession}`},
  })).json()).viewer?.id,legacy);
  const accepted=await post(`/api/echo/${slug}/auth/login`,{email,password},200);
  assert.equal(accepted.viewer.role,'admin');
  assert.equal(accepted.viewer.id,legacy);
  await post(`/api/echo/${slug}/auth/login`,{email,password:replacementPassword},401);
  await complete(staffInvite,410);

  // A retired row marked active by an older build is still unable to sign in.
  sql(`UPDATE memberships SET onboarding_replaced_at=now() WHERE workspace_id='${workspace}' AND account_id='${legacy}';
    UPDATE accounts SET password_hash=NULL WHERE id='${legacy}'`);
  await post(member(legacy),{ role: 'admin', active: true, version: 1 },409,ownerSession);
  await post(member(owner),{ role: 'contributor', active: true, version: 1 },409,ownerSession);
  assert.equal(sql(`SELECT role FROM memberships WHERE workspace_id='${workspace}' AND account_id='${owner}'`),'admin');

  const customer = randomUUID();
  const customerEmail = customer+'@retirement.example';
  const customerSession = token();
  const customerLink = token();
  sql(`INSERT INTO accounts (id,email,name,password_hash) VALUES
      ('${customer}','${customerEmail}','Granted legacy customer','${passwordHash}');
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${workspace}','${customer}','customer');
    INSERT INTO sessions (token_hash,workspace_id,account_id,expires_at)
      VALUES ('${digest(customerSession)}','${workspace}','${customer}',now()+interval '1 hour');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,board_slug,expires_at)
      VALUES ('${digest(customerLink)}','customer','${customerEmail}','${unrelated}','feedback',now()+interval '1 hour');`);
  const api = '/api/echo/'+slug;
  const {id: privateBoard} = await post(api+'/boards',{
    name:'Authorized customer feedback',slug:'private-feedback',description:'Only explicitly granted viewers.',audience:'custom',
  },200,ownerSession);
  await post(api+'/boards/'+privateBoard+'/grants',{account:customer,active:true,version:1},200,ownerSession);
  const preservedGrant = await fetch(origin+api,{headers:{Cookie:`echo_session=${customerSession}`}});
  assert.equal(preservedGrant.status,200);
  const customerView = await preservedGrant.json();
  assert.equal(customerView.viewer?.id,customer);
  assert.ok(customerView.boards.some(board=>board.id===privateBoard));
  sql(`UPDATE memberships SET active=false WHERE workspace_id='${workspace}' AND account_id='${customer}'`);
  const separatedCustomer=await complete(customerLink,200);
  assert.notEqual(separatedCustomer.viewer.id,customer);
  assert.equal(sql(`SELECT active::text FROM memberships WHERE workspace_id='${workspace}' AND account_id='${customer}'`),'false');
  assert.equal(sql(`SELECT count(*) FROM board_grants WHERE workspace_id='${workspace}' AND account_id='${customer}'`),'1');
  assert.equal(sql(`SELECT email FROM accounts WHERE id='${customer}'`),'legacy:'+customerEmail);
  await post(member(customer),{role:'contributor',active:false,version:1},409,ownerSession);
  await post(member(customer),{role:'contributor',active:true,version:1},409,ownerSession);
  assert.equal(sql(`SELECT role FROM memberships WHERE workspace_id='${workspace}' AND account_id='${customer}'`),'customer');
  sql(`UPDATE memberships SET active=true WHERE workspace_id='${workspace}' AND account_id='${customer}'`);
  const verifiedView=await fetch(origin+api,{headers:{Cookie:`echo_session=${customerSession}`}});
  assert.ok((await verifiedView.json()).boards.some(board=>board.id===privateBoard));
  const staffAccess={role:'contributor',active:true,version:1};
  const rejectedInvitation=await post(api+'/invitations',{email:customerEmail,role:'contributor'},409,ownerSession);
  assert.match(rejectedInvitation.error,/People/);
  await post(member(customer),staffAccess,409,ownerSession);
  await post(member(customer),{...staffAccess,replacementAccount:customer},409,ownerSession);

  const legacyStaff=randomUUID(), mailboxAccount=randomUUID(), staffSession=token();
  const staffMailbox=mailboxAccount+'@retirement.example';
  sql(`INSERT INTO accounts (id,email,name,password_hash,email_verified_at) VALUES
      ('${legacyStaff}','legacy:${staffMailbox}','Existing legacy manager','${passwordHash}',NULL),
      ('${mailboxAccount}','${staffMailbox}','Verified mailbox owner','${passwordHash}',now());
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${workspace}','${legacyStaff}','manager');
    INSERT INTO sessions (token_hash,workspace_id,account_id,expires_at)
      VALUES ('${digest(staffSession)}','${workspace}','${legacyStaff}',now()+interval '1 hour');`);
  const legacyStaffView=()=>fetch(origin+api,{headers:{Cookie:`echo_session=${staffSession}`}});
  assert.equal((await (await legacyStaffView()).json()).viewer.role,'manager');
  assert.deepEqual(await post(member(legacyStaff),{role:'contributor',active:true,version:1},200,ownerSession),{id:legacyStaff});
  assert.equal((await (await legacyStaffView()).json()).viewer.role,'contributor');
  assert.equal(sql(`SELECT count(*) FROM memberships WHERE workspace_id='${workspace}' AND account_id='${mailboxAccount}'`),'0');
  assert.deepEqual(await post(member(legacyStaff),{role:'contributor',active:false,version:2},200,ownerSession),{id:legacyStaff});
  assert.equal((await (await legacyStaffView()).json()).viewer,null);
  await post(member(legacyStaff),{role:'contributor',active:true,version:3},409,ownerSession);

  const demo = randomUUID();
  const demoEmail = demo + '@example.test';
  const demoSession = token();
  const demoLink = token();
  sql(`INSERT INTO accounts (id,email,name,password_hash) VALUES
      ('${demo}','demo:${workspace}:${demoEmail}','Granted demo customer','${passwordHash}');
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${workspace}','${demo}','customer');
    INSERT INTO sessions (token_hash,workspace_id,account_id,expires_at)
      VALUES ('${digest(demoSession)}','${workspace}','${demo}',now()+interval '1 hour');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,board_slug,expires_at)
      VALUES ('${digest(demoLink)}','customer','${demoEmail}','${workspace}','feedback',now()+interval '1 hour');`);
  await post(api+'/boards/'+privateBoard+'/grants',{account:demo,active:true,version:2},200,ownerSession);
  await complete(demoLink,409);
  const preservedDemo = await fetch(origin+api,{headers:{Cookie:`echo_session=${demoSession}`}});
  const demoView = await preservedDemo.json();
  assert.equal(preservedDemo.status,200);
  assert.equal(demoView.viewer?.id,demo);
  assert.ok(demoView.boards.some(board=>board.id===privateBoard));
  assert.equal(sql(`SELECT count(*) FROM accounts WHERE email='${demoEmail}'`),'0');
  assert.equal((await complete(demoLink,200,password)).viewer.id,demo);

  const scopedOriginal=randomUUID(), scopedVerified=randomUUID(), scopedSession=token();
  const scopedAddress=scopedVerified+'@retirement.example';
  const scopedVerifiedHash=await hashPassword(replacementPassword);
  const verifiedSession=token(), scopedReset=token();
  const suspendedDemo=randomUUID(), suspendedAddress=suspendedDemo+'@retirement.example';
  sql(`INSERT INTO accounts (id,email,name,password_hash) VALUES
    ('${suspendedDemo}','demo:${workspace}:${suspendedAddress}','Suspended workspace customer','${passwordHash}');
    INSERT INTO memberships (workspace_id,account_id,role,active)
      VALUES ('${workspace}','${suspendedDemo}','customer',false);`);
  const suspendedInvitation=await post(api+'/invitations',{email:suspendedAddress,role:'contributor'},409,ownerSession);
  assert.match(suspendedInvitation.error,/People/);
  assert.equal(sql(`SELECT count(*) FROM onboarding_links WHERE workspace_id='${workspace}' AND email='${suspendedAddress}' AND kind='staff'`),'0');
  sql(`UPDATE memberships SET active=true,role='manager' WHERE workspace_id='${workspace}' AND account_id='${suspendedDemo}'`);
  await post(api+'/invitations',{email:suspendedAddress,role:'contributor'},409,ownerSession);
  assert.equal(sql(`SELECT count(*) FROM onboarding_links WHERE workspace_id='${workspace}' AND email='${suspendedAddress}' AND kind='staff'`),'0');
  sql(`INSERT INTO accounts (id,email,name,password_hash,email_verified_at) VALUES
    ('${scopedOriginal}','demo:${workspace}:${scopedAddress}','Scoped original','${passwordHash}',NULL),
    ('${scopedVerified}','${scopedAddress}','Verified scoped owner','${scopedVerifiedHash}',now());
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${workspace}','${scopedOriginal}','customer'),
      ('${unrelated}','${scopedVerified}','customer');
    INSERT INTO sessions (token_hash,workspace_id,account_id,expires_at)
      VALUES ('${digest(scopedSession)}','${workspace}','${scopedOriginal}',now()+interval '1 hour');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,expires_at)
      VALUES ('${digest(scopedReset)}','reset','${scopedAddress}','${unrelated}',now()+interval '1 hour');`);
  await complete(scopedReset,400,password);
  const scopedStaffGrant={role:'contributor',active:true,version:1};
  const scopedInvitation=await post(api+'/invitations',{email:scopedAddress,role:'contributor'},409,ownerSession);
  assert.match(scopedInvitation.error,/People/);
  assert.equal(sql(`SELECT count(*) FROM onboarding_links WHERE email='${scopedAddress}' AND kind='staff'`),'0');
  await post(member(scopedOriginal),scopedStaffGrant,409,ownerSession);
  await post(member(scopedOriginal),{...scopedStaffGrant,replacementAccount:scopedOriginal},409,ownerSession);
  assert.deepEqual(await post(member(scopedOriginal),{...scopedStaffGrant,replacementAccount:scopedVerified},200,ownerSession),
    {id:scopedVerified});
  const scopedSessionView=await fetch(origin+api,{headers:{Cookie:`echo_session=${scopedSession}`}});
  assert.equal((await scopedSessionView.json()).viewer.role,'customer');
  const scopedLogin=await post(api+'/auth/login',{email:scopedAddress,password},200);
  assert.equal(scopedLogin.viewer.id,scopedOriginal);
  assert.equal(scopedLogin.viewer.role,'customer');
  const scopedStaff=await post(api+'/auth/login',{email:scopedAddress,password:replacementPassword},200);
  assert.equal(scopedStaff.viewer.id,scopedVerified);
  assert.equal(scopedStaff.viewer.role,'contributor');
  sql(`INSERT INTO sessions (token_hash,workspace_id,account_id,expires_at)
      VALUES ('${digest(verifiedSession)}','${workspace}','${scopedVerified}',now()+interval '1 hour');`);
  await complete(scopedReset,400,password);
  const preservedStaffSession=await fetch(origin+api,{headers:{Cookie:`echo_session=${verifiedSession}`}});
  assert.equal((await preservedStaffSession.json()).viewer?.id,scopedVerified);
  assert.equal((await post(api+'/auth/login',{email:scopedAddress,password:replacementPassword},200)).viewer.id,scopedVerified);
  sql(`UPDATE memberships SET active=false WHERE account_id='${scopedOriginal}' AND workspace_id='${workspace}'`);
  await complete(scopedReset,400,password);
  sql(`UPDATE memberships SET active=true WHERE account_id='${scopedOriginal}' AND workspace_id='${workspace}'`);
  const staffVersion=()=>Number(sql(`SELECT version FROM memberships WHERE account_id='${scopedVerified}' AND workspace_id='${workspace}'`));
  await post(member(scopedVerified),{role:'contributor',active:false,version:staffVersion()},200,ownerSession);
  await complete(scopedReset,400,password);
  await post(member(scopedVerified),{role:'contributor',active:true,version:staffVersion()},200,ownerSession);
  assert.equal((await post(api+'/auth/login',{email:scopedAddress,password},200)).viewer.id,scopedOriginal);
  async function signInSession(email, secret, accountId, role) {
    const login=await fetch(origin+api+'/auth/login',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({email,password:secret}),
    });
    assert.equal(login.status,200);
    const {viewer}=await login.json();
    assert.equal(viewer.id,accountId);
    assert.equal(viewer.role,role);
    return login.headers.get('set-cookie').split(';')[0].split('=')[1];
  }
  const contributorSession=await signInSession(scopedAddress,replacementPassword,scopedVerified,'contributor');
  await post(member(scopedVerified),{role:'admin',active:true,version:staffVersion()},200,ownerSession);
  const ownerChange={role:'contributor',active:true,version:1};
  await post(member(owner),ownerChange,401,contributorSession);
  const proofSession=await signInSession(scopedAddress,replacementPassword,scopedVerified,'admin');
  sql(`UPDATE accounts SET password_hash='${scopedVerifiedHash}' WHERE id='${scopedOriginal}'`);
  await post(api+'/auth/login',{email:scopedAddress,password:replacementPassword},401);
  await post(member(owner),ownerChange,409,ownerSession);
  await post(member(owner),ownerChange,428,proofSession);
  const ownerDemotion=await post(member(owner),{...ownerChange,password:replacementPassword},409,proofSession);
  assert.match(ownerDemotion.error,/could not confirm/);
  sql(`UPDATE accounts SET password_hash='${passwordHash}' WHERE id='${scopedOriginal}'`);
  for(let attempt=1;attempt<8;attempt++) {
    await post(member(owner),{...ownerChange,password:token()},409,proofSession);
  }
  await post(member(owner),{...ownerChange,password:replacementPassword},429,proofSession);
  assert.equal(sql(`SELECT role,version FROM memberships WHERE account_id='${owner}' AND workspace_id='${workspace}'`),'admin|1');
  sql(`UPDATE onboarding_attempts SET expires_at=now()-interval '1 second' WHERE key='${digest('admin-confirmation:'+scopedVerified)}'`);
  const ownerVersion=()=>Number(sql(`SELECT version FROM memberships WHERE account_id='${owner}' AND workspace_id='${workspace}'`));
  const evidence=process.env.ECHO_ADMIN_REVIEW_DIR;
  if(evidence)await mkdir(evidence,{recursive:true});
  const sizes=evidence?[[1440,900],[820,900],[375,812],[1280,600],[375,600]]:[[1280,900]];
  const handoff=await chromium.launch();
  try {
    for(const [width,height] of sizes){
      const admin=await handoff.newContext({viewport:{width,height}});
      await admin.addCookies([{name:'echo_session',value:proofSession,url:origin}]);
      const page=await admin.newPage();
      const capture=name=>evidence&&page.screenshot({path:join(evidence,`${width}x${height}-${name}.png`),animations:'disabled'});
      await page.goto(origin+'/w/'+slug+'/staff/people');
      await page.getByRole('button',{name:'Edit Verified admin',exact:true}).click();
      const modal=page.getByRole('dialog',{name:'Edit member'});
      await modal.getByRole('combobox',{name:'Role',exact:true}).click();
      await page.getByRole('option',{name:'Contributor',exact:true}).click();
      await capture('edit');
      const save=modal.getByRole('button',{name:'Save member',exact:true});
      await save.click();
      const field=modal.getByLabel('Your current password');
      await expect(field).toBeFocused();
      await expect(save).toBeDisabled();
      if(width<=375){
        const checkbox=await modal.getByRole('checkbox',{name:'Active membership'}).boundingBox();
        const x=checkbox.x+checkbox.width/2;
        const canTapRole=await modal.getByRole('combobox',{name:'Role',exact:true}).evaluate((node,x)=>{
          const {bottom}=node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x,bottom-2));
        },x);
        assert.ok(canTapRole,'The membership checkbox must leave the full Role control tappable');
        const canTapPasswordLabel=await field.locator('..').evaluate((node,x)=>{
          const {top}=node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x,top+2));
        },x);
        assert.ok(canTapPasswordLabel,'The membership checkbox must leave the password label tappable');
      }
      await capture('confirm');
      await field.fill(randomUUID());
      await save.click();
      await expect(modal.getByRole('alert')).toContainText('could not confirm');
      await expect(field).toHaveValue('');
      await capture('error');
      await field.fill(replacementPassword);
      await save.click();
      await expect(modal).toHaveCount(0);
      assert.equal(sql(`SELECT role FROM memberships WHERE account_id='${owner}' AND workspace_id='${workspace}'`),'contributor');
      await capture('success');
      await post(member(owner),{role:'admin',active:true,version:ownerVersion()},200,proofSession);
      await admin.close();
    }
  } finally { await handoff.close(); }
  ownerSession=await signInSession(owner+'@example.test',password,owner,'admin');
  await post(member(scopedVerified),{role:'contributor',active:true,version:staffVersion()},200,ownerSession);

  const assignmentWorkspace=randomUUID(), assignmentSlug='assignment-'+assignmentWorkspace.slice(0,8);
  const assignmentAdmin=randomUUID(), assignmentCustomer=randomUUID(), assignmentVerified=randomUUID();
  const assignmentEmail=assignmentCustomer+'@retirement.example';
  const assignmentAdminEmail=assignmentAdmin+'@retirement.example';
  const assignmentApi='/api/echo/'+assignmentSlug;
  const sharedSecretHash=await hashPassword(password);
  assert.notEqual(sharedSecretHash,passwordHash);
  sql(`INSERT INTO workspaces (id,slug,name) VALUES ('${assignmentWorkspace}','${assignmentSlug}','Staff assignment test');
    INSERT INTO accounts (id,email,name,password_hash,email_verified_at) VALUES
      ('${assignmentAdmin}','${assignmentAdminEmail}','Independent administrator','${passwordHash}',now()),
      ('${assignmentCustomer}','demo:${assignmentWorkspace}:${assignmentEmail}','Existing workspace customer','${passwordHash}',NULL),
      ('${assignmentVerified}','${assignmentEmail}','Verified staff candidate','${sharedSecretHash}',now());
    INSERT INTO memberships (workspace_id,account_id,role) VALUES
      ('${assignmentWorkspace}','${assignmentAdmin}','admin'),('${assignmentWorkspace}','${assignmentCustomer}','customer');`);
  const assignmentLogin=await fetch(origin+assignmentApi+'/auth/login',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:assignmentAdminEmail,password}),
  });
  assert.equal(assignmentLogin.status,200);
  assert.equal((await assignmentLogin.json()).viewer.id,assignmentAdmin);
  const assignmentSession=assignmentLogin.headers.get('set-cookie').split(';')[0].split('=')[1];
  const assignmentMember=assignmentApi+'/members/'+assignmentCustomer;
  const grant={role:'contributor',active:true,version:1,replacementAccount:assignmentVerified};
  assert.deepEqual(await post(assignmentMember,grant,200,assignmentSession),{id:assignmentVerified});
  const assignmentState=()=>sql(`SELECT active,pending_signin FROM memberships WHERE workspace_id='${assignmentWorkspace}' AND account_id='${assignmentVerified}'`);
  assert.equal(assignmentState(),'f|t');
  assert.equal((await post(assignmentApi+'/auth/login',{email:assignmentEmail,password},200)).viewer.id,assignmentCustomer);
  const forcedActive={role:'contributor',active:true,version:1};
  await post(assignmentApi+'/members/'+assignmentVerified,forcedActive,200,assignmentSession);
  assert.equal(assignmentState(),'f|t');
  if(evidence){
    const pendingView=await chromium.launch();
    try {
      for(const [width,height] of sizes){
        const admin=await pendingView.newContext({viewport:{width,height}});
        await admin.addCookies([{name:'echo_session',value:assignmentSession,url:origin}]);
        const page=await admin.newPage();
        await page.goto(origin+'/w/'+assignmentSlug+'/staff/people');
        await expect(page.getByText('Pending sign-in',{exact:true})).toBeVisible();
        await page.screenshot({path:join(evidence,`${width}x${height}-pending.png`),animations:'disabled'});
        await page.getByRole('button',{name:'Edit Verified staff candidate',exact:true}).click();
        await expect(page.getByText('This member gets access after signing in with their own password.',{exact:true})).toBeVisible();
        await page.screenshot({path:join(evidence,`${width}x${height}-pending-edit.png`),animations:'disabled'});
        await admin.close();
      }
    } finally { await pendingView.close(); }
  }
  await post('/api/onboarding/reset',{email:assignmentEmail,workspace:assignmentSlug},202);
  const pendingReset=await mailedToken(assignmentEmail,'Reset your Neander Customer Feedback password');
  await complete(pendingReset,400,password);
  const staffPassword=token();
  await complete(pendingReset,200,staffPassword);
  assert.equal((await post(assignmentApi+'/auth/login',{email:assignmentEmail,password:staffPassword},200)).viewer.id,assignmentVerified);
  assert.equal(assignmentState(),'t|f');
  assert.equal((await post(assignmentApi+'/auth/login',{email:assignmentEmail,password},200)).viewer.id,assignmentCustomer);
  const rejectedLogin={email:assignmentEmail,password:token()};
  for(let attempt=0;attempt<7;attempt++) await post(assignmentApi+'/auth/login',rejectedLogin,401);
  assert.equal((await post(assignmentApi+'/auth/login',{email:assignmentEmail,password},200)).viewer.id,assignmentCustomer);
  await post(assignmentApi+'/auth/login',rejectedLogin,401);
  await post(assignmentApi+'/auth/login',rejectedLogin,429);

  const replaceable=randomUUID();
  const replaceableEmail=replaceable+'@example.test';
  const replaceableStaff=token(), replaceablePortal=token();
  sql(`INSERT INTO accounts (id,email,name,password_hash) VALUES
      ('${replaceable}','${replaceableEmail}','Legacy customer','${passwordHash}');
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${workspace}','${replaceable}','customer');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,staff_role,board_slug,expires_at) VALUES
      ('${digest(replaceableStaff)}','staff','${replaceableEmail}','${workspace}','manager',NULL,now()+interval '1 hour'),
      ('${digest(replaceablePortal)}','customer','${replaceableEmail}','${unrelated}',NULL,'feedback',now()+interval '1 hour');`);
  await complete(replaceableStaff,409);
  assert.notEqual((await complete(replaceablePortal,200)).viewer.id,replaceable);
  assert.equal(sql(`SELECT (revoked_at IS NOT NULL)::text FROM onboarding_links WHERE token_hash='${digest(replaceableStaff)}'`),'true');
  await complete(replaceableStaff,410);

  const linkedScoped=randomUUID();
  const linkedEmail=linkedScoped+'@example.test';
  const companyLink=token(), linkWorkspace=token();
  sql(`INSERT INTO accounts (id,email,name,password_hash) VALUES
      ('${linkedScoped}','demo:${workspace}:${linkedEmail}','Existing workspace customer','${passwordHash}');
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${workspace}','${linkedScoped}','customer');
    INSERT INTO board_grants (workspace_id,board_id,account_id) VALUES ('${workspace}','${privateBoard}','${linkedScoped}');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,board_slug,expires_at) VALUES
      ('${digest(companyLink)}','company','${linkedEmail}',NULL,NULL,now()+interval '1 hour'),
      ('${digest(linkWorkspace)}','customer','${linkedEmail}','${workspace}','feedback',now()+interval '1 hour');`);
  const linkedAccount=await post('/api/onboarding/complete',{
    token:companyLink,password:replacementPassword,name:'Verified workspace owner',workspaceName:'Linked company',
    slug:'linked-'+linkedScoped.slice(0,8),
  },200);
  assert.notEqual(linkedAccount.viewer.id,linkedScoped);
  const details=await post('/api/onboarding/inspect',{token:linkWorkspace},200);
  assert.equal(details.requiresWorkspacePassword,true);
  await complete(linkWorkspace,409);
  for(const [echoPassword,workspacePassword] of [[token(),password],[replacementPassword,token()]]) {
    await post('/api/onboarding/complete',{token:linkWorkspace,password:echoPassword,workspacePassword},401);
    assert.equal(sql(`SELECT count(*) FROM board_grants WHERE workspace_id='${workspace}' AND board_id='${privateBoard}' AND account_id='${linkedScoped}'`),'1');
  }
  const oldBoardVersion=Number(sql(`SELECT version FROM boards WHERE id='${privateBoard}'`));
  const linkingBrowser=await chromium.launch();
  let attached;
  try {
    const page=await linkingBrowser.newPage({viewport:{width:390,height:844}});
    await page.goto(origin+'/join#token='+linkWorkspace);
    await page.getByLabel('Your Neander Customer Feedback password',{exact:true}).fill(replacementPassword);
    await page.getByLabel('Your existing workspace password',{exact:true}).fill(password);
    const pending=page.waitForResponse(response=>response.url().endsWith('/api/onboarding/complete'));
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    const response=await pending;
    assert.equal(response.status(),200);
    await page.waitForURL(origin+'/w/'+slug+'/board/feedback');
    const visitorApi='/api/portal/'+slug;
    const workspaceView=await page.request.get(origin+visitorApi);
    assert.equal(workspaceView.status(),200);
    attached=await workspaceView.json();
    assert.ok(attached.boards.some(board=>board.id===privateBoard));
    const grantRoute=api+'/boards/'+privateBoard+'/grants';
    await post(grantRoute,{account:linkedScoped,active:false,version:oldBoardVersion},409,ownerSession);
    const currentBoardVersion=Number(sql(`SELECT version FROM boards WHERE id='${privateBoard}'`));
    assert.equal(currentBoardVersion,oldBoardVersion+1);
    await post(grantRoute,{account:linkedAccount.viewer.id,active:false,version:currentBoardVersion},200,ownerSession);
    const revoked=await page.request.get(origin+visitorApi);
    assert.ok(!(await revoked.json()).boards.some(board=>board.id===privateBoard));
  } finally {
    await linkingBrowser.close();
  }
  assert.equal(attached.viewer.id,linkedAccount.viewer.id);
  assert.equal(attached.viewer.role,'customer');
  assert.equal(sql(`SELECT count(*)::text FROM board_grants WHERE board_id='${privateBoard}'
    AND account_id IN ('${linkedScoped}','${linkedAccount.viewer.id}')`),'0');

  const former = randomUUID();
  const verified = randomUUID();
  const approvedEmail = verified+'@example.test';
  const outstanding = token();
  sql(`INSERT INTO accounts (id,email,name,password_hash,email_verified_at) VALUES
    ('${former}','retired:${former}:${approvedEmail}','Formerly suspended staff',NULL,NULL),
    ('${verified}','${approvedEmail}','Verified member','${passwordHash}',now());
    INSERT INTO memberships (workspace_id,account_id,role,active) VALUES ('${workspace}','${former}','manager',false);
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,staff_role,expires_at) VALUES
      ('${digest(outstanding)}','staff','${approvedEmail}','${workspace}','admin',now()+interval '1 hour');`);
  const login = status => post(api+'/auth/login',{email:approvedEmail,password},status);
  await login(401);
  await complete(outstanding,410,password);
  const requestedRestore={role:'contributor',active:true,version:1};
  await post(member(former),requestedRestore,409,ownerSession);
  await post(member(former),{...requestedRestore,replacementAccount:customer},409,ownerSession);
  await login(401);
  const people=await fetch(origin+api+'/members?kind=staff',{headers:{Cookie:`echo_session=${ownerSession}`}});
  assert.deepEqual((await people.json()).members.find(person=>person.id===former)?.replacement,{id:verified,email:approvedEmail});
  const blockedInvitation=await post(api+'/invitations',{email:approvedEmail,role:'contributor'},409,ownerSession);
  assert.match(blockedInvitation.error,/People/);
  assert.equal(sql(`SELECT count(*) FROM onboarding_links WHERE workspace_id='${workspace}' AND email='${approvedEmail}'
    AND kind='staff' AND NOT token_hash='${digest(outstanding)}'`),'0');
  const browser=await chromium.launch();
  try {
    const admin=await browser.newContext({viewport:{width:390,height:844}});
    await admin.addCookies([{name:'echo_session',value:ownerSession,url:origin}]);
    const page=await admin.newPage();
    await page.goto(origin+'/w/'+slug+'/staff/people');
    await page.getByRole('button',{name:'Edit Formerly suspended staff',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Edit member'});
    await dialog.getByRole('combobox',{name:'Role',exact:true}).click();
    await page.getByRole('option',{name:'Contributor',exact:true}).click();
    await dialog.getByRole('checkbox',{name:'Active membership',exact:true}).check();
    const submit=dialog.getByRole('button',{name:'Save member',exact:true});
    await expect(submit).toBeDisabled();
    await dialog.getByRole('checkbox',{name:'Restore access to '+approvedEmail,exact:true}).check();
    await expect(submit).toBeEnabled();
    const restored=page.waitForResponse(r=>r.url().endsWith(member(former))&&r.request().method()==='POST');
    await submit.click();
    const response=await restored;
    assert.equal(response.status(),200,await response.text());
    assert.equal(response.request().postDataJSON().replacementAccount,verified);
    assert.equal((await response.json()).id,verified);
    await expect(dialog).toHaveCount(0);

    await page.getByRole('combobox',{name:'Group',exact:true}).click();
    await page.getByRole('option',{name:'Customers',exact:true}).click();
    await page.getByRole('button',{name:'Edit Granted legacy customer',exact:true}).click();
    await dialog.getByRole('combobox',{name:'Role',exact:true}).click();
    await page.getByRole('option',{name:'Contributor',exact:true}).click();
    await expect(submit).toBeDisabled();
    await dialog.getByRole('checkbox',{name:'Assign staff access to '+customerEmail,exact:true}).check();
    const assigned=page.waitForResponse(r=>r.url().endsWith(member(customer))&&r.request().method()==='POST');
    await submit.click();
    const assignment=await assigned;
    assert.equal(assignment.status(),200,await assignment.text());
    assert.equal((await assignment.json()).id,separatedCustomer.viewer.id);
    await expect(dialog).toHaveCount(0);
  } finally {
    await browser.close();
  }
  assert.equal(sql(`SELECT (revoked_at IS NOT NULL)::text FROM onboarding_links WHERE token_hash='${digest(outstanding)}'`),'true');
  await complete(outstanding,410,password);
  const restoredStaff=await login(200);
  assert.equal(restoredStaff.viewer.id,verified);
  assert.equal(restoredStaff.viewer.role,'contributor');
  assert.equal(sql(`SELECT active::text FROM memberships WHERE workspace_id='${workspace}' AND account_id='${former}'`),'false');
  const verifiedStaff=await post(api+'/auth/login',{email:customerEmail,password:replacementPassword},200);
  assert.equal(verifiedStaff.viewer.id,separatedCustomer.viewer.id);
  assert.equal(verifiedStaff.viewer.role,'contributor');
  const legacyCustomer=await post(api+'/auth/login',{email:customerEmail,password},200);
  assert.equal(legacyCustomer.viewer.id,customer);
  assert.equal(legacyCustomer.viewer.role,'customer');

  const firstPasswordId=randomUUID(), firstPasswordEmail=firstPasswordId+'@retirement.example';
  sql(`INSERT INTO accounts (id,email,name) VALUES
    ('${firstPasswordId}','${firstPasswordEmail}','Passwordless customer');
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${workspace}','${firstPasswordId}','customer')`);
  await post(api+'/invitations',{email:firstPasswordEmail,role:'contributor'},202,ownerSession);
  const firstPasswordViewer=await complete(await mailedToken(firstPasswordEmail,'You’re invited to a Neander Customer Feedback workspace'),200);
  assert.equal(firstPasswordViewer.viewer.id,firstPasswordId);
  assert.equal(firstPasswordViewer.viewer.role,'contributor');
  assert.equal((await post(api+'/auth/login',{email:firstPasswordEmail,password:replacementPassword},200)).viewer.id,firstPasswordId);
  assert.equal(sql(`SELECT count(*) FROM memberships WHERE account_id='${firstPasswordId}' AND workspace_id<>'${workspace}'`),'0');

  const elsewhere=randomUUID(), elsewhereEmail=elsewhere+'@retirement.example';
  sql(`INSERT INTO accounts (id,email,name,password_hash) VALUES
    ('${elsewhere}','${elsewhereEmail}','Existing unverified staff','${passwordHash}');
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ('${unrelated}','${elsewhere}','manager')`);
  await post(api+'/invitations',{email:elsewhereEmail,role:'contributor'},202,ownerSession);
  const invited=await complete(await mailedToken(elsewhereEmail,'You’re invited to a Neander Customer Feedback workspace'),200);
  assert.notEqual(invited.viewer.id,elsewhere);
  assert.equal(invited.viewer.role,'contributor');
  assert.equal(sql(`SELECT role FROM memberships WHERE workspace_id='${unrelated}' AND account_id='${elsewhere}' AND active`),'manager');
  assert.equal(sql(`SELECT count(*) FROM memberships WHERE workspace_id='${unrelated}' AND account_id='${invited.viewer.id}'`),'0');

  await post('/api/onboarding/reset',{email:customerEmail,workspace:slug},202);
  const reset=await mailedToken(customerEmail,'Reset your Neander Customer Feedback password');
  await complete(reset,400,password);
  // Older data can already contain the same password on both account records.
  sql(`UPDATE accounts SET password_hash='${passwordHash}' WHERE id='${separatedCustomer.viewer.id}'`);
  await post(api+'/auth/login',{email:customerEmail,password},401);
  await post(member(customer),{role:'customer',active:false,version:1},200,ownerSession);
  await post(api+'/auth/login',{email:customerEmail,password},401);
  await complete(reset,200,replacementPassword);
  assert.equal((await post(api+'/auth/login',{email:customerEmail,password:replacementPassword},200)).viewer.role,'contributor');
}
