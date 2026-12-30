import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
/** Ordering and archiving boards, and renaming and removing categories. */
export async function checkBoards(origin, sql, done = name => console.log('PASS ' + name)) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const admin = await login('admin@lumen.example'), manager = await login('maya@lumen.example');
  const alex = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  const post = (path, value, options = {}) => call(origin, (options.base ?? team) + path, { cookie: admin, value, ...options });
  const list = async (base = team, cookie = admin) => (await call(origin, base, { cookie })).result.boards;
  const slug = 'round-' + randomUUID().slice(0, 8);
  const { id } = (await post('/boards', { name: 'Seasonal ' + slug, slug, description: '', audience: 'public' })).result;
  const find = async () => (await list()).find(board => board.id === id);
  assert.equal((await list()).filter(board => !board.archived).at(-1).id, id);

  const ids = (await list()).filter(board => !board.archived).map(board => board.id), turned = [id, ...ids.filter(item => item !== id)];
  await post('/boards/order', { boards: turned }, { cookie: manager, status: 403 });
  await post('/boards/order', { boards: turned }, { cookie: alex, base: portal, status: 404 });
  await post('/boards/order', { boards: turned.slice(1) }, { status: 409 });
  await post('/boards/order', { boards: [id, ...turned.slice(1, -1), id] }, { status: 409 });
  const foreign = sql("SELECT b.id FROM boards b JOIN workspaces w ON w.id=b.workspace_id WHERE w.slug<>'lumen' LIMIT 1");
  if (foreign) await post('/boards/order', { boards: [foreign, ...turned.slice(1)] }, { status: 409 });
  await post('/boards/order', { boards: turned });
  assert.deepEqual((await list()).filter(board => !board.archived).map(board => board.id), turned);
  assert.equal((await list(portal, alex))[0].id, id);
  done('admins order the boards and customers see that order');

  const add = async name => post(`/boards/${id}/categories`, { name, version: (await find()).version });
  await add('First'); await add('Second');
  const category = async name => (await find()).categories.find(item => item.name === name);
  const first = await category('First'), second = await category('Second');
  const write = category => call(origin, portal + '/posts', { cookie: alex, value: { board: id, title: 'Something for the season', body: 'A request on a board that will move.', category, key: randomUUID() } });
  const idea = (await write(first.id)).result.id, other = (await write(second.id)).result.id;
  const read = async post => (await call(origin, `${team}/posts/${post}?staff=1`, { cookie: admin })).result.post;
  const change = async (target, value, options) => post(`/boards/${id}/categories/${target}`, { version: (await find()).version, ...value }, options);
  await change(first.id, { name: 'Renamed' }, { cookie: manager, status: 403 });
  await change(first.id, { name: 'second' }, { status: 409 });
  await change(first.id, { name: 'Renamed', version: 1 }, { status: 409 });
  await change(randomUUID(), { name: 'Renamed' }, { status: 404 });
  await change(first.id, { name: 'Renamed' });
  assert.equal((await read(idea)).category, 'Renamed');
  assert.equal((await category('Renamed')).posts, 1);
  assert(!('posts' in (await list(portal, alex))[0].categories[0]));
  await change(first.id, { remove: true, moveTo: first.id }, { status: 400 });
  await change(first.id, { remove: true, moveTo: randomUUID() }, { status: 400 });
  await change(first.id, { remove: true, moveTo: second.id });
  assert.equal((await read(idea)).category, 'Second');
  await change(second.id, { remove: true, moveTo: null });
  assert.deepEqual([(await read(idea)).category, (await read(other)).category], [null, null]);
  done('categories are renamed and removed without losing a post');

  const archive = async (archived, options) => post(`/boards/${id}/archive`, { archived, version: (await find()).version }, options);
  await archive(true, { cookie: manager, status: 403 });
  await archive(true, { cookie: alex, base: portal, status: 404 });
  await archive(true);
  assert(!(await list(portal, alex)).some(board => board.id === id));
  await call(origin, `${portal}/posts/${idea}`, { cookie: alex, status: 404 });
  await call(origin, `${portal}/posts/${idea}/vote`, { cookie: alex, value: { active: true }, status: 404 });
  assert.equal((await write(null).catch(error => error)).result?.id, undefined);
  const found = async archived => (await call(origin, `${team}/posts?staff=1&board=${id}&archived=${archived}`, { cookie: manager })).result.posts.map(item => item.id);
  assert.deepEqual([(await found('0')).length, (await found('1')).length], [0, 2]);
  const kept = await read(idea);
  assert(kept.archived && kept.board_archived);
  await post(`/posts/${idea}/archive`, { archived: false, version: kept.version }, { status: 409 });
  await post('/posts', { board: id, title: 'Too late for this', body: 'The board is already put away.', category: null, key: randomUUID() }, { status: 409 });
  await archive(false);
  assert.equal((await call(origin, `${portal}/posts/${idea}`, { cookie: alex })).result.post.votes, kept.votes);
  done('an archived board is closed to customers and comes back complete');
}
