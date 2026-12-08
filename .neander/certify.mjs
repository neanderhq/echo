import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// The runner supplies one disposable customer inbox. The second, temporary
// mailbox keeps the workspace administrator and customer as distinct accounts.
export async function certify({ origin: address, inbox, mailToken }, request = fetch, wait = pause) {
  const origin = new URL(address);
  assert.equal(origin.protocol, 'https:');
  assert.equal(origin.href, origin.origin + '/');
  assert.ok(inbox && mailToken, 'Require the dedicated certification inbox');

  async function mail(path, token, body, expected = 200, method = body ? 'POST' : 'GET') {
    const response = await request(new URL(path, 'https://api.mail.tm'), {
      method, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, expected, 'Certification mailbox request');
    return expected === 204 ? null : response.json();
  }
  const customerBox = { address: inbox, token: mailToken };
  assert.equal((await mail('/me', mailToken)).address, inbox, 'The inbox belongs to the supplied token');
  const existing = async box => new Set((await mail('/messages', box.token))['hydra:member'].map(row => row.id));
  async function received(box, subject, before, content) {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      for (const row of (await mail('/messages', box.token))['hydra:member']) {
        if (before.has(row.id) || row.subject !== subject) continue;
        const message = await mail('/messages/' + encodeURIComponent(row.id), box.token);
        if (message.to.some(to => to.address === box.address) && message.text?.includes(content)) {
          assert.ok(message.html?.length, 'The delivered message also includes HTML');
          return message;
        }
      }
      await wait(3_000);
    }
    throw new Error('No matching message arrived from this deployment');
  }

  const admin = { cookie: '' };
  const customer = { cookie: '' };
  async function app(path, actor, body, expected = 200) {
    const response = await request(new URL(path, origin), {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Origin: origin.origin, ...(actor?.cookie ? { Cookie: actor.cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, expected, `${body === undefined ? 'GET' : 'POST'} ${path}`);
    return response;
  }
  async function join(kind, box, actor, details) {
    const before = await existing(box);
    await app('/api/onboarding/' + kind, null,
      kind === 'company' ? { email: box.address } : { email: box.address, workspace, board: 'requests' }, 202);
    const message = await received(box, kind === 'company'
      ? 'Verify your email to create an Echo workspace'
      : 'Verify your email to join an Echo feedback portal', before, origin.origin + '/join#token=');
    const link = new URL(message.text.match(/https?:\/\/[^\s]+#token=[\w-]{43}/)?.[0]);
    assert.equal(link.origin, origin.origin);
    assert.equal(link.pathname, '/join');
    const token = new URLSearchParams(link.hash.slice(1)).get('token');
    const response = await app('/api/onboarding/complete', null,
      { token, password, name: 'Fictional Echo reviewer', ...details });
    actor.cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
    assert.ok(actor.cookie, 'Verified onboarding establishes an app session');
  }

  const run = randomUUID();
  const workspace = 'cert-' + run;
  const base = '/api/echo/' + workspace;
  const password = 'Echo-certification-' + randomUUID();
  const domain = (await mail('/domains'))['hydra:member'].find(row => row.isActive && !row.isPrivate)?.domain;
  assert.ok(domain, 'Require an available Mail.tm test domain');
  const ownerCredentials = { address: `echo-cert-${run}@${domain}`, password: randomUUID() };
  let ownerId;
  let ownerToken;
  try {
    const ready = await (await app('/api/ready')).json();
    assert.equal(ready.status, 'ready');
    const owner = await mail('/accounts', null, ownerCredentials, 201);
    ownerId = owner.id;
    ownerToken = (await mail('/token', null, ownerCredentials)).token;
    assert.ok(ownerId && ownerToken);
    const ownerBox = { address: ownerCredentials.address, token: ownerToken };
    await join('company', ownerBox, admin, { workspaceName: 'Fictional Echo certification', slug: workspace });
    assert.equal((await (await app(base, admin)).json()).viewer.role, 'admin');
    const board = await (await app(base + '/boards', admin, {
      name: 'Feature requests', slug: 'requests', description: 'Disposable certification feedback', audience: 'public',
    })).json();
    await join('customer', customerBox, customer);
    assert.equal((await (await app(base, customer)).json()).viewer.role, 'customer');

    const title = 'Weekly feedback summary ' + run;
    const post = await (await app(base + '/posts', customer, {
      board: board.id, title, body: 'Fictional feedback for this certification only.', category: null, key: randomUUID(),
    })).json();
    const postPath = base + '/posts/' + post.id;
    assert.equal((await (await app(postPath, customer)).json()).post.title, title);
    await app(postPath + '?staff=1', customer, undefined, 403);
    await app(postPath + '/vote', customer, { active: true });
    const before = await existing(customerBox);
    const change = await (await app(postPath + '/triage', admin, {
      version: 1, status: 'planned', priority: 'normal', category: null, owner: null, tags: [], notifyCustomers: true,
    })).json();
    assert.equal(change.emailQueued, 1, 'The normal status change queues the verified customer');

    // Published requests queue work; the declared scheduled Lambda drains it.
    // Do not call the dispatch endpoint or the manual queue-processing action.
    const message = await received(customerBox, 'Feedback status changed', before,
      origin.origin + '/w/' + workspace + '/post/' + post.id);
    assert.ok(message.text.includes(title));
    const delivery = await (await app(base + '/email-delivery', admin)).json();
    assert.equal(delivery.preview, false, 'Require the published scheduling path');
    assert.equal(delivery.scheduled, true);
    assert.deepEqual(delivery.counts, [{ state: 'accepted', count: 1 }]);
    assert.equal((await (await app(postPath, customer)).json()).post.status, 'planned');
    return {
      database: { status: 'passed', reference: `post:${post.id}` },
      email: { status: 'passed', reference: `message:${message.id}` },
      scheduling: { status: 'passed', reference: `scheduled-status:${post.id}` },
      functions: { status: 'passed', reference: `scheduled-message:${message.id}` },
    };
  } finally {
    try {
      for (const actor of [customer, admin]) if (actor.cookie) await app(base + '/auth/logout', actor, {});
    } finally {
      if (ownerId) {
        ownerToken ??= (await mail('/token', null, ownerCredentials)).token;
        await mail('/accounts/' + encodeURIComponent(ownerId), ownerToken, undefined, 204, 'DELETE');
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const checks = await certify({ origin: process.env.NEANDER_CERTIFICATION_ORIGIN,
    inbox: process.env.NEANDER_CERTIFICATION_INBOX, mailToken: process.env.NEANDER_CERTIFICATION_MAIL_TOKEN });
  await writeFile(process.argv[2], JSON.stringify(checks));
}
