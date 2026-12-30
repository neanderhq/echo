import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
/** Deleting posts, blocking customers and deleting their data. */
export async function checkRemoval(origin, sql, done = name => console.log('PASS ' + name)) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const admin = await login('admin@lumen.example'), manager = await login('maya@lumen.example'), sam = await login('sam@lumen.example');
  const enter = (email, status = 200) => call(origin, portal + '/auth/login', { value: { email, password }, status });
  const workspace = sql("SELECT id FROM workspaces WHERE slug='lumen'"), board = sql(`SELECT id FROM boards WHERE workspace_id='${workspace}' AND audience='public' AND NOT archived ORDER BY name LIMIT 1`);
  const hash = sql("SELECT password_hash FROM accounts WHERE email='alex@customer.example'");
  // A person of this workspace, and of another one when asked.
  const join = (email, name, places = [workspace]) => {
    const id = randomUUID();
    sql(`INSERT INTO accounts(id,email,name,password_hash,email_verified_at) VALUES ('${id}','${email}','${name}','${hash}',now())`);
    for (const place of places) sql(`INSERT INTO memberships(workspace_id,account_id,role) VALUES ('${place}','${id}','customer')`);
    return id;
  };
  const say = (cookie, path, value, options = {}) => call(origin, portal + path, { cookie, value, ...options });
  const idea = async (cookie, title) => (await say(cookie, '/posts', { board, title, body: 'Written for the removal check.', category: null, key: randomUUID() })).result.id;
  const comment = (cookie, post, body = 'A comment to remember.') => say(cookie, `/posts/${post}/comments`, { body, parent: null, internal: false, key: randomUUID() });
  const read = async (post, status = 200) => (await call(origin, `${team}/posts/${post}?staff=1`, { cookie: admin, status })).result;
  const tag = randomUUID().slice(0, 8), other = 'other-' + tag + '@example.invalid';
  join(other, 'Other Person');
  const second = (await enter(other)).cookie;

  const post = await idea(second, 'Delete me ' + tag), copy = await idea(second, 'Copy of it ' + tag);
  await comment(second, post);
  await call(origin, `${team}/posts/${copy}/merge`, { cookie: manager, value: { version: (await read(copy)).post.version, target: post, targetVersion: (await read(post)).post.version } });
  const release = (await call(origin, team + '/releases', { cookie: manager, value: { title: 'Release ' + tag, body: 'What we shipped this week.', kind: 'new', labels: [], posts: [post] } })).result.id;
  const remove = (options, id = post) => call(origin, `${options?.base ?? team}/posts/${id}`, { cookie: manager, method: 'DELETE', ...options });
  await remove({ cookie: '', status: 401 });
  await remove({ cookie: sam, status: 403 });
  await remove({ cookie: second, base: portal, status: 404 });
  await remove({ from: 'https://unrelated.example', status: 403 });
  await remove({ status: 404 }, randomUUID());
  const foreign = sql(`SELECT id FROM posts WHERE workspace_id<>'${workspace}' LIMIT 1`);
  if (foreign) await remove({ status: 404 }, foreign);
  await remove();
  for (const id of [post, copy]) await read(id, 404);
  assert.equal(sql(`SELECT count(*) FROM comments WHERE post_id IN ('${post}','${copy}')`), '0');
  assert.equal(sql(`SELECT cardinality(post_ids) FROM releases WHERE id='${release}'`), '0');
  done('managers delete a post with everything on it');

  const elsewhere = sql(`SELECT id FROM workspaces WHERE id<>'${workspace}' LIMIT 1`);
  const email = 'leaving-' + tag + '@example.invalid', name = 'Leaving Person ' + tag;
  const id = join(email, name, elsewhere ? [workspace, elsewhere] : [workspace]);
  let cookie = (await enter(email)).cookie;
  const kept = await idea(second, 'Someone else wrote this ' + tag), own = await idea(cookie, 'They wrote this ' + tag);
  await say(cookie, `/posts/${kept}/vote`, { active: true });
  await comment(cookie, kept, 'From the leaving person.');
  await say(second, `/posts/${own}/vote`, { active: true });
  const member = async person => (await call(origin, `${team}/members?kind=customer&q=${encodeURIComponent(person)}`, { cookie: admin })).result.members[0];
  const set = async (active, options = {}) => call(origin, `${team}/members/${id}`, { cookie: admin, value: { role: 'customer', active, version: (await member(email)).version }, ...options });
  await set(false, { cookie: manager, status: 403 });
  await set(false);
  await say(cookie, `/posts/${kept}/vote`, { active: false }, { status: 401 });
  await say(cookie, '/posts', { board, title: 'Not any more', body: 'This must not be saved.', category: null, key: randomUUID() }, { status: 401 });
  assert.notEqual((await call(origin, portal + '/auth/login', { value: { email, password }, status: 401 }).catch(() => ({}))).cookie, cookie);
  assert.equal((await read(kept)).post.votes, 2);
  await set(true);
  cookie = (await enter(email)).cookie;
  await comment(cookie, kept, 'Back again.');
  done('a blocked customer cannot take part, and can be let back in');

  const erase = (value, options = {}) => call(origin, `${options.base ?? team}/members/${options.id ?? id}/erase`, { cookie: admin, value: { email, content: 'keep', ...value }, ...options });
  await erase({}, { cookie: manager, status: 403 });
  await erase({}, { cookie, base: portal, status: 404 });
  await erase({}, { from: 'https://unrelated.example', status: 403 });
  await erase({ email: other }, { status: 400 });
  await erase({}, { id: randomUUID(), status: 404 });
  await erase({ email: 'maya@lumen.example' }, { id: sql("SELECT id FROM accounts WHERE email='maya@lumen.example'"), status: 409 });
  await call(origin, `${team}/members/${id}/content`, { cookie: manager, status: 403 });
  assert.deepEqual((await call(origin, `${team}/members/${id}/content`, { cookie: admin })).result, { posts: 1, comments: 2, files: 0, votes: 2 });
  await erase({});
  const after = await read(kept), theirs = await read(own);
  assert.equal(after.post.votes, 2);
  assert.equal(theirs.post.votes, 2);
  assert.equal(theirs.post.author, 'Deleted customer');
  for (const shown of [after, theirs, (await call(origin, `${team}/posts/${kept}/voters`, { cookie: admin })).result, (await call(origin, `${team}/members?kind=all&q=${tag}`, { cookie: admin })).result]) {
    assert(!JSON.stringify(shown).includes(name) && !JSON.stringify(shown).includes(email));
  }
  assert.equal(await member('Deleted customer'), undefined);
  await say(cookie, `/posts/${kept}/vote`, { active: true }, { status: 401 });
  if (elsewhere) {
    assert.equal(sql(`SELECT name FROM accounts WHERE id='${id}'`), name);
    assert.equal(sql(`SELECT count(*) FROM memberships WHERE account_id='${id}' AND workspace_id='${elsewhere}' AND active`), '1');
  }
  assert.equal(sql(`SELECT count(*) FROM memberships WHERE account_id='${id}' AND workspace_id='${workspace}'`), '0');
  done('deleting a customer can keep their feedback without a name, and leaves other companies alone');

  const gone = 'gone-' + tag + '@example.invalid', person = join(gone, 'Gone Person');
  cookie = (await enter(gone)).cookie;
  const written = await idea(cookie, 'Written by them ' + tag);
  await say(cookie, `/posts/${kept}/vote`, { active: true });
  await comment(cookie, kept, 'Private words ' + tag);
  await say(second, `/posts/${written}/vote`, { active: true });
  assert.equal((await read(kept)).post.votes, 3);
  await erase({ email: gone, content: 'delete' }, { id: person });
  await read(written, 404);
  const left = await read(kept);
  assert.equal(left.post.votes, 2);
  assert(!JSON.stringify(left).includes('Private words'));
  assert.equal(sql(`SELECT count(*) FROM accounts WHERE id='${person}'`), '0');
  assert.equal(sql(`SELECT count(*) FROM comments WHERE body LIKE '%Private words ${tag}%'`), '0');
  done('deleting a customer can remove everything they wrote');
}
