import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { extname } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SESv2Client } from '@aws-sdk/client-sesv2';

const echo = new URL('../lib/echo/', import.meta.url).href;
const onboardingRoute = new URL('../app/api/onboarding/[operation]/route.ts', import.meta.url).href;
const onboardingRoutePath = fileURLToPath(onboardingRoute);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    // Echo's relative TypeScript imports are resolved by Next.js in production.
    if (context.parentURL?.startsWith(echo) && /^\.\/[\w-]+$/.test(specifier)) {
      return nextResolve(specifier + '.ts', context);
    }
    if (specifier.startsWith('../../../../lib/echo/') && !extname(specifier)
      && context.parentURL?.startsWith('file:') && fileURLToPath(context.parentURL) === onboardingRoutePath) {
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
const { POST } = await import(onboardingRoute);
hooks.deregister();

function setup(t) {
  const sessions = new Map();
  const verifiedMembers = new Map();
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
  const sendEmail = t.mock.method(SESv2Client.prototype, 'send', async command => {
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
          } else if (statement.startsWith('SELECT name,')) {
            return { rows: [{ name: 'Fixture workspace', logo: null }] };
          } else if (statement.startsWith('SELECT id,slug,name FROM workspaces')) {
            return { rows: [{ id: args[0], slug: args[0], name: 'Fixture workspace' }] };
          } else if (/^SELECT id,name(,slug)? FROM workspaces/.test(statement)) {
            const [slug] = args;
            return { rows: [{ id: 'workspace-' + slug, name: 'Fixture workspace' }] };
          } else if (statement.startsWith('SELECT 1 FROM boards WHERE')) {
            assert.match(statement, /audience='public'/);
            const [, board] = args;
            return { rows: board === 'private' ? [] : [{ '?column?': 1 }] };
          } else if (statement.startsWith('SELECT a.id,a.name,m.role,s.email_only FROM sessions')) {
            const account = sessions.get(args.find(arg => sessions.has(arg)));
            assert.ok(account, 'Expected a fixture admin session');
            return { rows: [{ id: account, role: 'admin' }] };
          } else if (statement.startsWith('SELECT w.id,w.slug,w.name,m.role FROM workspaces w JOIN memberships')) {
            assert.match(statement, /a.email_verified_at IS NOT NULL/);
            assert.match(statement, /m.active OR m.pending_signin/);
            const [workspace, email] = args;
            return { rows: verifiedMembers.get(email) === workspace ? [{ id: workspace }] : [] };
          } else if (statement.startsWith('INSERT INTO onboarding_attempts')) {
            const [key, max, window] = args;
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
            let expiresAt = now + windowMs;
            if (window === 'signup') {
              assert.match(statement, /date_bin\(interval '15 minutes',now\(\),timestamptz 'epoch'\)\+interval '15 minutes'/);
              expiresAt -= now % windowMs;
            }
            attempts.set(key, { count, expiresAt: active ? current.expiresAt : expiresAt });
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
            assert.match(statement, /^(?:BEGIN(?: ISOLATION LEVEL REPEATABLE READ READ ONLY)?$|ROLLBACK$|DELETE FROM onboarding_links |SELECT 1 FROM memberships m JOIN accounts |SELECT 1 FROM onboarding_links |INSERT INTO activity\()/);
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

  async function verify(email) {
    await requestLink('company', { email });
    expected.push(email);
  }

  function post(operation, body) {
    const origin = env.ECHO_APP_ORIGIN;
    const request = new Request(`${origin}/api/onboarding/${operation}`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
    });
    return POST(request, { params: Promise.resolve({ operation }) });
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

  function seedQuota(key, count) {
    counters.set(digest(key), { count, expiresAt: clock + windowMs });
  }

  function advanceClock(ms) {
    clock += ms;
  }

  return { submit, verify, post, fill, assertBlocked, assertIssued, overlapAtRollover, count, seedQuota, advanceClock, verifiedMembers, tokens, sent, sendEmail };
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
  const { submit, verify, fill, assertBlocked, seedQuota } = setup(t);

  for (const workspace of workspaces) await fill(workspace, `admin-${workspace}`);
  await assertBlocked(() => submit('maple', 'extra@example.com', 'admin-maple'));

  seedQuota('company-signup-mail', 99);
  seedQuota('public-mail', 99);
  await verify('last-company-slot@example.com');
  await assertBlocked(() => verify('extra@example.com'));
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

test('company and workspace signup limits preserve verification in another workspace', async t => {
  const { post, count, seedQuota, tokens, sent, sendEmail } = setup(t);
  seedQuota('company-signup-mail', 100);
  seedQuota('customer-signup-workspace:workspace-harbor', 24);
  seedQuota('customer-signup-mail', 24);
  seedQuota('public-mail', 124);

  const harbor = 'harbor-customer@example.com';
  const juniper = 'juniper-customer@example.com';
  assert.equal((await post('company', { email: 'company@example.com' })).status, 429);
  assert.equal((await post('customer', { workspace: 'harbor', board: 'private', email: harbor })).status, 403);
  assert.equal(count('customer-signup-workspace:workspace-harbor'), 24);
  assert.equal((await post('customer', { workspace: 'harbor', board: 'requests', email: harbor })).status, 202);
  assert.equal((await post('customer', { workspace: 'harbor', board: 'feedback', email: 'extra@example.com' })).status, 429);
  assert.equal((await post('customer', { workspace: 'juniper', board: 'requests', email: juniper })).status, 202);

  assert.deepEqual(tokens, [harbor, juniper]);
  assert.deepEqual(sent, [harbor, juniper]);
  assert.match(sendEmail.mock.calls[1].arguments[0].input.Content.Simple.Body.Text.Data, /\/join#token=[\w-]{43}\n/);
  assert.equal(count('customer-signup-workspace:workspace-harbor'), 25);
  assert.equal(count('customer-signup-workspace:workspace-juniper'), 1);
  assert.equal(count('public-mail'), 126);
});

test('customer signup reserves company capacity and both honor an exhausted provider ceiling', async t => {
  const { post, count, seedQuota, tokens, sent } = setup(t);
  seedQuota('customer-signup-mail', 200);
  seedQuota('public-mail', 200);

  const company = 'company@example.com';
  const customer = { workspace: 'juniper', email: 'customer@example.com' };
  assert.equal((await post('customer', customer)).status, 429);
  assert.equal((await post('company', { email: company })).status, 202);
  assert.equal(count('customer-signup-workspace:workspace-juniper'), undefined);
  assert.equal(count('public-mail'), 201);

  // An active provider counter can also contain reservations made before the separate quotas.
  seedQuota('customer-signup-mail', 199);
  seedQuota('public-mail', 300);
  assert.equal((await post('customer', customer)).status, 429);
  assert.equal((await post('company', { email: 'another-company@example.com' })).status, 429);
  assert.equal(count('customer-signup-workspace:workspace-juniper'), undefined);
  assert.equal(count('customer-signup-mail'), 199);
  assert.equal(count('company-signup-mail'), 1);
  assert.deepEqual(tokens, [company]);
  assert.deepEqual(sent, [company]);
});

test('signup windows roll over together while the recipient limit keeps its own window', async t => {
  const { post, count, advanceClock } = setup(t);
  const email = 'customer@example.com';
  advanceClock(60_000);
  assert.equal((await post('company', { email })).status, 202);
  advanceClock(60_000);
  const customer = { workspace: 'harbor', email };
  assert.equal((await post('customer', customer)).status, 202);

  advanceClock(13 * 60_000);
  assert.equal((await post('customer', customer)).status, 202);
  assert.equal(count('company-signup-mail'), undefined);
  assert.equal(count('customer-signup-workspace:workspace-harbor'), 1);
  assert.equal(count('customer-signup-mail'), 1);
  assert.equal(count('public-mail'), 1);
  assert.equal(count('mail:' + email), 3);
});

test('recovery delivers from the same source after signup and rejected resets reach their quotas', async t => {
  const { post, count, seedQuota, verifiedMembers, tokens, sent, sendEmail } = setup(t);
  const email = 'member@example.com';
  const workspace = 'harbor';
  verifiedMembers.set(email, workspace);
  seedQuota('public-mail', 300);
  seedQuota('mail:' + email, 5);
  seedQuota('reset-rejected', 299);

  async function assertAccepted(workspace, address = email) {
    const response = await post('reset', { workspace, email: address });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { accepted: true });
  }

  assert.equal((await post('company', { email })).status, 429);
  assert.equal((await post('customer', { workspace, email })).status, 429);
  await assertAccepted('other-workspace');
  await assertAccepted(workspace, 'unknown@example.com');
  assert.equal(count('reset-rejected'), 300);
  assert.equal(count('reset-mail'), undefined);
  assert.equal(count('reset-recipient:' + email), undefined);
  assert.deepEqual(tokens, []);
  assert.deepEqual(sent, []);

  await assertAccepted(workspace);
  assert.deepEqual(tokens, [email]);
  assert.deepEqual(sent, [email]);
  const message = sendEmail.mock.calls[0].arguments[0].input.Content.Simple;
  assert.equal(message.Subject.Data, 'Reset your Neander Customer Feedback password');
  assert.match(message.Body.Text.Data, /\/join#token=[\w-]{43}\n/);
  assert.equal(count('reset-mail'), 1);
  assert.equal(count('reset-recipient:' + email), 1);

  seedQuota('reset-recipient:' + email, 5);
  await assertAccepted(workspace);
  assert.deepEqual(tokens, [email]);
  assert.deepEqual(sent, [email]);
  assert.equal(count('reset-mail'), 1);
});
