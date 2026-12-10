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
      VALUES ('${digest(ownerSession)}','${workspace}','${owner}',now()+interval '1 hour');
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
}
