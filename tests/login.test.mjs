import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { extname } from 'node:path';
import { test } from 'node:test';

const echo = new URL('../lib/echo/', import.meta.url).href;
const route = new URL('../app/api/echo/[workspace]/[[...resource]]/route.ts', import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === route.href && specifier === 'next/server') {
      return nextResolve('data:text/javascript,export function after() {}', context);
    }
    if ((context.parentURL === route.href || context.parentURL?.startsWith(echo)) &&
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

test('exhausted login budget leaves workspace writes available', { timeout: 10000 }, async t => {
  const workspace = { id: 'workspace', slug: 'example', name: 'Example' };
  const viewer = { id: 'member', name: 'Member', role: 'customer' };
  const budgets = new Map();
  const accounts = new Set();
  const release = Promise.withResolvers();
  const waiting = Promise.withResolvers();
  let pending = 0;
  let mutationCommitted = false;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'unused';
  globalThis.echoDatabase = {
    async connect() {
      let locked = false;
      let preferenceUpdated = false;
      return {
        release() {},
        async query(sql, values) {
          if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] };
          if (sql === 'COMMIT') {
            mutationCommitted ||= preferenceUpdated;
            return { rows: [] };
          }
          if (sql === 'SELECT id FROM workspaces WHERE slug=$1') return { rows: [workspace] };
          if (sql.includes('INSERT INTO onboarding_attempts')) {
            assert.equal(locked, false);
            const [key, budget] = values;
            const used = budgets.get(key) ?? 0;
            if (used < budget) {
              budgets.set(key, used + 1);
              return { rows: [{ attempts: used + 1 }] };
            }
            if (++pending === 2) waiting.resolve();
            await release.promise;
            return { rows: [] };
          }
          if (sql.includes('INSERT INTO login_attempts')) {
            accounts.add(values[1]);
            return { rows: [{ attempts: 1 }] };
          }
          if (sql.startsWith('DELETE FROM login_attempts') || sql.includes('FROM accounts a JOIN memberships')) {
            return { rows: [] };
          }
          if (sql === 'SELECT id,slug,name FROM workspaces WHERE slug=$1 FOR UPDATE') {
            locked = true;
            return { rows: [workspace] };
          }
          if (sql.includes('FROM sessions s JOIN memberships')) return { rows: [viewer] };
          if (sql.includes('UPDATE memberships m SET feedback_email_enabled')) {
            assert.equal(locked, true);
            assert.deepEqual(values, [workspace.id, viewer.id, true]);
            preferenceUpdated = true;
            return { rows: [{ enabled: true, verified: true }] };
          }
          assert.fail('Unexpected database query: ' + sql);
        },
      };
    },
  };
  t.after(() => {
    release.resolve();
    delete globalThis.echoDatabase;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  });

  const post = (resource, body, cookie = '') => {
    const origin = process.env.ECHO_APP_ORIGIN || 'https://example.test';
    return POST(new Request(origin, { method: 'POST',
      headers: { origin: new URL(origin).origin, 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(body),
    }), { params: Promise.resolve({ workspace: workspace.slug, resource }) });
  };
  const attempt = index => post(['auth', 'login'], { email: `member-${index}@example.test`, password: 'placeholder' });
  for (let index = 0; index < 120; index++) assert.equal((await attempt(index)).status, 401);
  assert.equal(accounts.size, 120);
  assert.equal(verifyPassword.mock.callCount(), 120);

  const rejected = Promise.all([attempt(120), attempt(121)]);
  try {
    await Promise.race([waiting.promise, rejected.then(() => assert.fail('Expected pending admission checks'))]);
    assert.equal(verifyPassword.mock.callCount(), 120);
    const result = await post(['email-preference'], { enabled: true }, 'echo_session=' + 'x'.repeat(43));
    assert.equal(result.status, 200);
    assert.equal(mutationCommitted, true);
  } finally {
    release.resolve();
    const responses = await rejected;
    assert.deepEqual(responses.map(response => response.status), [429, 429]);
  }
  assert.equal(verifyPassword.mock.callCount(), 120);
  assert.equal(accounts.size, 120);
});
