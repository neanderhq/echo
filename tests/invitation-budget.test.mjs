import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { SESv2Client } from '@aws-sdk/client-sesv2';

const echo = new URL('../lib/echo/', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    // Echo's relative TypeScript imports are resolved by Next.js in production.
    if (context.parentURL?.startsWith(echo) && /^\.\/[\w-]+$/.test(specifier)) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === echo + 'db.ts') {
      const source = readFileSync(new URL(url), 'utf8');
      return { format: 'module', source: stripTypeScriptTypes(source, { mode: 'transform' }), shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const { invite, requestLink } = await import('../lib/echo/onboarding.ts');
const { digest } = await import('../lib/echo/auth.ts');
hooks.deregister();

function setup(t) {
  const sessions = new Map();
  const env = {
    DATABASE_URL: 'postgresql://fixture.invalid/echo',
    ECHO_APP_ORIGIN: 'https://echo.example',
    NEANDER_EMAIL_FROM: 'echo@example.com',
    AWS_SES_CONFIGURATION_SET: 'fixture',
    AWS_REGION: 'us-east-1',
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const windowMs = 15 * 60 * 1000;
  const counters = new Map();
  const locks = new Map();
  let clock = 0;
  let beforeGlobalQuota;
  let captureRolloverCommit;
  let linkInsertAttempts = 0;
  const tokens = [];
  const sent = [];
  t.mock.method(SESv2Client.prototype, 'send', async command => {
    sent.push(...command.input.Destination.ToAddresses);
    return { MessageId: 'fixture' };
  });
  globalThis.echoDatabase = {
    async connect() {
      const now = clock;
      const attempts = new Map();
      const held = new Map();
      const links = [];
      let cleaned = false;

      function lock(key) {
        let unlock;
        locks.set(key, new Promise(resolve => { unlock = resolve; }));
        held.set(key, unlock);
      }

      return {
        async query(sql, args) {
          const statement = sql.trim();
          if (cleaned) assert.match(statement, /^(?:COMMIT|ROLLBACK)$/);
          if (statement === 'COMMIT') {
            for (const [key, counter] of attempts) {
              if (counter) counters.set(key, counter);
              else counters.delete(key);
            }
            tokens.push(...links);
            if (captureRolloverCommit) {
              captureRolloverCommit();
              captureRolloverCommit = undefined;
            }
          } else if (statement.startsWith('SELECT id,slug,name FROM workspaces')) {
            return { rows: [{ id: args[0], slug: args[0], name: 'Fixture workspace' }] };
          } else if (statement.startsWith('SELECT a.id,a.name,m.role FROM sessions')) {
            const account = sessions.get(args.find(arg => sessions.has(arg)));
            assert.ok(account, 'Expected a fixture admin session');
            return { rows: [{ id: account, role: 'admin' }] };
          } else if (statement.startsWith('INSERT INTO onboarding_attempts')) {
            const [key, max] = args;
            assert.match(statement, /ON CONFLICT\(key\) DO UPDATE SET/);
            assert.match(statement, /attempts=CASE WHEN onboarding_attempts\.expires_at <= now\(\)\s+THEN 1/);
            assert.match(statement, /expires_at=CASE WHEN onboarding_attempts\.expires_at <= now\(\)\s+THEN EXCLUDED\.expires_at/);
            assert.match(statement, /WHERE onboarding_attempts\.expires_at <= now\(\) OR onboarding_attempts\.attempts < \$2/);
            if (key === digest('invite-mail')) await beforeGlobalQuota?.();
            while (locks.has(key) && !held.has(key)) await locks.get(key);
            if (!held.has(key)) lock(key);
            const current = attempts.get(key) ?? counters.get(key);
            const active = current && current.expiresAt > now;
            const count = active ? current.count + 1 : 1;
            if (count > max) return { rows: [] };
            attempts.set(key, { count, expiresAt: active ? current.expiresAt : now + windowMs });
            return { rows: [{ attempts: count }] };
          } else if (statement.startsWith('WITH expired AS (')) {
            assert.match(statement, /WHERE expires_at <= now\(\)\s+LIMIT 100 FOR UPDATE SKIP LOCKED/);
            assert.match(statement, /DELETE FROM onboarding_attempts WHERE key IN \(SELECT key FROM expired\)/);
            let removed = 0;
            for (const [key, counter] of counters) {
              if (counter.expiresAt > now || locks.has(key)) continue;
              lock(key);
              attempts.set(key, null);
              if (++removed === 100) break;
            }
            cleaned = true;
          } else if (statement.startsWith('INSERT INTO onboarding_links')) {
            linkInsertAttempts++;
            links.push(args[2]);
            return { rows: [{ id: 'fixture-link' }] };
          } else {
            assert.match(statement, /^(?:BEGIN$|ROLLBACK$|DELETE FROM onboarding_links |SELECT 1 FROM memberships m JOIN accounts |SELECT 1 FROM onboarding_links |INSERT INTO activity\()/);
          }
          return { rows: [] };
        },
        release() {
          for (const [key, unlock] of held) {
            locks.delete(key);
            unlock();
          }
        },
      };
    },
  };
  t.after(() => { delete globalThis.echoDatabase; });

  const expected = [];

  async function submit(workspace, email, account = 'fixture-admin') {
    const token = account.padEnd(43, 'a');
    sessions.set(digest(token), account);
    const request = new Request(env.ECHO_APP_ORIGIN, { headers: { Cookie: 'echo_session=' + token } });
    await invite(workspace, request, { email, role: 'contributor' });
    expected.push(email);
  }

  async function verify(email, source = '192.0.2.1') {
    const request = new Request(env.ECHO_APP_ORIGIN, { headers: { 'x-forwarded-for': source } });
    await requestLink('company', { email }, request);
    expected.push(email);
  }

  async function fill(workspace, account) {
    for (let i = 0; i < 20; i++) {
      await submit(workspace, `${workspace}-${i}@example.com`, account);
    }
  }

  function assertIssued() {
    assert.deepEqual(tokens, expected);
    assert.deepEqual(sent, expected);
  }

  async function assertBlocked(issue) {
    const attemptsBefore = linkInsertAttempts;
    await assert.rejects(issue, { status: 429 });
    assert.equal(linkInsertAttempts, attemptsBefore, 'A blocked request must not attempt a link insert');
    assertIssued();
  }

  function overlapAtRollover() {
    clock += windowMs;
    let arrivals = 0;
    let resume;
    const bothAtGlobalQuota = new Promise(resolve => { resume = resolve; });
    beforeGlobalQuota = async () => {
      if (++arrivals === 2) {
        beforeGlobalQuota = undefined;
        resume();
      }
      await bothAtGlobalQuota;
    };
    let firstCommitCounters;
    captureRolloverCommit = () => {
      firstCommitCounters = new Map(counters);
    };
    return key => firstCommitCounters?.get(digest(key))?.count;
  }

  function count(key) {
    return counters.get(digest(key))?.count;
  }

  return { submit, verify, fill, assertBlocked, assertIssued, overlapAtRollover, count };
}

test('concurrent invitations roll over exhausted budgets and each issue once', { timeout: 5000 }, async t => {
  const { submit, fill, assertIssued, overlapAtRollover, count } = setup(t);

  await fill('harbor', 'fixture-admin');
  await fill('juniper', 'fixture-admin');
  for (const workspace of ['spruce', 'cedar', 'willow']) {
    await fill(workspace, `admin-${workspace}`);
  }
  assert.equal(count('invite-mail'), 100);
  assert.equal(count('invite-workspace:cedar'), 20);

  // Both transactions hold their own workspace and account counters
  // before either tries to acquire the expired shared counter.
  const countAfterFirstCommit = overlapAtRollover();
  await Promise.all([
    submit('harbor', 'rollover-harbor@example.com'),
    submit('spruce', 'rollover-spruce@example.com', 'admin-spruce'),
  ]);

  assertIssued();
  assert.equal(countAfterFirstCommit('invite-workspace:cedar'), undefined,
    'Cleanup deletes an expired workspace counter with no lock');
  const rolloverCounts = ['harbor', 'spruce'].map(workspace =>
    countAfterFirstCommit('invite-workspace:' + workspace));
  assert.deepEqual(rolloverCounts.sort((a, b) => a - b), [1, 20],
    'Cleanup preserves the expired workspace counter locked by the other transaction');
  assert.equal(count('invite-workspace:harbor'), 1);
  assert.equal(count('invite-workspace:spruce'), 1);
  assert.equal(count('invite-account:fixture-admin'), 1);
  assert.equal(count('invite-mail'), 2);
});

test('exhausted invitation budgets prevent token creation and delivery', async t => {
  const { submit, fill, assertBlocked } = setup(t);

  await fill('harbor', 'fixture-admin');
  await assertBlocked(() => submit('harbor', 'extra@example.com', 'second-fixture-admin'));
  await fill('juniper');
  await assertBlocked(() => submit('spruce', 'extra@example.com'));
});

test('the global invitation ceiling preserves public verification capacity', async t => {
  const workspaces = ['harbor', 'juniper', 'spruce', 'cedar', 'willow'];
  const { submit, verify, fill, assertBlocked } = setup(t);

  for (const workspace of workspaces) await fill(workspace, `admin-${workspace}`);
  await assertBlocked(() => submit('maple', 'extra@example.com', 'admin-maple'));

  for (let i = 0; i < 300; i++) {
    await verify(`verification-${i}@example.com`, `192.0.2.${Math.floor(i / 20) + 1}`);
  }
  await assertBlocked(() => verify('extra@example.com', '192.0.2.16'));
});

test('invitations and public verification each have a recipient budget', async t => {
  const { submit, verify, assertBlocked, assertIssued } = setup(t);
  const invitedFirst = 'invited-first@example.com';
  const verifiedFirst = 'verified-first@example.com';

  for (const workspace of ['harbor', 'juniper', 'spruce', 'cedar', 'willow']) {
    await submit(workspace, invitedFirst);
  }
  await assertBlocked(() => submit('maple', invitedFirst));
  await verify(invitedFirst);

  for (let i = 0; i < 5; i++) {
    await verify(verifiedFirst);
  }
  await assertBlocked(() => verify(verifiedFirst));
  await submit('harbor', verifiedFirst);
  assertIssued();
});
