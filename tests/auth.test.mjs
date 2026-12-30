import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import ts from 'typescript';

const echoModules = new URL('../lib/echo/', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(echoModules) && specifier.startsWith('./') && !/\.[cm]?js$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(echoModules) && url.endsWith('.ts')) {
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const { authenticate, context, cookieName, digest } = await import('../lib/echo/auth.ts')
  .finally(() => hooks.deregister());

test('logout expires the cookie and revokes the session across workspace scopes', async (t) => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.function('now', () => 0);
  database.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, slug TEXT, name TEXT);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE memberships (workspace_id TEXT, account_id TEXT, role TEXT, active INTEGER);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, workspace_id TEXT, account_id TEXT, expires_at INTEGER, email_only INTEGER DEFAULT 0);
    INSERT INTO workspaces VALUES ('a', 'alpha', 'Alpha'), ('b', 'beta', 'Beta');
    INSERT INTO accounts VALUES ('member', 'Member');
    INSERT INTO memberships VALUES ('a', 'member', 'customer', 1), ('b', 'member', 'customer', 1);
  `);
  const token = randomBytes(32).toString('base64url');
  const otherToken = randomBytes(32).toString('base64url');
  const insertSession = database.prepare("INSERT INTO sessions VALUES (?, 'a', 'member', 1, 0)");
  insertSession.run(digest(token));
  insertSession.run(digest(otherToken));
  const db = {
    async query(sql, parameters) {
      const bindings = Object.fromEntries(parameters.map((value, index) => [`$${index + 1}`, value]));
      return { rows: database.prepare(sql).all(bindings) };
    },
  };
  const headers = { cookie: `${cookieName}=${token}` };
  const request = new Request('https://example.test', { headers });
  const logout = new Request(request.url, { headers, method: 'POST' });
  const otherRequest = new Request(request.url, {
    headers: { cookie: `${cookieName}=${otherToken}` },
  });

  assert.equal((await context(db, 'alpha', request, false)).viewer?.id, 'member');
  assert.equal((await context(db, 'alpha', otherRequest, false)).viewer?.id, 'member');
  const betaContext = await context(db, 'beta', logout, false);
  assert.equal(betaContext.viewer, null);
  const response = await authenticate(betaContext, logout, 'logout', {});
  assert.match(response.headers.get('set-cookie'), /^echo_session=; Path=\/; Max-Age=0;/);
  assert.equal((await context(db, 'alpha', request, false)).viewer, null);
  assert.equal((await context(db, 'alpha', otherRequest, false)).viewer?.id, 'member');
});
