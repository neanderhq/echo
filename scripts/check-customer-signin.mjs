import assert from 'node:assert/strict';
import { signinExample } from '../lib/echo/signin-example.ts';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
/** People already signed in to the client's product: who they become here, and what a link must never give. */
export async function checkCustomerSignin(origin, sql, done = name => console.log('PASS ' + name)) {
  const login = async (email, workspace) => (await call(origin, '/api/team/login', { value: { email, password, ...(workspace ? { workspace } : {}) } })).cookie;
  const admin = await login('admin@lumen.example'), manager = await login('maya@lumen.example');
  const setup = team + '/customer-signin';
  const count = query => Number(sql('SELECT count(*) FROM ' + query));

  await call(origin, setup, { cookie: manager, status: 403 });
  await call(origin, setup, { value: {}, cookie: manager, status: 403 });
  await call(origin, setup, { status: 401 });
  await call(origin, setup, { value: {}, cookie: admin, from: 'https://unrelated.example', status: 403 });
  const made = (await call(origin, setup, { value: {}, cookie: admin })).result;
  assert(made.secret.length > 40);
  const listed = await call(origin, setup, { cookie: admin });
  assert.equal(listed.result.keys.length, 1);
  assert(!JSON.stringify(listed.result).includes(made.secret));
  assert.equal(count(`signin_keys WHERE public_key='${made.secret}'`), 0);
  assert(!sql('SELECT row_to_json(k) FROM signin_keys k').includes(made.secret));
  assert(!JSON.stringify((await call(origin, team + '/activity', { cookie: admin })).result).includes(made.secret));
  done('only an admin makes a secret, and it is shown once');

  const { feedbackLink } = await import('data:text/javascript,' + encodeURIComponent(signinExample(origin + '/w/lumen', 'lumen')));
  const token = (user, secret = made.secret) => {
    process.env.FEEDBACK_SECRET = secret;
    try { return feedbackLink({ emailVerified: true, name: 'Ana Ruiz', ...user }).split('#signin=')[1]; } finally { delete process.env.FEEDBACK_SECRET; }
  };
  const enter = (value, options = {}, extra = {}) => call(origin, portal + '/auth/token', { value: { token: value, ...extra }, ...options });
  const me = async cookie => (await call(origin, portal, { cookie })).result.viewer;

  // A new customer, then the same one again, with another address.
  const first = token({ id: 'u1', email: 'ana@client.example' });
  const ana = await enter(first);
  assert.match(ana.cookie, /^echo_visitor=/);
  assert.match(ana.response.headers.getSetCookie()[0], /HttpOnly; SameSite=Lax/);
  assert.equal(ana.result.viewer.role, 'customer');
  const id = ana.result.viewer.id;
  await enter(first, { status: 401 });
  assert.equal((await enter(token({ id: 'u1', email: 'ana.new@client.example' }), { cookie: ana.cookie })).result.viewer.id, id);
  assert.equal((await enter(token({ id: 'u1', email: 'admin@lumen.example' }))).result.viewer.id, id);
  assert.equal(count("customer_identities WHERE external_id='u1'"), 1);
  assert.equal(count("accounts WHERE email='ana@client.example'"), 0, 'One client must not own an address for every workspace');
  const post = (await call(origin, portal + '/posts?sort=newest')).result.posts[0];
  const votes = async () => (await call(origin, portal + '/posts/' + post.id)).result.post.votes;
  const before = await votes(), again = (await enter(token({ id: 'u1', email: 'ana@client.example' }))).cookie;
  await call(origin, portal + `/posts/${post.id}/vote`, { value: { active: true }, cookie: again });
  await call(origin, portal + `/posts/${post.id}/vote`, { value: { active: true }, cookie: (await enter(token({ id: 'u1', email: 'ana@client.example' }))).cookie });
  assert.equal(await votes(), before + 1);
  done('the product user id keeps one person and one vote');

  // Two tabs opening the same link at the same moment.
  const race = token({ id: 'u1', email: 'ana@client.example' });
  const answers = await Promise.all(Array.from({ length: 5 }, () => fetch(origin + portal + '/auth/token', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ token: race }) })));
  assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 401, 401, 401, 401]);
  done('a link works once, even at the same moment');

  // An existing visitor with the same confirmed address.
  const alexId = sql("SELECT id FROM accounts WHERE email='alex@customer.example'");
  await enter(token({ id: 'u2', email: 'alex@customer.example', emailVerified: false }), { status: 401 });
  await enter(token({ id: 'u2', email: 'alex@customer.example', emailVerified: undefined }), { status: 401 });
  const alex = await enter(token({ id: 'u2', email: 'Alex@Customer.example' }));
  assert.equal(alex.result.viewer.id, alexId);
  await enter(token({ id: 'u3', email: 'alex@customer.example' }), { status: 409 });
  const stranger = await enter(token({ id: 'u4', email: 'alex+other@customer.example' }));
  assert.notEqual(stranger.result.viewer.id, alexId);
  done('an address reaches an existing visitor only when it is confirmed and free');

  // Team members and people of another workspace.
  await enter(token({ id: 's1', email: 'admin@lumen.example' }), { status: 403 });
  await enter(token({ id: 's2', email: 'maya@lumen.example' }), { status: 403 });
  assert.equal(count("customer_identities WHERE external_id IN ('s1','s2','u3')"), 0);
  const outsider = sql("SELECT id FROM accounts WHERE email='outsider@northstar.example'");
  const guest = await enter(token({ id: 'o1', email: 'outsider@northstar.example', name: 'Guest' }));
  assert.notEqual(guest.result.viewer.id, outsider);
  assert.equal(guest.result.viewer.name, 'Guest');
  assert.equal(count(`memberships m JOIN workspaces w ON w.id=m.workspace_id WHERE w.slug='lumen' AND m.account_id='${outsider}'`), 0);
  sql(`UPDATE memberships SET role='manager' WHERE account_id='${stranger.result.viewer.id}'`);
  await enter(token({ id: 'u4', email: 'alex+other@customer.example' }), { status: 403 });
  assert.equal((await me(stranger.cookie)).role, 'customer');
  await call(origin, team + '/dashboard', { cookie: stranger.cookie, status: 401 });
  await call(origin, team + '/dashboard', { cookie: stranger.cookie.replace('echo_visitor', 'echo_session'), status: 401 });
  sql(`UPDATE memberships SET role='customer',active=false WHERE account_id='${stranger.result.viewer.id}'`);
  await enter(token({ id: 'u4', email: 'alex+other@customer.example' }), { status: 403 });
  assert.equal(await me(stranger.cookie), null);
  done('a link never reaches the team, another workspace or a suspended person');

  // Someone else's link does not silently replace the person using this browser.
  const swap = token({ id: 'u2', email: 'alex@customer.example' });
  const asked = await enter(swap, { cookie: ana.cookie === again ? ana.cookie : again });
  assert.equal(asked.result.current, 'Ana Ruiz');
  assert(asked.result.switchTo && !asked.cookie);
  assert.equal((await enter(swap, { cookie: again }, { switch: true })).result.viewer.id, alexId);
  const full = await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } });
  const kept = await enter(token({ id: 'u2', email: 'alex@customer.example' }), { cookie: full.cookie });
  assert(!kept.cookie, 'A full sign-in must stay');
  await enter(token({ id: 'u2', email: 'alex@customer.example' }), { from: 'https://unrelated.example', status: 403 });
  done('changing the person is asked first, and only from this page');

  // Another workspace's secret, a second secret, and the end of one.
  await call(origin, '/api/portal/northstar/auth/token', { value: { token: token({ id: 'u9', email: 'u9@client.example' }) }, status: 401 });
  const next = (await call(origin, setup, { value: {}, cookie: admin })).result;
  await call(origin, setup, { value: {}, cookie: admin, status: 409 });
  const older = await enter(token({ id: 'u5', email: 'u5@client.example' })), newer = await enter(token({ id: 'u6', email: 'u6@client.example' }, next.secret));
  await call(origin, `${setup}/${made.id}/revoke`, { value: {}, cookie: manager, status: 403 });
  const waiting = token({ id: 'u5', email: 'u5@client.example' });
  await call(origin, `${setup}/${made.id}/revoke`, { value: {}, cookie: admin });
  await call(origin, `${setup}/${made.id}/revoke`, { value: {}, cookie: admin, status: 404 });
  await enter(waiting, { status: 401 });
  assert.equal(await me(older.cookie), null);
  assert.equal((await me(newer.cookie)).name, 'Ana Ruiz');
  const activity = (await call(origin, team + '/activity', { cookie: admin })).result.activity.map(entry => entry.action);
  assert(activity.includes('Created a customer sign-in secret') && activity.includes('Revoked a customer sign-in secret'));
  await call(origin, `${setup}/${next.id}/revoke`, { value: {}, cookie: admin });
  done('two secrets overlap, and a revoked one ends its visits');
}
