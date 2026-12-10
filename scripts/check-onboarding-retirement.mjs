import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '../lib/echo/password.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

export async function checkOnboardingRetirement(origin, sql) {
  const workspace = randomUUID();
  const slug = 'retirement-' + workspace.slice(0, 8);
  const legacy = randomUUID();
  const owner = randomUUID();
  const ownerSession = token();
  const legacySession = token();
  const staffInvite = token();
  const portalLink = token();
  const email = legacy + '@example.test';
  const password = token();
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
  const complete = (link, status) => post('/api/onboarding/complete', { token: link, name: 'Verified member', password }, status);
  const member = id => `/api/echo/${slug}/members/${id}`;

  const unrelated = randomUUID();
  const unrelatedLink = token();
  sql(`INSERT INTO workspaces (id,slug,name) VALUES ('${unrelated}','portal-${unrelated.slice(0,8)}','Separate portal');
    INSERT INTO boards (workspace_id,slug,name,audience) VALUES ('${unrelated}','feedback','Feedback','public');
    INSERT INTO onboarding_links (token_hash,kind,email,workspace_id,board_slug,expires_at)
      VALUES ('${digest(unrelatedLink)}','customer','${email}','${unrelated}','feedback',now()+interval '1 hour');`);
  await complete(unrelatedLink,409);
  const stillSignedIn = await fetch(`${origin}/api/echo/${slug}`, { headers: { Cookie: `echo_session=${legacySession}` } });
  assert.equal(stillSignedIn.status,200);
  assert.equal((await stillSignedIn.json()).viewer?.id,legacy);
  assert.equal(sql(`SELECT active::text FROM memberships WHERE workspace_id='${workspace}' AND account_id='${legacy}'`),'true');

  await complete(staffInvite,410);
  const accepted = await complete(portalLink,200);
  assert.equal(accepted.viewer.role,'customer');
  assert.notEqual(accepted.viewer.id,legacy);
  await complete(staffInvite,410);
  assert.equal(sql(`SELECT (revoked_at IS NOT NULL)::text FROM onboarding_links WHERE token_hash='${digest(staffInvite)}'`),'true');
  await post(member(legacy),{ role: 'admin', active: true, version: 2 },409,ownerSession);

  // A retired row marked active by an older build is still unable to sign in.
  sql(`UPDATE memberships SET active=true WHERE workspace_id='${workspace}' AND account_id='${legacy}'`);
  await post(member(owner),{ role: 'contributor', active: true, version: 1 },409,ownerSession);
  assert.equal(sql(`SELECT role FROM memberships WHERE workspace_id='${workspace}' AND account_id='${owner}'`),'admin');

  const customer = randomUUID();
  const customerEmail = customer+'@example.test';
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
  await complete(customerLink,409);
  const preservedGrant = await fetch(origin+api,{headers:{Cookie:`echo_session=${customerSession}`}});
  assert.equal(preservedGrant.status,200);
  const customerView = await preservedGrant.json();
  assert.equal(customerView.viewer?.id,customer);
  assert.ok(customerView.boards.some(board=>board.id===privateBoard));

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
  await complete(outstanding,410);
  const restored = await post(member(former),{ role: 'contributor', active: true, version: 1 },200,ownerSession);
  assert.equal(restored.id,verified);
  await complete(outstanding,410);
  assert.equal((await login(200)).viewer.role,'contributor');
  assert.equal(sql(`SELECT active::text FROM memberships WHERE workspace_id='${workspace}' AND account_id='${former}'`),'false');
}
