import assert from 'node:assert/strict';
import test from 'node:test';
import { certify } from '../.neander/certify.mjs';

const config = { origin: 'https://echo.staging-apps.neander.ai', inbox: 'customer@mail.test', mailToken: 'customer-token',
  people: { owner: { address: 'owner@mail.test', token: 'owner-token' } } };

// Protocol fixture only: these checks do not claim live provider delivery.
function fixture({ wrongInbox = false, foreignMessage = false, queued = 1 } = {}) {
  const state = { calls: [], ownerMessages: [], customerMessages: [], secrets: [] };
  const response = (body, status = 200, headers) => new Response(body === null ? null : JSON.stringify(body), { status, headers });
  const message = (id, subject, address, text) => ({ id, subject, to: [{ address }], text, html: ['<p>Fictional mail</p>'] });
  const request = async (url, options) => {
    const path = url.pathname;
    const body = options.body ? JSON.parse(options.body) : undefined;
    const token = options.headers.Authorization;
    const cookie = options.headers.Cookie;
    state.calls.push([url.origin, path, options.method]);
    if (url.origin === 'https://api.mail.tm') {
      if (path === '/me') return response({ address: wrongInbox ? 'someone-else@mail.test' : config.inbox });
      assert.equal(options.method, 'GET', 'The probe only reads its inboxes');
      const messages = token === 'Bearer owner-token' ? state.ownerMessages : state.customerMessages;
      if (path === '/messages') return response({ 'hydra:member': messages });
      if (path.startsWith('/messages/')) return response(messages.find(row => row.id === path.slice(10)));
    }
    assert.equal(url.origin, config.origin);
    if (path === '/api/ready') return response({ status: 'ready' });
    if (path === '/api/onboarding/company') {
      assert.equal(body.email, config.people.owner.address);
      state.ownerMessages.push(message('company-mail', 'Verify your email to create a Neander Customer Feedback workspace',
        config.people.owner.address, config.origin + '/join#token=' + 'c'.repeat(43)));
      return response({ sent: true }, 202);
    }
    if (path === '/api/onboarding/customer') {
      state.customerMessages.push(message('customer-mail', 'Confirm your email for Fictional Echo certification feedback',
        config.inbox, config.origin + '/join#token=' + 'v'.repeat(43)));
      return response({ sent: true }, 202);
    }
    if (path === '/api/onboarding/complete') {
      const role = body.token.startsWith('c') ? 'admin' : 'customer';
      if (role === 'admin') state.workspace = body.slug;
      state.secrets.push(body.password, body.token);
      return response({ viewer: { role } }, 200, { 'Set-Cookie': `${role === 'customer' ? 'echo_visitor' : 'echo_session'}=${role}; HttpOnly; Secure` });
    }
    // Customers must use the public page's routes, and the team its own.
    const base = (cookie?.startsWith('echo_visitor=') ? '/api/portal/' : '/api/echo/') + state.workspace;
    assert(path.startsWith(base), path);
    if (path === base) return response({ viewer: { role: cookie?.endsWith('admin') ? 'admin' : 'customer' } });
    if (path === base + '/boards') return response({ id: 'board-fixture' });
    if (path === base + '/posts') {
      assert.equal(cookie, 'echo_visitor=customer');
      state.title = body.title;
      state.status = 'open';
      state.ownerMessages.push(message('alert-mail', 'New feedback from a customer', config.people.owner.address,
        config.origin + '/w/' + state.workspace + '/staff/post/post-fixture'));
      return response({ id: 'post-fixture' });
    }
    if (path === base + '/posts/post-fixture') {
      return response({ post: { title: state.title, status: state.status } });
    }
    if (path.endsWith('/vote')) return response({ active: true });
    if (path.endsWith('/status-email-preview')) {
      assert.equal(options.method, 'GET');
      assert.equal(state.status, 'open', 'Preview runs before the transition');
      return cookie === 'echo_session=admin' ? response({ eligibleRecipients: 1 }) :
        response({ error: 'This item is unavailable or you do not have access.' }, 404);
    }
    if (path.endsWith('/triage')) {
      assert.equal(cookie, 'echo_session=admin');
      state.status = body.status;
      state.customerMessages.push(message('scheduled-mail', 'Feedback status changed', config.inbox,
        state.title + '\n' + (foreignMessage ? 'https://another-deployment.example' : config.origin)
        + '/w/' + state.workspace + '/post/post-fixture'));
      return response({ emailQueued: queued, emailOutcome: queued ? 'queued' : 'ineligible' });
    }
    if (path.endsWith('/email-delivery')) {
      assert.equal(options.method, 'GET');
      return response({ preview: false, scheduled: true, counts: [{ state: 'accepted', count: 2 }] });
    }
    if (path.endsWith('/auth/logout')) return response({ viewer: null });
    throw new Error('Unexpected certification operation');
  };
  return { state, request };
}

test('certifier requires distinct verified roles, persisted feedback and scheduled inbox evidence', async () => {
  const { state, request } = fixture();
  const result = await certify(config, request);
  assert.deepEqual(Object.keys(result).sort(), ['database', 'email', 'functions', 'scheduling']);
  assert.ok(Object.values(result).every(row => row.status === 'passed'));
  assert.equal(result.email.reference, 'message:scheduled-mail');
  assert.ok(state.calls.every(([, path, method]) => path !== '/api/email/dispatch'
    && !(path.endsWith('/email-delivery') && method === 'POST')));
  for (const secret of state.secrets) assert.ok(!JSON.stringify(result).includes(secret));
});

test('a mailbox identity mismatch stops before any account creation or application write', async () => {
  const { state, request } = fixture({ wrongInbox: true });
  await assert.rejects(certify(config, request), /inbox belongs/);
  assert.deepEqual(state.calls, [['https://api.mail.tm', '/me', 'GET']]);
});

test('a missing administrator inbox stops before any application request', async () => {
  const { state, request } = fixture();
  await assert.rejects(certify({ ...config, people: {} }, request), /run-scoped owner inbox/);
  assert.ok(state.calls.every(([origin]) => origin === 'https://api.mail.tm'));
});

test('configured scheduling without a queued customer message cannot pass', async () => {
  const { request } = fixture({ queued: 0 });
  await assert.rejects(certify(config, request), /normal status change queues/);
});

test('a receipt from another deployment cannot qualify scheduling or functions', async t => {
  const { request } = fixture({ foreignMessage: true });
  const expired = Date.now() + 181_000;
  await assert.rejects(certify(config, request, async () => {
    t.mock.method(Date, 'now', () => expired);
  }), /No matching message/);
});
