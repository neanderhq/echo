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
  const demoEmail = 'demo@example.test';
  const legacyEmail = 'legacy@example.test';
  const name = 'New member';
  const password = randomBytes(24).toString('base64url');
  const legacy = { id: 'legacy', name: 'Prior member', password_hash: 'legacy-hash', verified: false };
  const legacyToken = randomBytes(32).toString('base64url');
  const legacyViewer = { id: legacy.id, name: legacy.name, role: 'manager' };
  const sessions = new Map([[digest(legacyToken), legacyViewer]]);
  const accounts = new Map([[legacyEmail, legacy]]);
  const request = new Request('https://echo.example.test');
  const priorRequest = new Request(request, { headers: { cookie: cookieName + '=' + legacyToken } });
  const queries = [];
  const rows = (pattern, result = () => []) => queries.push([pattern, result]);
  const db = {
    query(sql, args = []) {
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
  rows(/^INSERT INTO accounts/, ([key, label]) => {
    assert.equal(key, 'demo:' + source.id + ':' + demoEmail);
    const account = { id: 'demo', name: label };
    accounts.set(key, account);
    return [account];
  });
  rows(/^INSERT INTO memberships/);
  rows(/^DELETE FROM sessions WHERE expires_at/);
  rows(/^INSERT INTO sessions/);
  assert.equal((await authenticate({ db, workspace: source, viewer: null }, request, 'signup',
    { email: demoEmail, name, password })).status, 200);

  function readLegacySession() {
    rows(/^SELECT id,slug,name FROM workspaces/, () => [source]);
    rows(/^SELECT a.id,a.name,m.role FROM sessions/, ([workspaceId, token]) => {
      assert.equal(workspaceId, source.id);
      return sessions.has(token) ? [sessions.get(token)] : [];
    });
    return context(db, source.slug, priorRequest, false);
  }
  assert.deepEqual((await readLegacySession()).viewer, legacyViewer);

  for (const email of [demoEmail, legacyEmail]) {
    const verifiedId = 'verified:' + email;
    const token = randomBytes(32).toString('base64url');
    const link = { id: 'link', kind: 'customer', email, workspace_id: target.id, workspace_slug: target.slug };
    const readLink = () => rows(/^SELECT l.id,l.kind/, ([tokenHash]) => {
      assert.equal(tokenHash, digest(token));
      return [link];
    });
    if (email === legacyEmail) {
      rows(/^BEGIN ISOLATION LEVEL/);
      readLink();
      rows(/SELECT password_hash IS NOT NULL AND email_verified_at IS NOT NULL/, () => [{ has_password: false }]);
      rows(/^COMMIT$/);
      assert.equal((await inspectLink({ token })).hasPassword, false);
    }
    rows(/^BEGIN$/);
    readLink();
    rows(/^DELETE FROM onboarding_attempts/);
    rows(/^INSERT INTO onboarding_attempts/, () => [{ attempts: 1 }]);
    rows(/^COMMIT$/);
    rows(/^BEGIN$/);
    rows(/^SELECT id FROM workspaces/);
    rows(/^SELECT pg_advisory_xact_lock/);
    readLink();
    rows(/^SELECT 1 FROM boards/, () => [{}]);
    rows(/^SELECT id,name,password_hash/, ([key]) => accounts.has(key) ? [accounts.get(key)] : []);
    if (email === legacyEmail) {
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
    }
    rows(/^INSERT INTO accounts\(email,name,password_hash,email_verified_at\)/, ([key, label]) => {
      assert.equal(key, email);
      assert.ok(!accounts.has(key));
      const account = { id: verifiedId, name: label, verified: true };
      accounts.set(key, account);
      return [account];
    });
    rows(/^SELECT role,active FROM memberships/, args => { assert.deepEqual(args, [target.id, verifiedId]); });
    rows(/^INSERT INTO memberships/, args => { assert.deepEqual(args, [target.id, verifiedId]); });
    rows(/^UPDATE onboarding_links SET used_at/);
    rows(/^DELETE FROM sessions WHERE expires_at/);
    rows(/^INSERT INTO sessions/, ([, workspaceId, id]) => {
      assert.deepEqual([workspaceId, id], [target.id, verifiedId]);
      return [];
    });
    rows(/^COMMIT$/);
    const result = await completeLink(request, { token, name, password });
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).viewer, { id: verifiedId, name, role: 'customer' });
  }
  assert.equal((await readLegacySession()).viewer, null);
  assert.equal(queries.length, 0);
});
