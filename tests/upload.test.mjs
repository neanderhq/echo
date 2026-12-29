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
const { DELETE, POST } = await import('../app/api/echo/[workspace]/[[...resource]]/route.ts');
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

test('attachment deletion checks membership before the workspace lock and again after acquiring it', async t => {
  const origin = 'https://echo.example';
  const fileId = 'b170efcd-06ab-4a10-a867-5e248f9b653d';
  const postId = '8c5c22a0-f44d-4c98-8db4-a4a0d7688429';
  const resource = ['files', fileId];
  const viewer = { id: 'viewer', role: 'customer' };
  process.env.ECHO_APP_ORIGIN = origin;
  process.env.DATABASE_URL = 'postgresql://localhost/echo_test';

  const heldLock = Promise.withResolvers();
  const lockRequested = Promise.withResolvers();
  let memberActive = false;
  let postVisible = true;
  let deletes = 0;
  t.mock.method(Pool.prototype, 'connect', async () => {
    let locked = false;
    return {
      async query(sql, params) {
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
        if (sql.includes('FROM workspaces')) {
          if (sql.endsWith('FOR UPDATE')) {
            lockRequested.resolve('workspace lock requested');
            await heldLock.promise;
            locked = true;
          }
          assert.deepEqual(params, ['sample']);
          return { rows: [{ id: 'workspace', slug: 'sample' }] };
        }
        if (sql.includes('FROM sessions')) {
          assert.equal(params[0], 'workspace');
          assert.match(sql, /AND m\.active/);
          return { rows: memberActive ? [viewer] : [] };
        }
        if (sql.includes('FROM attachments f JOIN posts p')) {
          assert.equal(locked, true);
          assert.deepEqual(params, [fileId, 'workspace']);
          return { rows: [{ post_id: postId, author_id: viewer.id }] };
        }
        if (sql.includes('FROM posts')) {
          assert.equal(locked, true);
          return { rows: postVisible ? [{ id: postId }] : [] };
        }
        if (sql === 'DELETE FROM attachments WHERE id=$1') {
          assert.equal(locked, true);
          assert.deepEqual(params, [fileId]);
          deletes++;
          return { rows: [] };
        }
        assert.fail(`Unexpected query: ${sql}`);
      },
      release() {},
    };
  });

  function remove(cookie) {
    const req = new Request(`${origin}/api/echo/sample/${resource.join('/')}`, {
      method: 'DELETE',
      headers: cookie ? { origin, cookie } : { origin },
    });
    return DELETE(req, { params: Promise.resolve({ workspace: 'sample', resource }) });
  }
  const cookie = `echo_session=${'a'.repeat(43)}`;
  const pending = [];
  try {
    for (const session of [undefined, cookie]) {
      const denied = remove(session);
      pending.push(denied);
      assert.equal(await Promise.race([denied.then(response => response.status), lockRequested.promise]), 401);
    }

    memberActive = true;
    const revoked = remove(cookie);
    pending.push(revoked);
    assert.equal(await Promise.race([revoked.then(response => response.status), lockRequested.promise]),
      'workspace lock requested');
    memberActive = false;
    heldLock.resolve();
    assert.equal((await revoked).status, 401);
    assert.equal(deletes, 0);

    memberActive = true;
    postVisible = false;
    assert.equal((await remove(cookie)).status, 404);
    assert.equal(deletes, 0);
    postVisible = true;
    assert.equal((await remove(cookie)).status, 200);
    assert.equal(deletes, 1);
  } finally {
    heldLock.resolve();
    await Promise.allSettled(pending);
  }
});

test('board grant revocation checks administrator access around the delivery and workspace locks', async t => {
  const origin = 'https://echo.example';
  const boardId = '8c5c22a0-f44d-4c98-8db4-a4a0d7688429';
  const account = 'b170efcd-06ab-4a10-a867-5e248f9b653d';
  const resource = ['boards', boardId, 'grants'];
  process.env.ECHO_APP_ORIGIN = origin;
  process.env.DATABASE_URL = 'postgresql://localhost/echo_test';
  const events = [];
  let role = 'customer';
  let loseAdminWhileWaiting = false;
  let deliveryBusy = false;
  t.mock.method(Pool.prototype, 'connect', async () => ({
    async query(sql, args) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
      if (sql.includes('FROM workspaces')) {
        if (sql.endsWith('FOR UPDATE')) events.push('workspace lock');
        return { rows: [{ id: 'workspace', slug: 'sample' }] };
      }
      if (sql.includes('FROM sessions')) {
        events.push('authorization');
        return { rows: [{ id: 'viewer', role }] };
      }
      if (sql.includes('pg_try_advisory_xact_lock')) {
        assert.deepEqual(args, ['workspace']);
        events.push('delivery lock');
        if (loseAdminWhileWaiting) role = 'customer';
        return { rows: [{ acquired: !deliveryBusy }] };
      }
      if (sql.startsWith('SET LOCAL lock_timeout')) return { rows: [] };
      if (sql.includes('SELECT pg_advisory_xact_lock')) throw Object.assign(new Error('Still held'), { code: '55P03' });
      if (sql.includes('SELECT * FROM boards')) return { rows: [{ id: boardId, version: 1, audience: 'custom' }] };
      if (sql.startsWith('DELETE FROM board_grants')) {
        assert.deepEqual(args, [boardId, account]);
        events.push('grant deleted');
      } else assert.match(sql, /^(INSERT INTO activity|UPDATE boards)/);
      return { rows: [] };
    },
    release() {},
  }));

  async function revoke() {
    events.length = 0;
    const req = new Request(`${origin}/api/echo/sample/${resource.join('/')}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: `echo_session=${'a'.repeat(43)}` },
      body: JSON.stringify({ account, active: false, version: 1 }),
    });
    return POST(req, { params: Promise.resolve({ workspace: 'sample', resource }) });
  }
  const lockSequence = ['authorization', 'delivery lock', 'workspace lock', 'authorization'];
  assert.equal((await revoke()).status, 403);
  assert.deepEqual(events, ['authorization']);

  role = 'admin';
  deliveryBusy = true;
  const busy = await revoke();
  assert.equal(busy.status, 503);
  assert.match((await busy.json()).error, /Try again shortly/);
  assert.deepEqual(events, ['authorization', 'delivery lock']);

  deliveryBusy = false;
  loseAdminWhileWaiting = true;
  assert.equal((await revoke()).status, 403);
  assert.deepEqual(events, lockSequence);

  role = 'admin';
  loseAdminWhileWaiting = false;
  assert.equal((await revoke()).status, 200);
  assert.deepEqual(events, [...lockSequence, 'grant deleted']);
});
