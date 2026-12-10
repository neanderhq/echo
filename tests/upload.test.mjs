import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { Pool } from 'pg';

const lib = new URL('../lib/echo/', import.meta.url).href;
const api = new URL('../app/api/echo/', import.meta.url).href;
const db = new URL('db.ts', lib);
// Resolve the handler's Next.js imports when loading it directly in Node.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    const local = context.parentURL?.startsWith(api) || context.parentURL?.startsWith(lib);
    if (local && specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === db.href) {
      const source = stripTypeScriptTypes(readFileSync(db, 'utf8'), { mode: 'transform' });
      return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const { POST } = await import('../app/api/echo/[workspace]/[[...resource]]/route.ts');
hooks.deregister();

test('uploads authorize before reading and recheck access before saving', async t => {
  const origin = 'https://echo.example';
  const postId = '8c5c22a0-f44d-4c98-8db4-a4a0d7688429';
  const payload = Buffer.from(JSON.stringify({ name: 'note.txt', mime: 'text/plain', data: 'aGVsbG8=' }));
  process.env.ECHO_APP_ORIGIN = origin;
  process.env.DATABASE_URL = 'postgresql://localhost/echo_test';
  let author = 'another-user';
  let postVisible = true;
  let sessionActive = true;
  let connections = 0;
  let saved = 0;
  t.mock.method(Pool.prototype, 'connect', async () => {
    connections++;
    return {
      async query(sql) {
        if (sql.startsWith('BEGIN') || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('FROM workspaces')) return { rows: [{ id: 'workspace', slug: 'sample' }] };
        if (sql.includes('FROM sessions')) return { rows: sessionActive ? [{ id: 'viewer', role: 'customer' }] : [] };
        if (sql.includes('FROM posts')) return { rows: postVisible ? [{ id: postId, author_id: author }] : [] };
        if (sql.includes('SELECT count(*)')) return { rows: [{ total: saved }] };
        if (sql.includes('AS workspace_bytes')) return { rows: [{ workspace_bytes: '0', uploader_bytes: '0' }] };
        if (sql.includes('INSERT INTO attachments')) {
          saved++;
          return { rows: [{ id: 'attachment' }] };
        }
        assert.fail(`Unexpected query: ${sql}`);
      },
      release() { connections--; },
    };
  });

  function upload(bytes, onPull = () => {}, extraSegments = []) {
    let pulls = 0;
    const body = new ReadableStream({
      pull(controller) {
        assert.equal(connections, 0);
        pulls++;
        onPull();
        controller.enqueue(bytes);
        controller.close();
      },
    }, { highWaterMark: 0 });
    const resource = ['posts', postId, 'files', ...extraSegments];
    const req = new Request(`${origin}/api/echo/sample/${resource.join('/')}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: `echo_session=${'a'.repeat(43)}` },
      body,
      duplex: 'half',
    });
    const params = Promise.resolve({ workspace: 'sample', resource });
    return { req, response: POST(req, { params }), pulls: () => pulls };
  }

  const denied = upload(payload);
  assert.equal((await denied.response).status, 403);
  assert.equal(denied.pulls(), 0);
  assert.equal(denied.req.bodyUsed, false);

  author = 'viewer';
  const oversized = upload(new Uint8Array(2_820_001));
  assert.equal((await oversized.response).status, 413);
  assert.equal(oversized.pulls(), 1);

  const sessionRevoked = upload(payload, () => { sessionActive = false; });
  const status = (await sessionRevoked.response).status;
  assert.ok(status >= 400 && status < 500, `Expected session revocation to reject the upload, got ${status}`);
  assert.equal(sessionRevoked.pulls(), 1);
  assert.equal(saved, 0);
  sessionActive = true;

  const revoked = upload(payload, () => { author = 'another-user'; });
  assert.equal((await revoked.response).status, 403);
  assert.equal(revoked.pulls(), 1);
  assert.equal(saved, 0);

  author = 'viewer';
  const hidden = upload(payload, () => { postVisible = false; });
  assert.equal((await hidden.response).status, 404);
  assert.equal(saved, 0);

  postVisible = true;
  const largePayload = Buffer.from(JSON.stringify({
    name: 'large.txt',
    mime: 'text/plain',
    data: Buffer.alloc(32 * 1024, 'a').toString('base64'),
  }));
  assert.ok(largePayload.byteLength > 32 * 1024);
  const extraSegment = await upload(largePayload, undefined, ['extra']).response;
  assert.equal(extraSegment.status, 413);
  assert.equal(saved, 0);

  const allowed = await upload(largePayload).response;
  assert.equal(allowed.status, 200);
  assert.deepEqual(await allowed.json(), { id: 'attachment' });
  assert.equal(saved, 1);
});
