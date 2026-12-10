import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { extname } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const echo = new URL('../lib/echo/', import.meta.url).href;
const route = new URL('../app/api/echo/[workspace]/[[...resource]]/route.ts', import.meta.url);
const routePath = fileURLToPath(route);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromRoute = context.parentURL?.startsWith('file:') && fileURLToPath(context.parentURL) === routePath;
    if (fromRoute && specifier === 'next/server') {
      return nextResolve('data:text/javascript,export function after() {}', context);
    }
    if ((fromRoute || context.parentURL?.startsWith(echo)) &&
        specifier.startsWith('.') && !extname(specifier)) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === echo + 'db.ts') {
      return { format: 'module', shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }) };
    }
    if (url === echo + 'password.mjs') {
      return { format: 'module', shortCircuit: true, source: `
        import { mock } from 'node:test';
        export const verifyPassword = mock.fn(async () => false);
        export const hashPassword = mock.fn();
      ` };
    }
    return nextLoad(url, context);
  },
});
const { POST } = await import(route.href);
const { verifyPassword } = await import('../lib/echo/password.mjs');
hooks.deregister();

const workspace = { id: 'workspace', slug: 'example', name: 'Example' };
const otherWorkspace = { id: 'other-workspace', slug: 'other', name: 'Other' };
const viewer = { id: 'member', name: 'Member', role: 'customer' };
const testSource = '192.0.2.10';
const budgetKey = workspace => createHash('sha256').update('password-login:' + workspace.id + ':' + testSource).digest('hex');
const rows = (...rows) => ({ rows });

function installDatabase(t, query, onConnectQueued = () => {}) {
  const queue = [];
  let connections = 0;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousDatabase = globalThis.echoDatabase;
  process.env.DATABASE_URL = 'unused';
  const database = globalThis.echoDatabase = {
    async connect() {
      if (connections === 2) {
        const slot = Promise.withResolvers();
        queue.push(slot);
        onConnectQueued(queue.length);
        await slot.promise;
      } else {
        connections++;
      }
      const state = {};
      return {
        release() {
          if (queue.length) queue.shift().resolve();
          else connections--;
        },
        query: (sql, values) => query(state, sql, values),
      };
    },
  };
  verifyPassword.mock.resetCalls();
  t.after(() => {
    verifyPassword.mock.mockImplementation(async () => false);
    if (previousDatabase === undefined) delete globalThis.echoDatabase;
    else globalThis.echoDatabase = previousDatabase;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  });
  return database;
}

function post(workspace, resource, body, cookie = '', source = testSource) {
  const origin = process.env.ECHO_APP_ORIGIN || 'https://example.test';
  return POST(new Request(origin, { method: 'POST',
    headers: { origin: new URL(origin).origin, 'Content-Type': 'application/json', 'X-Fixture-Client-IP': source, cookie },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ workspace: workspace.slug, resource }) });
}

const attempt = (index, target = workspace) =>
  post(target, ['auth', 'login'], { email: `member-${index}@example.test`, password: 'placeholder' });

test('exhausted source budget leaves other sources, workspaces and authorized writes available', { timeout: 10000 }, async t => {
  const key = 'ECHO_TRUSTED_CLIENT_IP_HEADER';
  const prior = process.env[key];
  process.env[key] = 'X-Fixture-Client-IP';
  t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  const budgets = new Map();
  const accounts = new Set();
  const admissionStarted = Promise.withResolvers();
  const proceedWithAdmission = Promise.withResolvers();
  const rowUnlocked = Promise.withResolvers();
  const mutationQueued = Promise.withResolvers();
  const secondLoginQueued = Promise.withResolvers();
  let lockedKey;
  let secondLoginFinished = false;
  let mutationCommitted = false;
  const database = installDatabase(t, async (state, sql, values) => {
    if (sql === 'BEGIN' || sql === 'ROLLBACK') return rows();
    if (sql === 'COMMIT') {
      if (state.preferenceUpdated) mutationCommitted = !secondLoginFinished && lockedKey === budgetKey(workspace);
      return rows();
    }
    if (sql === 'SELECT id FROM workspaces WHERE slug=$1') {
      state.workspace = [workspace, otherWorkspace].find(workspace => workspace.slug === values[0]);
      return rows(state.workspace);
    }
    if (sql.includes('INSERT INTO onboarding_attempts')) {
      assert.equal(state.workspaceLocked, undefined);
      const [key, budget] = values;
      const used = budgets.get(key) ?? 0;
      if (key === lockedKey) {
        admissionStarted.resolve();
        await proceedWithAdmission.promise;
        // PostgreSQL's conflict update waits for the row even if its WHERE clause will reject it.
        if (used >= budget && sql.includes('WHERE NOT EXISTS')) return rows();
        if (sql.includes('pg_try_advisory_xact_lock')) return rows();
        await rowUnlocked.promise;
      }
      if (used >= budget) return rows();
      budgets.set(key, used + 1);
      return rows({ attempts: used + 1 });
    }
    if (sql.includes('INSERT INTO login_attempts')) {
      accounts.add(values[1]);
      return rows({ attempts: 1 });
    }
    if (sql.startsWith('DELETE FROM login_attempts') || sql.includes('FROM accounts a JOIN memberships')) return rows();
    if (sql === 'SELECT id,slug,name FROM workspaces WHERE slug=$1 FOR NO KEY UPDATE') {
      state.workspaceLocked = true;
      return rows(workspace);
    }
    if (sql.includes('FROM sessions s JOIN memberships')) return rows(viewer);
    if (sql.includes('UPDATE memberships m SET feedback_email_enabled')) {
      assert.equal(state.workspaceLocked, true);
      assert.deepEqual(values, [workspace.id, viewer.id, true]);
      state.preferenceUpdated = true;
      return rows({ enabled: true, verified: true });
    }
    assert.fail('Unexpected database query: ' + sql);
  }, count => {
    if (count === 1) mutationQueued.resolve();
    if (count === 2) secondLoginQueued.resolve();
  });

  for (let index = 0; index < 120; index++) assert.equal((await attempt(index)).status, 401);
  assert.equal(accounts.size, 120);
  assert.equal(verifyPassword.mock.callCount(), 120);

  const counterWriter = await database.connect();
  lockedKey = budgetKey(workspace);
  const unlockCounter = () => {
    if (!lockedKey) return;
    lockedKey = undefined;
    rowUnlocked.resolve();
    proceedWithAdmission.resolve();
    counterWriter.release();
  };
  t.after(unlockCounter);
  const first = attempt(120);
  const requests = [first];
  try {
    await Promise.race([admissionStarted.promise, first.then(() => assert.fail('Expected a pending admission check'))]);
    assert.equal(verifyPassword.mock.callCount(), 120);
    const mutation = post(workspace, ['email-preference'], { enabled: true }, 'echo_session=' + 'x'.repeat(43));
    requests.push(mutation);
    await mutationQueued.promise;
    const second = attempt(121).finally(() => { secondLoginFinished = true; });
    requests.push(second);
    await secondLoginQueued.promise;
    proceedWithAdmission.resolve();

    assert.equal((await mutation).status, 200);
    assert.equal(mutationCommitted, true);
    assert.deepEqual((await Promise.all([first, second])).map(response => response.status), [429, 429]);
    assert.equal(verifyPassword.mock.callCount(), 120);
    assert.equal(accounts.size, 120);
    assert.equal((await attempt(122, otherWorkspace)).status, 401);
    assert.equal(verifyPassword.mock.callCount(), 121);

    // An in-progress admission can also hold the row before the committed count reaches the limit.
    lockedKey = budgetKey(otherWorkspace);
    assert.equal((await attempt(123, otherWorkspace)).status, 429);
    assert.equal(verifyPassword.mock.callCount(), 121);
    const independent = post(workspace, ['auth', 'login'],
      { email: 'other-source@example.test', password: 'placeholder' }, '', '192.0.2.11');
    assert.equal((await independent).status, 401);
    assert.equal(verifyPassword.mock.callCount(), 122);
  } finally {
    unlockCounter();
    await Promise.allSettled(requests);
  }
});

test('password login checks the current credential and membership before starting a session', { timeout: 10000 }, async t => {
  for (const change of ['none', 'password', 'membership']) {
    await t.test(change, async t => {
      const originalHash = 'original-test-hash';
      let passwordHash = originalHash;
      let active = true;
      let workspaceLocked = false;
      let sessionChecks = 0;
      let sessionsInserted = 0;
      let sessionsCommitted = 0;
      installDatabase(t, (state, sql, values) => {
        if (sql === 'BEGIN') return rows();
        if (sql === 'COMMIT' || sql === 'ROLLBACK') {
          if (state.workspaceLocked) workspaceLocked = false;
          if (sql === 'COMMIT' && state.sessionInserted) sessionsCommitted++;
          return rows();
        }
        if (sql === 'SELECT id FROM workspaces WHERE slug=$1') return rows(workspace);
        if (sql.includes('INSERT INTO onboarding_attempts') || sql.includes('INSERT INTO login_attempts')) {
          return rows({ attempts: 1 });
        }
        if (sql.startsWith('DELETE FROM login_attempts')) return rows();
        if (sql.includes('SELECT a.id,a.password_hash FROM accounts')) {
          return rows({ id: viewer.id, password_hash: passwordHash });
        }
        if (sql === 'SELECT id FROM workspaces WHERE id=$1 FOR NO KEY UPDATE') {
          assert.deepEqual(values, [workspace.id]);
          state.workspaceLocked = workspaceLocked = true;
          return rows(workspace);
        }
        if (sql.includes('SELECT a.id,a.name,m.role FROM accounts')) {
          sessionChecks++;
          assert.equal(workspaceLocked, true);
          assert.deepEqual(values, [viewer.id, workspace.id, originalHash]);
          assert.match(sql, /\bAND m\.active\b/);
          assert.match(sql, /\bAND a\.password_hash=\$3\b/);
          return active && passwordHash === values[2] ? rows(viewer) : rows();
        }
        if (sql.startsWith('DELETE FROM sessions')) return rows();
        if (sql.startsWith('INSERT INTO sessions')) {
          assert.equal(workspaceLocked, true);
          assert.deepEqual(values.slice(1), [workspace.id, viewer.id]);
          sessionsInserted++;
          state.sessionInserted = true;
          return rows();
        }
        assert.fail('Unexpected database query: ' + sql);
      });

      verifyPassword.mock.mockImplementation(async (password, hash) => {
        assert.equal(password, 'placeholder');
        assert.equal(hash, originalHash);
        assert.equal(workspaceLocked, false);
        if (change === 'password') passwordHash = 'replacement-test-hash';
        if (change === 'membership') active = false;
        return true;
      });

      const response = await attempt(0);
      assert.equal(verifyPassword.mock.callCount(), 1);
      assert.equal(sessionChecks, 1);
      if (change === 'none') {
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { viewer });
        assert.match(response.headers.get('Set-Cookie'), /^echo_session=[\w-]{43};/);
        assert.equal(sessionsInserted, 1);
        assert.equal(sessionsCommitted, 1);
      } else {
        assert.equal(response.status, 401);
        assert.deepEqual(await response.json(), { error: 'The email or password did not match an active account.' });
        assert.equal(response.headers.get('Set-Cookie'), null);
        assert.equal(sessionsInserted, 0);
        assert.equal(sessionsCommitted, 0);
      }
    });
  }
});

test('busy password checks do not consume an account login budget', { timeout: 10000 }, async t => {
  const header = 'ECHO_TRUSTED_CLIENT_IP_HEADER';
  const prior = process.env[header];
  process.env[header] = 'X-Fixture-Client-IP';
  t.after(() => { if (prior === undefined) delete process.env[header]; else process.env[header] = prior; });
  const accountAttempts = new Map();
  installDatabase(t, (_state, sql, values) => {
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return rows();
    if (sql === 'SELECT id FROM workspaces WHERE slug=$1') return rows(values[0]===workspace.slug?workspace:otherWorkspace);
    if (sql.includes('INSERT INTO onboarding_attempts')) return rows({ attempts: 1 });
    if (sql.includes('INSERT INTO login_attempts')) {
      const attempt = (accountAttempts.get(values[1]) ?? 0) + 1;
      accountAttempts.set(values[1],attempt);
      return rows({ attempts: attempt });
    }
    if (sql.includes('SELECT a.id,a.password_hash FROM accounts')) return rows({ id: viewer.id, password_hash: 'fixture' });
    if (sql === 'SELECT id FROM workspaces WHERE id=$1 FOR NO KEY UPDATE') return rows(workspace);
    if (sql.includes('SELECT a.id,a.name,m.role FROM accounts')) return rows(viewer);
    if (sql.startsWith('DELETE FROM login_attempts') || sql.startsWith('DELETE FROM sessions') || sql.startsWith('INSERT INTO sessions')) return rows();
    assert.fail('Unexpected database query: ' + sql);
  });
  const firstStarted = Promise.withResolvers();
  const secondStarted = Promise.withResolvers();
  const release = Promise.withResolvers();
  let started = 0;
  verifyPassword.mock.mockImplementation(async password => {
    if (password !== 'held-fixture') return true;
    (++started === 1 ? firstStarted : secondStarted).resolve();
    await release.promise;
    return false;
  });
  const runHeld = (target, index, source) => post(target,['auth','login'],{email:`held-${index}@example.test`,password:'held-fixture'},'',source);
  const first = [runHeld(workspace,0,testSource)];
  const retry = () => post(workspace,['auth','login'],{email:'returning@example.test',password:'fixture'});
  const retryKey = createHash('sha256').update('login:returning@example.test').digest('hex');
  try {
    await Promise.race([firstStarted.promise,first[0].then(() => assert.fail('Expected an occupied password check'))]);
    assert.equal((await retry()).status,429);
    const otherSource='192.0.2.11';
    const independent=await post(otherWorkspace,['auth','login'],{email:'independent@example.test',password:'fixture'},'',otherSource);
    assert.equal(independent.status,200);
    first.push(runHeld(otherWorkspace,1,otherSource));
    await Promise.race([secondStarted.promise,first[1].then(() => assert.fail('Expected a second occupied password check'))]);
    const allBusy=await post(otherWorkspace,['auth','login'],{email:'third@example.test',password:'fixture'},'','192.0.2.12');
    assert.equal(allBusy.status,429);
    for (let index=0;index<9;index++) {
      const response = await retry();
      assert.equal(response.status,429);
      assert.equal(response.headers.get('Retry-After'),'1');
    }
    assert.equal(accountAttempts.has(retryKey),false);
  } finally {
    release.resolve();
    await Promise.allSettled(first);
  }
  assert.equal((await retry()).status,200);
  assert.equal(accountAttempts.get(retryKey),1);
});
