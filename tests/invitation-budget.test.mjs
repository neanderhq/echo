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
const { invite } = await import('../lib/echo/onboarding.ts');
hooks.deregister();

test('exhausted invitation budgets prevent token creation and delivery', async t => {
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
            return { rows: [{ id: 'fixture-admin', role: 'admin' }] };
          } else if (statement.startsWith('INSERT INTO onboarding_attempts')) {
            const [key, max] = args;
            const count = attempts.get(key) ?? 0;
            if (count >= max) return { rows: [] };
            attempts.set(key, count + 1);
            return { rows: [{ attempts: count + 1 }] };
          } else if (statement.startsWith('INSERT INTO onboarding_links')) {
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

  const request = new Request(env.ECHO_APP_ORIGIN, { headers: { Cookie: 'echo_session=' + 'a'.repeat(43) } });
  const submit = (workspace, email) => invite(workspace, request, { email, role: 'contributor' });
  const expected = [];
  async function fill(workspace) {
    for (let i = 0; i < 20; i++) {
      const email = `${workspace}-${i}@example.com`;
      await submit(workspace, email);
      expected.push(email);
    }
  }
  async function assertBlocked(workspace) {
    await assert.rejects(submit(workspace, 'extra@example.com'), { status: 429 });
    assert.deepEqual(tokens, expected);
    assert.deepEqual(sent, expected);
  }

  await fill('harbor');
  await assertBlocked('harbor');
  await fill('juniper');
  await assertBlocked('spruce');
});
