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

  let counters = new Map();
  let linkInsertAttempts = 0;
  const tokens = [];
  const sent = [];
  t.mock.method(SESv2Client.prototype, 'send', async command => {
    sent.push(...command.input.Destination.ToAddresses);
    return { MessageId: 'fixture' };
  });
  globalThis.echoDatabase = {
    async connect() {
      const attempts = new Map(counters);
      const links = [];
      return {
        async query(sql, args) {
          const statement = sql.trim();
          if (statement === 'COMMIT') {
            counters = attempts;
            tokens.push(...links);
          } else if (statement.startsWith('SELECT id,slug,name FROM workspaces')) {
            return { rows: [{ id: args[0], slug: args[0], name: 'Fixture workspace' }] };
          } else if (statement.startsWith('SELECT a.id,a.name,m.role FROM sessions')) {
            const account = sessions.get(args.find(arg => sessions.has(arg)));
            assert.ok(account, 'Expected a fixture admin session');
            return { rows: [{ id: account, role: 'admin' }] };
          } else if (statement.startsWith('INSERT INTO onboarding_attempts')) {
            const [key, max] = args;
            const count = attempts.get(key) ?? 0;
            if (count >= max) return { rows: [] };
            attempts.set(key, count + 1);
            return { rows: [{ attempts: count + 1 }] };
          } else if (statement.startsWith('INSERT INTO onboarding_links')) {
            linkInsertAttempts++;
            links.push(args[2]);
            return { rows: [{ id: 'fixture-link' }] };
          } else {
            assert.match(statement, /^(?:BEGIN$|ROLLBACK$|DELETE FROM onboarding_(?:attempts|links) |SELECT m\.role,m\.active |SELECT 1 FROM onboarding_links |INSERT INTO activity\()/);
          }
          return { rows: [] };
        },
        release() {},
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

  return { submit, verify, fill, assertBlocked, assertIssued };
}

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
    await verify(`verification-${i}@example.com`);
  }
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
