import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen', day = 24 * 60 * 60;

/**
 * Confirming an email on the public page: what it does, and what it must never give.
 * `latest(address)` returns the newest message sent to an address, as {subject, text, html}.
 */
export async function checkVisitor(origin, latest, sql, done = name => console.log('PASS ' + name)) {
  const post = (path, value, options) => call(origin, path, { value, ...options });
  const fresh = () => sql('DELETE FROM onboarding_attempts');
  const count = query => Number(sql('SELECT count(*) FROM ' + query));
  const tokenIn = mail => mail.text.match(/\/w\/lumen\/confirm#token=([\w-]{43})/)?.[1];
  async function link(email, action) {
    fresh();
    const { result } = await post(portal + '/auth/identify', { email, action }, { status: 202 });
    assert.deepEqual(result, { sent: true });
    const mail = await latest(email.toLowerCase()), token = tokenIn(mail);
    assert(token, 'missing confirmation link for ' + email);
    return { token, mail };
  }
  async function confirm(email, action, name = 'Visiting Person') {
    const { token } = await link(email, action);
    const { needsName } = (await post(portal + '/auth/inspect', { token })).result;
    return { token, needsName, ...await post(portal + '/auth/confirm', { token, ...(needsName ? { name } : {}) }) };
  }
  const admin = (await post('/api/team/login', { email: 'admin@lumen.example', password })).cookie;
  const manage = (path, options) => call(origin, team + path, { cookie: admin, ...options });
  const open = (await call(origin, portal + '/posts?sort=newest')).result.posts;
  const [idea, other] = open;
  const votes = async id => (await call(origin, portal + '/posts/' + id)).result.post.votes;

  // A new person votes with an email address only.
  const before = await votes(idea.id);
  const { token, mail } = await link('nora@visitor.example', { kind: 'vote', post: idea.id });
  assert.equal(mail.subject, 'Confirm your email for Lumen Labs feedback');
  assert.doesNotMatch(mail.text + mail.html, /Neander/);
  assert.equal(await votes(idea.id), before);
  assert.equal(count(`onboarding_links WHERE token_hash='${token}'`), 0, 'The database must not hold a usable link');
  assert.equal(sql(`SELECT expires_at<=now()+interval '30 minutes' FROM onboarding_links WHERE kind='visitor' AND email='nora@visitor.example'`), 't');
  assert.deepEqual((await post(portal + '/auth/inspect', { token })).result,
    { email: 'nora@visitor.example', needsName: true, kind: 'vote', title: idea.title, text: null });
  await post(portal + '/auth/confirm', { token }, { status: 400 });
  const nora = await post(portal + '/auth/confirm', { token, name: 'Nora' });
  assert.match(nora.cookie, /^echo_visitor=/);
  assert.match(nora.response.headers.getSetCookie()[0], new RegExp(`Max-Age=${90 * day}; HttpOnly; SameSite=Lax`));
  assert.equal(nora.result.path, '/w/lumen/post/' + idea.id);
  assert.equal(await votes(idea.id), before + 1);
  await post(portal + `/posts/${idea.id}/vote`, { active: true }, { cookie: nora.cookie });
  const again = await confirm('Nora@Visitor.example', { kind: 'vote', post: idea.id });
  assert.equal(again.needsName, false);
  assert.equal(await votes(idea.id), before + 1);
  done('a visitor votes once with a confirmed email');

  // Links work once, for a short time, on one workspace and for one purpose.
  await post(portal + '/auth/confirm', { token }, { status: 410 });
  await post(portal + '/auth/inspect', { token }, { status: 410 });
  const race = await link('rita@visitor.example', { kind: 'follow', post: idea.id });
  const both = await Promise.all([1, 2].map(() => fetch(origin + portal + '/auth/confirm', { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: race.token, name: 'Rita' }) })));
  assert.deepEqual(both.map(response => response.status).sort(), [200, 410]);
  const late = await link('late@visitor.example', { kind: 'vote', post: idea.id });
  sql(`UPDATE onboarding_links SET expires_at=now()-interval '1 second' WHERE email='late@visitor.example'`);
  await post(portal + '/auth/confirm', { token: late.token, name: 'Late' }, { status: 410 });
  sql(`INSERT INTO workspaces(slug,name) VALUES ('elsewhere','Elsewhere') ON CONFLICT DO NOTHING`);
  const bound = await link('bound@visitor.example', { kind: 'vote', post: idea.id });
  await post('/api/portal/elsewhere/auth/confirm', { token: bound.token, name: 'Bound' }, { status: 410 });
  await post('/api/onboarding/inspect', { token: bound.token }, { status: 410 });
  await post('/api/onboarding/complete', { token: bound.token, name: 'Bound', password: 'a-long-enough-password' }, { status: 410 });
  await post('/api/onboarding/reset', { email: 'nora@visitor.example', workspace: 'lumen' }, { status: 202 });
  const reset = (await latest('nora@visitor.example')).text.match(/#token=([\w-]{43})/)[1];
  await post(portal + '/auth/confirm', { token: reset }, { status: 410 });
  await post(portal + '/auth/identify', { email: 'x@visitor.example', action: { kind: 'vote', post: idea.id } }, { from: 'https://unrelated.example', status: 403 });
  await post(portal + '/auth/confirm', { token: bound.token, name: 'Bound' }, { from: 'https://unrelated.example', status: 403 });
  done('links are single-use, short-lived and bound to one workspace');

  // A team member's address gives a visitor session and nothing else.
  for (const email of ['admin@lumen.example', 'maya@lumen.example']) {
    const roles = sql("SELECT string_agg(account_id||role||active,',' ORDER BY account_id) FROM memberships WHERE role<>'customer'");
    const member = await confirm(email, { kind: 'vote', post: other.id });
    assert.equal(member.response.headers.getSetCookie().length, 1);
    assert.match(member.cookie, /^echo_visitor=/);
    const asTeam = member.cookie.replace('echo_visitor', 'echo_session');
    for (const cookie of [member.cookie, asTeam]) {
      assert.equal((await call(origin, team, { cookie })).result.viewer, null);
      await call(origin, team + '/dashboard', { cookie, status: 403 });
      await call(origin, team + '/members', { cookie, status: 401 });
      await call(origin, team + '/posts/' + idea.id + '/triage', { cookie, value: {}, status: 401 });
    }
    const page = await fetch(origin + '/w/lumen/staff', { headers: { Cookie: asTeam }, redirect: 'manual' });
    assert.doesNotMatch(await page.text(), /Needs a reply/);
    const seen = (await call(origin, portal, { cookie: member.cookie })).result;
    assert.equal(seen.viewer.role, 'customer');
    assert(seen.boards.every(board => board.audience === 'public'));
    assert.equal(sql("SELECT string_agg(account_id||role||active,',' ORDER BY account_id) FROM memberships WHERE role<>'customer'"), roles);
    assert.equal(sql(`SELECT count(*) FROM accounts WHERE email='${email}' AND email_verified_at IS NOT NULL`), '0');
  }
  done('a team address never opens the team app');

  // The answer does not depend on who is behind the address.
  fresh();
  const answers = [];
  for (const email of ['alex@customer.example', 'admin@lumen.example', 'nora@visitor.example', 'never-seen@visitor.example']) {
    const { result, response } = await post(portal + '/auth/identify', { email, action: { kind: 'vote', post: idea.id } }, { status: 202 });
    answers.push(JSON.stringify([result, response.status, response.headers.getSetCookie()]));
  }
  assert.equal(new Set(answers).size, 1);
  fresh();
  for (let i = 0; i < 5; i++) await post(portal + '/auth/identify', { email: 'busy@visitor.example', action: { kind: 'vote', post: idea.id } }, { status: 202 });
  await post(portal + '/auth/identify', { email: 'busy@visitor.example', action: { kind: 'vote', post: idea.id } }, { status: 429 });
  done('requests reveal nothing about accounts and are limited');

  // Hidden boards stay hidden, also for someone invited to one who only confirmed an email.
  const all = (await manage('/posts?staff=1&sort=newest')).result.posts;
  const hidden = all.find(item => item.board_slug === 'team');
  assert(hidden);
  await post(portal + '/auth/identify', { email: 'x@visitor.example', action: { kind: 'vote', post: hidden.id } }, { status: 404 });
  await post(portal + '/auth/identify', { email: 'x@visitor.example', action: { kind: 'post', board: hidden.board_id, title: 'Hidden board', body: 'This must not be accepted.', category: null, key: randomUUID() } }, { status: 404 });
  const boardId = sql(`INSERT INTO boards(workspace_id,name,description,audience,slug) SELECT id,'Council ${randomUUID().slice(0, 8)}','','custom','council-${randomUUID().slice(0, 8)}' FROM workspaces WHERE slug='lumen' RETURNING id`).split('\n')[0];
  const alexId = sql(`SELECT a.id FROM accounts a JOIN memberships m ON m.account_id=a.id WHERE a.email LIKE '%alex@customer.example' LIMIT 1`);
  sql(`INSERT INTO board_grants SELECT workspace_id,id,'${alexId}' FROM boards WHERE id='${boardId}'`);
  const people = count('accounts');
  const alex = await confirm('alex@customer.example', { kind: 'vote', post: idea.id });
  assert.equal(alex.needsName, false);
  assert.equal(alex.result.viewer.id, alexId, 'An existing customer keeps one identity and one vote');
  assert.equal(count('accounts'), people);
  assert(!(await call(origin, portal, { cookie: alex.cookie })).result.boards.some(board => board.id === boardId));
  const known = await post(portal + '/auth/login', { email: 'alex@customer.example', password });
  assert((await call(origin, portal, { cookie: known.cookie })).result.boards.some(board => board.id === boardId));
  sql(`DELETE FROM board_grants WHERE board_id='${boardId}'; DELETE FROM boards WHERE id='${boardId}'`);
  done('hidden boards stay hidden and password customers keep working');

  // Drafts survive the trip through the inbox.
  const body = 'Would save us an hour every Monday.\nIt matters to our whole team.';
  const draft = { kind: 'post', board: idea.board_id, title: 'Weekly digest by email', body, category: null, key: randomUUID() };
  const sam = await confirm('sam@visitor.example', draft, 'Sam Visitor');
  assert.doesNotMatch((await latest('sam@visitor.example')).text, /Monday|digest/, 'Email must not carry text written by a visitor');
  const saved = (await call(origin, '/api/portal/lumen/posts/' + sam.result.path.split('/').pop())).result.post;
  assert.deepEqual([saved.title, saved.body, saved.author, saved.votes], [draft.title, body, 'Sam Visitor', 1]);
  const said = await confirm('sam@visitor.example', { kind: 'comment', post: saved.id, body: 'One more thought.', parent: null, key: randomUUID() });
  assert.equal((await call(origin, portal + '/posts/' + saved.id)).result.discussion.at(-1).body, 'One more thought.');
  assert.equal(count("onboarding_links WHERE used_at IS NOT NULL AND visitor_action IS NOT NULL"), 0);
  const stale = await link('sam@visitor.example', { kind: 'comment', post: saved.id, body: 'Too late.', parent: null, key: randomUUID() });
  sql(`UPDATE posts SET archived=true WHERE id='${saved.id}'`);
  const refused = await post(portal + '/auth/confirm', { token: stale.token });
  assert(refused.result.problem);
  assert.match(refused.cookie, /^echo_visitor=/);
  sql(`UPDATE posts SET archived=false WHERE id='${saved.id}'`);
  done('drafts are kept until the address is confirmed');

  // Suspended people stay suspended.
  sql(`UPDATE memberships SET active=false WHERE account_id='${sam.result.viewer.id}'`);
  const barred = await link('sam@visitor.example', { kind: 'vote', post: idea.id });
  await post(portal + '/auth/confirm', { token: barred.token }, { status: 403 });
  assert.equal((await call(origin, portal, { cookie: said.cookie })).result.viewer, null);
  sql(`UPDATE memberships SET active=true WHERE account_id='${sam.result.viewer.id}'`);

  // Generous but limited.
  const share = i => ({ board: idea.board_id, title: 'Idea number ' + i, body: 'Something that would help us.', category: null, key: randomUUID() });
  for (let i = 1; i < 20; i++) await post(portal + '/posts', share(i), { cookie: said.cookie });
  const enough = await post(portal + '/posts', share(20), { cookie: said.cookie, status: 429 });
  assert.match(enough.result.error, /Thank you! You have shared 20 ideas today/);
  const say = body => ({ body, parent: null, internal: false, key: randomUUID() });
  const first = (await post(`${portal}/posts/${saved.id}/comments`, say('A comment to remove'), { cookie: said.cookie })).result.id;
  sql(`INSERT INTO comments(post_id,author_id,body) SELECT '${saved.id}','${sam.result.viewer.id}','Filler' FROM generate_series(1,28)`);
  await post(`${portal}/posts/${saved.id}/comments`, say('One too many'), { cookie: said.cookie, status: 429 });
  done('posting is limited for each person and suspensions hold');

  // The team can take a comment down for good.
  const reply = (await manage(`/posts/${saved.id}/comments`, { value: { ...say('A reply from the team'), parent: first } })).result.id;
  const target = `${team}/posts/${saved.id}/comments/${first}`;
  await call(origin, target, { method: 'DELETE', status: 401 });
  await call(origin, target.replace('/api/echo/', '/api/portal/'), { method: 'DELETE', cookie: said.cookie, status: 404 });
  await call(origin, target, { method: 'DELETE', cookie: admin, from: 'https://unrelated.example', status: 403 });
  await call(origin, target, { method: 'DELETE', cookie: admin });
  await call(origin, target, { method: 'DELETE', cookie: admin, status: 404 });
  const shown = []; let after = '';
  for (let page = 0; page < 5 && after !== null; page++) {
    const { result } = await call(origin, `${portal}/posts/${saved.id}${after && '?discussionAfter=' + after}`);
    shown.push(...result.discussion); after = result.discussionAfter;
  }
  const gone = shown.find(comment => comment.id === first);
  assert.deepEqual([gone.body, gone.author, gone.removed], ['', '', true]);
  assert(shown.some(comment => comment.id === reply));
  assert.equal(sql(`SELECT body FROM comments WHERE id='${first}'`), '');
  assert.equal(count(`activity WHERE action='Removed public comment' AND subject_id='${saved.id}'`), 1);
  await call(origin, `${team}/posts/${saved.id}/comments/${reply}`, { method: 'DELETE', cookie: admin });
  assert(!(await call(origin, portal + '/posts/' + saved.id)).result.discussion.some(comment => [first, reply].includes(comment.id)));
  done('the team removes a comment with a record');

  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await manage('/logo', { value: { logo: { mime: 'image/svg+xml', data: png } }, status: 400 });
  await manage('/logo', { value: { logo: { mime: 'image/jpeg', data: png } }, status: 400 });
  await post(portal + '/logo', { logo: null }, { cookie: nora.cookie, status: 404 });
  await manage('/logo', { value: { logo: { mime: 'image/png', data: png } } });
  const image = await fetch(origin + portal + '/logo');
  assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);
  assert.match(await (await fetch(origin + '/w/lumen')).text(), /\/api\/portal\/lumen\/logo/);
  await manage('/logo', { value: { logo: null } });
  assert.equal((await fetch(origin + portal + '/logo')).status, 404);
  assert.equal((await post('/api/team/login', { email: 'admin@lumen.example', password })).response.headers.getSetCookie()[0].match(/Max-Age=(\d+)/)[1], String(7 * day));
  done('company logo, and shorter team sessions');
  fresh();
}
