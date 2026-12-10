import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

test('signup and reset admission leave recovery and staff invitation delivery available', async t => {
  const echo = new URL('../lib/echo/', import.meta.url);
  const mail = new URL('mail.ts', echo).href;
  const db = new URL('db.ts', echo).href;
  const deliveries = [];
  const mailbox = 'member@example.test';
  const otherMailbox = 'other-member@example.test';
  const workspace = {id: 'workspace', slug: 'test-workspace', name: 'Test Workspace'};
  const board = 'public-feedback';
  const key = value => createHash('sha256').update(value).digest('hex');
  let attempts = new Map([[key('public-mail'), 279], [key('reset:delivery'), 294]]);
  let eligibilityChecks = 0;

  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('.') && /\/(?:auth|db|mail|onboarding)$/.test(specifier)) {
        const url = new URL(specifier + '.ts', context.parentURL).href;
        if (url.startsWith(echo.href)) return {url, shortCircuit: true};
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === mail) return {format: 'module', shortCircuit: true, source: `
        export const mailEnabled = () => true;
        export const mailConfig = () => {};
        export const deliverLink = (...args) => globalThis.echoTestDeliveries.push(args);
      `};
      if (url === db) return {format: 'module', shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), {mode: 'transform'})};
      return nextLoad(url, context);
    },
  });
  t.after(() => hooks.deregister());

  globalThis.echoTestDeliveries = deliveries;
  process.env.DATABASE_URL = 'test';
  delete process.env.ECHO_APP_ORIGIN;
  globalThis.echoDatabase = {
    async connect() {
      let pending;
      return {
        release() {},
        async query(sql, params = []) {
          let rows = [];
          if (sql === 'BEGIN') pending = new Map(attempts);
          else if (sql === 'COMMIT') attempts = pending;
          else if (/INSERT INTO onboarding_attempts/.test(sql)) {
            const [id, max] = params;
            const count = pending.get(id) ?? 0;
            if (count < max) {
              pending.set(id, count + 1);
              rows = [{attempts: count + 1}];
            }
          } else if (/INSERT INTO onboarding_links/.test(sql)) rows = [{id: 'link'}];
          else if (/FROM workspaces WHERE slug/.test(sql)) rows = [workspace];
          else if (/FROM boards WHERE workspace_id/.test(sql)) {
            assert.deepEqual(params, [workspace.id, board]);
            rows = [{}];
          } else if (/a\.email_verified_at IS NOT NULL/.test(sql)) {
            eligibilityChecks++;
            if (params[1] === mailbox || params[1] === otherMailbox) rows = [{}];
          } else if (/FROM sessions s/.test(sql)) rows = [{id: 'admin', role: 'admin'}];
          else if (/SELECT 1 FROM memberships m JOIN accounts a/.test(sql)) rows = [];
          else if (/SELECT m\.role,m\.active/.test(sql)) rows = [{role: 'customer', active: true}];
          else assert.match(sql, /ROLLBACK|DELETE FROM onboarding_|SELECT 1 FROM onboarding_links|INSERT INTO activity/);
          return {rows};
        },
      };
    },
  };

  const { POST } = await import('../app/api/onboarding/[operation]/route.ts');
  const { invite } = await import('../lib/echo/onboarding.ts');
  const origin = 'https://echo.example.test';
  const post = (operation, body, source = '192.0.2.1') => POST(new Request(`${origin}/api/onboarding/${operation}`, {
    method: 'POST', headers: {origin, 'content-type': 'application/json', 'x-forwarded-for': source},
    body: JSON.stringify(body),
  }), {params: Promise.resolve({operation})});
  const signup = (email, source) => post('company', {email}, source);
  const customerSignup = (email, source) => post('customer', {workspace: workspace.slug, board, email}, source);
  const reset = (email, source) => post('reset', {workspace: workspace.slug, email}, source);
  const accepted = async response => {
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), {accepted: true});
  };

  assert.equal((await customerSignup(mailbox)).status, 202);
  assert.equal(deliveries[0]?.[0], mailbox);
  for (let i = 1; i < 20; i++) {
    assert.equal((await signup(i < 5 ? mailbox : `signup-${i}@example.test`)).status, 202);
  }
  assert.equal((await signup('another@example.test', '192.0.2.8, 192.0.2.1')).status, 429);
  assert.equal((await customerSignup('another@example.test')).status, 429);
  assert.equal((await signup(mailbox, '192.0.2.2')).status, 429);
  assert.equal((await customerSignup(mailbox, '192.0.2.2')).status, 429);
  assert.equal((await signup('last@example.test', '192.0.2.2')).status, 202);
  assert.equal((await signup('another@example.test', '192.0.2.3')).status, 429);
  assert.equal((await customerSignup('another@example.test', '192.0.2.3')).status, 429);
  assert.equal(deliveries.length, 21);

  deliveries.length = 0;
  for (let i = 0; i < 21; i++) await accepted(await reset(`unknown-${i}@example.test`));
  assert.equal(eligibilityChecks, 20);
  assert.equal(deliveries.length, 0);
  for (let i = 1; i <= 5; i++) {
    await accepted(await reset(mailbox, '192.0.2.2'));
    assert.equal(deliveries.length, i);
  }
  await accepted(await reset(mailbox, '192.0.2.2'));
  assert.equal(deliveries.length, 5);
  await accepted(await reset(otherMailbox, '192.0.2.2'));
  assert.equal(deliveries.length, 6);
  await accepted(await reset(otherMailbox, '192.0.2.2'));
  assert.equal(deliveries.length, 6);
  const admin = new Request(origin, {headers: {cookie: 'echo_session=' + 'x'.repeat(43)}});
  assert.deepEqual(await invite(workspace.slug, admin, {email: mailbox, role: 'contributor'}), {sent: true});
  assert.deepEqual(deliveries.map(([to, , , label]) => [to, label]), [
    ...Array.from({length: 5}, () => [mailbox, 'Reset password']),
    [otherMailbox, 'Reset password'], [mailbox, 'Accept invitation'],
  ]);
  for (const delivery of deliveries) assert.match(delivery[4], /^[\w-]{43}$/);
});
