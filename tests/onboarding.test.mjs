import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// Node's test runner needs extensions for the imports that Next resolves.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('/lib/echo/') && /^\.\/[-\w]+$/.test(specifier)) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
const { authenticate, context, cookieName, digest } = await import('../lib/echo/auth.ts');
const { completeLink, inspectLink } = await import('../lib/echo/onboarding.ts');
hooks.deregister();

test('verified onboarding uses a shared identity and retires a legacy session', async t => {
  const source = { id: 'first', slug: 'first', name: 'First' };
  const target = { id: 'second', slug: 'second', name: 'Second' };
  const suspended = { id: 'suspended', slug: 'suspended', name: 'Suspended' };
  const demoEmail = 'demo@example.test';
  const legacyEmail = 'legacy@example.test';
  const name = 'New member';
  const password = randomBytes(24).toString('base64url');
  const demoPassword = randomBytes(24).toString('base64url');
  const legacy = { id: 'legacy', name: 'Prior member', password_hash: 'legacy-hash', verified: false };
  const legacyToken = randomBytes(32).toString('base64url');
  const legacyViewer = { id: legacy.id, name: legacy.name, role: 'manager' };
  const sessions = new Map([[digest(legacyToken), legacyViewer]]);
  const demoSessions = new Map();
  const accounts = new Map([[legacyEmail, legacy]]);
  const demoKey = 'demo:' + source.id + ':' + demoEmail;
  const request = new Request('https://echo.example.test');
  const priorRequest = new Request(request, { headers: { cookie: cookieName + '=' + legacyToken } });
  const queries = [];
  const rows = (pattern, result = () => []) => queries.push([pattern, result]);
  const db = {
    async query(sql, args = []) {
      const expected = queries.shift();
      assert.ok(expected, 'Unexpected database query');
      assert.match(sql.trim(), expected[0]);
      return { rows: expected[1](args) ?? [] };
    },
    release() {},
  };
  const originalEnv = process.env;
  const originalPool = globalThis.echoDatabase;
  globalThis.echoDatabase = { connect: async () => db };
  process.env = { ...originalEnv, DATABASE_URL: 'fixture', ECHO_APP_ORIGIN: new URL(request.url).origin };
  delete process.env.NEANDER_EMAIL_FROM;
  delete process.env.AWS_SES_CONFIGURATION_SET;
  t.after(() => {
    process.env = originalEnv;
    globalThis.echoDatabase = originalPool;
  });

  rows(/^SELECT 1 FROM boards/, () => [{}]);
  rows(/^SELECT 1 FROM accounts/);
  rows(/^INSERT INTO accounts/, ([key, label, passwordHash]) => {
    assert.equal(key, demoKey);
    const account = { id: 'demo', name: label, password_hash: passwordHash };
    accounts.set(key, account);
    return [account];
  });
  let demoActive = false;
  let verifiedMember;
  rows(/^INSERT INTO memberships/, args => {
    assert.deepEqual(args, [source.id, 'demo']);
    demoActive = true;
  });
  rows(/^DELETE FROM sessions WHERE expires_at/);
  rows(/^INSERT INTO sessions/, ([token, workspaceId, id]) => {
    assert.deepEqual([workspaceId, id], [source.id, 'demo']);
    demoSessions.set(token, { id, name, role: 'customer' });
  });
  const signup = await authenticate({ db, workspace: source, viewer: null }, request, 'signup',
    { email: demoEmail, name, password: demoPassword });
  assert.equal(signup.status, 200);
  const demoRequest = new Request(request, { headers: { cookie: signup.headers.get('set-cookie').split(';')[0] } });

  function readDemoSession() {
    rows(/^SELECT id,slug,name FROM workspaces/, () => [source]);
    rows(/^SELECT a.id,a.name,m.role,s.email_only FROM sessions/, ([workspaceId, token]) => {
      assert.equal(workspaceId, source.id);
      return demoActive && demoSessions.has(token) ? [demoSessions.get(token)] : [];
    });
    return context(db, source.slug, demoRequest, false);
  }
  assert.equal((await readDemoSession()).viewer.id, 'demo');

  function readLegacySession() {
    rows(/^SELECT id,slug,name FROM workspaces/, () => [source]);
    rows(/^SELECT a.id,a.name,m.role,s.email_only FROM sessions/, ([workspaceId, token]) => {
      assert.equal(workspaceId, source.id);
      return sessions.has(token) ? [sessions.get(token)] : [];
    });
    return context(db, source.slug, priorRequest, false);
  }
  assert.deepEqual((await readLegacySession()).viewer, legacyViewer);

  function customerLink(email, workspace, kind = 'customer') {
    const token = randomBytes(32).toString('base64url');
    const link = { id: token.slice(0, 12), kind, email, workspace_id: workspace.id, workspace_slug: workspace.slug };
    let used = false;
    const readLink = () => rows(/^SELECT l.id,l.kind/, ([tokenHash]) => {
      assert.equal(tokenHash, digest(token));
      return used ? [] : [link];
    });
    return {
      token,
      readLink,
      begin(priorMembership) {
        rows(/^BEGIN$/);
        readLink();
        rows(/^INSERT INTO onboarding_attempts/, () => [{ attempts: 1 }]);
        rows(/^WITH expired AS/);
        rows(/^COMMIT$/);
        rows(/^BEGIN$/);
        rows(/^SELECT pg_advisory_xact_lock/, args => { assert.deepEqual(args, [email]); });
        rows(/^SELECT w.id FROM workspaces[\s\S]+ORDER BY w.id$/, args => {
          assert.deepEqual(args, [workspace.id,email,'legacy:'+email]);
          return [{id:workspace.id}];
        });
        rows(/^SELECT pg_try_advisory_xact_lock\(hashtextextended\('feedback-delivery:/, args => {
          assert.deepEqual(args, [workspace.id]);
          return [{acquired: true}];
        });
        rows(/^SELECT id FROM workspaces WHERE id=ANY/, args => {
          assert.deepEqual(args, [[workspace.id]]);
        });
        readLink();
        if (kind === 'customer') rows(/^SELECT 1 FROM boards/, () => [{}]);
        rows(/^SELECT m.active,m.role,a.email=\$4 AS legacy FROM memberships[\s\S]+a.email='retired:' \|\| a.id::text \|\| ':' \|\| \$2/, args => {
          assert.deepEqual(args, [workspace.id,email,'demo:'+workspace.id+':'+email,'legacy:'+email]);
          return priorMembership ? [priorMembership] : [];
        });
      },
      finish(id) {
        rows(/^UPDATE onboarding_links SET used_at/, args => {
          assert.deepEqual(args, [link.id]);
          used = true;
        });
        rows(/^DELETE FROM sessions WHERE expires_at/);
        rows(/^INSERT INTO sessions/, ([, workspaceId, accountId]) => {
          assert.deepEqual([workspaceId, accountId], [workspace.id, id]);
          return [];
        });
        rows(/^COMMIT$/);
      },
    };
  }

  const blocked = customerLink(legacyEmail, suspended);
  async function assertSuspended() {
    blocked.begin({ active: false });
    rows(/^ROLLBACK$/);
    await assert.rejects(completeLink(request, { token: blocked.token, name, password }), { status: 410 });
    assert.equal(queries.length, 0);
  }
  await assertSuspended();
  assert.equal(accounts.get(legacyEmail), legacy);

  const demoSuspended = customerLink(demoEmail, source);
  demoSuspended.begin({ active: false, role: 'customer' });
  rows(/^ROLLBACK$/);
  await assert.rejects(completeLink(request, { token: demoSuspended.token, name, password }), { status: 410 });
  assert.equal(accounts.has(demoEmail), false);

  const oldInvitation = customerLink(legacyEmail, source, 'staff');
  oldInvitation.begin({ active: true, role: 'contributor' });
  rows(/^ROLLBACK$/);
  await assert.rejects(completeLink(request, { token: oldInvitation.token, name, password }), { status: 410 });
  assert.equal(accounts.get(legacyEmail), legacy);

  const soleAdminLink = customerLink(legacyEmail, target);
  soleAdminLink.begin();
  rows(/^SELECT id,name,password_hash/, () => [legacy]);
  rows(/^SELECT 1 FROM memberships m\s+WHERE m.account_id/);
  rows(/^SELECT 1 FROM memberships prior/, args => {
    assert.deepEqual(args, [legacy.id,null]);
    return [{}];
  });
  rows(/^ROLLBACK$/);
  await assert.rejects(completeLink(request, { token: soleAdminLink.token, name, password }), { status: 409 });
  assert.deepEqual((await readLegacySession()).viewer, legacyViewer);

  for (const email of [demoEmail, legacyEmail]) {
    const verifiedId = 'verified:' + email;
    const link = customerLink(email, target);
    if (email === legacyEmail) {
      rows(/^BEGIN ISOLATION LEVEL/);
      link.readLink();
      rows(/SELECT password_hash IS NOT NULL AND email_verified_at IS NOT NULL/, () => [{ has_password: false }]);
      rows(/^COMMIT$/);
      assert.equal((await inspectLink({ token: link.token })).hasPassword, false);
    }
    link.begin();
    rows(/^SELECT id,name,password_hash/, ([key]) => accounts.has(key) ? [accounts.get(key)] : []);
    if (email === legacyEmail) {
      rows(/^SELECT 1 FROM memberships m\s+WHERE m.account_id/, args => { assert.deepEqual(args,[legacy.id]); });
      rows(/^SELECT 1 FROM memberships prior/);
      rows(/^UPDATE onboarding_links link SET revoked_at/, args => { assert.deepEqual(args, [legacy.id, email, null]); });
      rows(/^UPDATE accounts SET email=\$1,password_hash=NULL/, ([key, id]) => {
        assert.equal(id, legacy.id);
        accounts.delete(legacyEmail);
        accounts.set(key, legacy);
        return [];
      });
      rows(/^DELETE FROM sessions WHERE account_id/, ([id]) => {
        assert.equal(id, legacy.id);
        sessions.delete(digest(legacyToken));
        return [];
      });
      rows(/^UPDATE memberships SET active=false/, ids => { assert.deepEqual(ids, [legacy.id]); });
    } else {
      rows(/^SELECT id,name,password_hash FROM accounts WHERE email/, args => {
        assert.deepEqual(args,['demo:'+target.id+':'+email]);
      });
    }
    rows(/^INSERT INTO accounts\(email,name,password_hash,email_verified_at\)/, ([key, label, passwordHash]) => {
      assert.equal(key, email);
      assert.ok(!accounts.has(key));
      const account = { id: verifiedId, name: label, password_hash: passwordHash, verified: true };
      accounts.set(key, account);
      return [account];
    });
    rows(/^SELECT role,active FROM memberships/, args => { assert.deepEqual(args, [target.id, verifiedId]); });
    rows(/^INSERT INTO memberships/, args => { assert.deepEqual(args, [target.id, verifiedId]); });
    rows(/^SELECT id FROM accounts WHERE email/, args => {
      assert.deepEqual(args, ['demo:' + target.id + ':' + email]);
    });
    link.finish(verifiedId);
    const result = await completeLink(request, { token: link.token, name, password });
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).viewer, { id: verifiedId, name, role: 'customer' });
  }
  assert.equal((await readLegacySession()).viewer, null);
  await assertSuspended();
  const rejoinFormerWorkspace=customerLink(legacyEmail,source);
  const verifiedLegacy=accounts.get(legacyEmail);
  rejoinFormerWorkspace.begin();
  rows(/^SELECT id,name,password_hash/,()=>[verifiedLegacy]);
  rows(/^SELECT role,active FROM memberships/);
  rows(/^INSERT INTO memberships/,args=>{assert.deepEqual(args,[source.id,verifiedLegacy.id]);});
  rows(/^SELECT id FROM accounts WHERE email/);
  rejoinFormerWorkspace.finish(verifiedLegacy.id);
  const rejoined=await completeLink(request,{token:rejoinFormerWorkspace.token,password});
  assert.equal((await rejoined.json()).viewer.role,'customer');

  assert.equal((await readDemoSession()).viewer.id, 'demo');
  const demoSignIn = await signIn(demoPassword, 'demo');
  assert.equal(demoSignIn.status, 200);
  assert.equal((await demoSignIn.json()).viewer.id, 'demo');

  const verified = accounts.get(demoEmail);
  const joinSource = customerLink(demoEmail, source);
  function readVerifiedAccount() {
    rows(/^SELECT id,name,password_hash/, args => {
      assert.deepEqual(args, [demoEmail]);
      return [verified];
    });
  }
  joinSource.begin();
  readVerifiedAccount();
  rows(/^ROLLBACK$/);
  await assert.rejects(completeLink(request, { token: joinSource.token, password: demoPassword }), { status: 401 });
  assert.equal(queries.length, 0);
  assert.equal(verifiedMember, undefined);
  assert.equal((await readDemoSession()).viewer.id, 'demo');

  joinSource.begin({active:true,role:'admin'});
  readVerifiedAccount();
  rows(/^SELECT role,active FROM memberships/);
  rows(/^INSERT INTO memberships/);
  rows(/^SELECT id FROM accounts WHERE email/,()=>[accounts.get(demoKey)]);
  rows(/^SELECT 1 FROM memberships m WHERE m.account_id/);
  rows(/^SELECT 1 FROM memberships prior/,args=>{
    assert.deepEqual(args,['demo',source.id]);
    return [{}];
  });
  rows(/^ROLLBACK$/);
  await assert.rejects(completeLink(request,{token:joinSource.token,password}),{status:409});
  assert.equal((await readDemoSession()).viewer.id,'demo');

  joinSource.begin();
  readVerifiedAccount();
  rows(/^SELECT role,active FROM memberships/, args => { assert.deepEqual(args, [source.id, verified.id]); });
  rows(/^INSERT INTO memberships/, args => {
    assert.deepEqual(args, [source.id, verified.id]);
    verifiedMember = { id: verified.id, name, role: 'customer' };
  });
  rows(/^SELECT id FROM accounts WHERE email/, ([key]) => {
    assert.equal(key, demoKey);
    return [accounts.get(key)];
  });
  rows(/^SELECT 1 FROM memberships m WHERE m.account_id/);
  rows(/^SELECT 1 FROM memberships prior/);
  rows(/^UPDATE onboarding_links link SET revoked_at/, args => { assert.deepEqual(args, ['demo', demoEmail, source.id]); });
  rows(/^UPDATE memberships SET active=false/, args => {
    assert.deepEqual(args, [source.id, 'demo']);
    demoActive = false;
  });
  rows(/^DELETE FROM sessions WHERE workspace_id/, args => {
    assert.deepEqual(args, [source.id, 'demo']);
    demoSessions.clear();
  });
  joinSource.finish(verified.id);
  const joined = await completeLink(request, { token: joinSource.token, password });
  assert.equal(joined.status, 200);
  assert.deepEqual((await joined.json()).viewer, verifiedMember);
  assert.equal(demoSessions.size, 0);
  assert.equal((await readDemoSession()).viewer, null);

  function signIn(candidate, expectedId) {
    rows(/^DELETE FROM login_attempts WHERE expires_at/);
    rows(/^INSERT INTO login_attempts/, () => [{ attempts: 1 }]);
    rows(/^SELECT a.id,a.name,a.password_hash,m.role/, args => {
      assert.deepEqual(args, [demoEmail,source.id,demoKey,'legacy:'+demoEmail,true]);
      if (verifiedMember) return [{ ...verifiedMember, email: demoEmail, password_hash: accounts.get(demoEmail).password_hash, active: true }];
      return demoActive ? [{ ...accounts.get(demoKey), email: demoKey, role: 'customer', active: true }] : [];
    });
    if (expectedId) {
      rows(/^DELETE FROM login_attempts WHERE workspace_id/);
      rows(/^DELETE FROM sessions WHERE expires_at/);
      rows(/^INSERT INTO sessions/, ([token, workspaceId, id]) => {
        assert.deepEqual([workspaceId, id], [source.id, expectedId]);
        if (id === 'demo') demoSessions.set(token, { id, name, role: 'customer' });
      });
    }
    return authenticate({ db, workspace: source, viewer: null }, request, 'login', { email: demoEmail, password: candidate });
  }
  assert.equal((await signIn(demoPassword)).status, 401);
  const signedIn = await signIn(password, verified.id);
  assert.equal(signedIn.status, 200);
  assert.deepEqual((await signedIn.json()).viewer, verifiedMember);
  assert.equal(queries.length, 0);
});
