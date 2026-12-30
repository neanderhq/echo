import assert from 'node:assert/strict';
import { demoPassword as password } from './check-feedback.mjs';

const cookies = response => response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');

export async function call(origin, path, { value, cookie = '', status = 200, from = origin, method } = {}) {
  const response = await fetch(origin + path, {
    method: method ?? (value === undefined ? 'GET' : 'POST'), redirect: 'manual',
    headers: { 'Content-Type': 'application/json', Origin: from, Cookie: cookie, Connection: 'close' },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const result = await response.json().catch(() => ({}));
  assert.equal(response.status, status, `${path} ${JSON.stringify(result.error ?? '')}`);
  return { result, response, cookie: cookies(response) };
}

/** The public page and the team app are separate places, whoever is signed in. */
export async function checkPortal(origin, done = name => console.log('PASS ' + name)) {
  const portal = '/api/portal/lumen', team = '/api/echo/lumen';
  const teamLogin = (email, options) => call(origin, '/api/team/login', { value: { email, password }, ...options });

  const admin = await teamLogin('admin@lumen.example');
  assert.match(admin.cookie, /^echo_session=/);
  assert.equal(admin.result.path, '/w/lumen/staff');
  assert.equal((await call(origin, team, { cookie: admin.cookie })).result.viewer.email, 'admin@lumen.example');
  const wrong = await call(origin, '/api/team/login', { value: { email: 'admin@lumen.example', password: 'not the password' }, status: 401 });
  const missing = await call(origin, '/api/team/login', { value: { email: 'nobody@lumen.example', password }, status: 401 });
  assert.equal(wrong.result.error, missing.result.error);
  await teamLogin('alex@customer.example', { status: 403 });
  await teamLogin('admin@lumen.example', { from: 'https://unrelated.example', status: 403 });
  done('team sign-in from the homepage');

  const publicBoards = (await call(origin, portal)).result.boards;
  assert(publicBoards.length && publicBoards.every(board => board.audience === 'public'));
  const seen = (await call(origin, portal, { cookie: admin.cookie })).result;
  assert.equal(seen.viewer, null);
  assert.deepEqual(seen.boards.map(board => board.id), publicBoards.map(board => board.id));
  // Asked by its board, because other posts may fill the first page.
  const staffBoard = (await call(origin, team, { cookie: admin.cookie })).result.boards.find(board => board.slug === 'team');
  const [staffPost] = (await call(origin, `${team}/posts?staff=1&sort=newest&board=${staffBoard.id}`, { cookie: admin.cookie })).result.posts;
  assert(staffPost);
  await call(origin, portal + '/posts/' + staffPost.id, { cookie: admin.cookie, status: 404 });
  done('a team session has no effect on the public page');

  // A team member who takes part on the public page is a customer there.
  const visitor = await call(origin, portal + '/auth/login', { value: { email: 'admin@lumen.example', password } });
  assert.match(visitor.cookie, /^echo_visitor=/);
  assert.equal(visitor.result.viewer.role, 'customer');
  const asVisitor = (await call(origin, portal, { cookie: visitor.cookie })).result;
  assert.equal(asVisitor.viewer.role, 'customer');
  assert(asVisitor.boards.every(board => board.audience === 'public'));
  await call(origin, portal + '/posts/' + staffPost.id, { cookie: visitor.cookie, status: 404 });
  for (const path of ['members', 'activity', 'dashboard', 'export', 'prioritization', 'boards/x/grants']) {
    await call(origin, portal + '/' + path, { cookie: visitor.cookie, status: 404 });
  }
  const open = (await call(origin, portal + '/posts')).result.posts[0];
  await call(origin, `${portal}/posts/${open.id}/triage`, { cookie: visitor.cookie, value: {}, status: 404 });
  await call(origin, portal + '/boards', { cookie: visitor.cookie, value: {}, status: 404 });
  assert.equal((await call(origin, team, { cookie: visitor.cookie })).result.viewer, null);
  assert.equal((await call(origin, team, { cookie: visitor.cookie.replace('echo_visitor', 'echo_session') })).result.viewer, null,
    'A visitor token must not open the team app');
  done('a visitor session never carries a team role');

  const page = await (await fetch(origin + '/w/lumen', { headers: { Cookie: admin.cookie } })).text();
  assert.match(page, /<title>Feedback · Lumen Labs<\/title>/);
  assert.doesNotMatch(page, /href="[^"]*\/staff/);
  const home = await fetch(origin + '/', { headers: { Cookie: admin.cookie }, redirect: 'manual' });
  assert.equal(home.headers.get('location'), '/w/lumen/staff');
  assert.match(await (await fetch(origin + '/')).text(), /Welcome back/);
  done('homepage and company page');
}
