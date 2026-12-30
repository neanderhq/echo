import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
/** Team filters, and correcting or moving a post. */
export async function checkInbox(origin, sql, done = name => console.log('PASS ' + name)) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const admin = await login('admin@lumen.example'), manager = await login('maya@lumen.example'), sam = await login('sam@lumen.example');
  const alex = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  const { boards } = (await call(origin, team, { cookie: admin })).result;
  const open = boards.filter(board => board.audience === 'public'), hidden = boards.find(board => board.audience === 'staff');
  const make = async (title, board = open[0].id) => (await call(origin, portal + '/posts', { cookie: alex, value: { title, body: 'Something several people asked for.', board, category: null, key: randomUUID() } })).result.id;
  const read = async id => (await call(origin, `${team}/posts/${id}?staff=1`, { cookie: admin })).result.post;
  const post = await make('Filter this idea'), maya = sql("SELECT id FROM accounts WHERE email='maya@lumen.example'");
  await call(origin, `${team}/posts/${post}/triage`, { cookie: manager, value: { version: 1, status: 'open', category: null, owner: maya, priority: 'high', tags: ['Round 7'] } });
  const find = async (filters, options = {}) => (await call(origin, `${options.base ?? team}/posts?${new URLSearchParams({ staff: '1', ...filters })}`, { cookie: sam, ...options })).result.posts?.map(item => item.id);
  assert.deepEqual(await find({ owner: maya, priority: 'high', tag: 'Round 7' }), [post]);
  assert(!(await find({ tag: 'Round 7', owner: 'none' })).length && !(await find({ tag: 'Round 7', priority: 'low' })).length);
  const kept = (await call(origin, `${team}/posts/${post}?staff=1`, { cookie: sam })).result.post.status, other = kept === 'closed' ? 'open' : 'closed';
  assert((await find({ status: other + ',' + kept, owner: maya, tag: 'Round 7' })).includes(post) && !(await find({ status: other, owner: maya, tag: 'Round 7' })).length);
  assert((await call(origin, team + '/tags', { cookie: sam })).result.includes('Round 7'));
  for (const filters of [{ owner: maya }, { tag: 'Round 7' }, { priority: 'high' }]) {
    await call(origin, `${portal}/posts?${new URLSearchParams(filters)}`, { cookie: alex, status: 400 });
  }
  await call(origin, `${portal}/tags`, { cookie: alex, status: 404 });
  done('the team filters by owner, tag and priority, and customers cannot');

  const { version } = await read(post);
  const change = { version, title: 'A clearer title', body: 'The same request, written more clearly.', board: open[0].id, category: null };
  const edit = (value, options = {}) => call(origin, `${options.base ?? team}/posts/${post}/edit`, { cookie: manager, value: { ...change, ...value }, ...options });
  await edit({}, { cookie: '', status: 401 });
  await edit({}, { cookie: sam, status: 403 });
  await edit({}, { cookie: alex, base: portal, status: 404 });
  await edit({}, { from: 'https://unrelated.example', status: 403 });
  await edit({ title: 'No' }, { status: 400 });
  await edit({ version: version + 1 }, { status: 409 });
  await edit({ board: randomUUID() }, { status: 404 });
  const foreign = sql("SELECT b.id FROM boards b JOIN workspaces w ON w.id=b.workspace_id WHERE w.slug<>'lumen' LIMIT 1");
  if (foreign) await edit({ board: foreign }, { status: 404 });
  const sent = () => sql('SELECT count(*) FROM feedback_emails'), before = sent();
  await edit({});
  assert.equal((await call(origin, `${portal}/posts/${post}`)).result.post.title, 'A clearer title');

  // Moving keeps everything. People without access to the new board lose sight of it.
  const copy = await make('The same idea again');
  await call(origin, `${team}/posts/${copy}/merge`, { cookie: manager, value: { version: 1, target: post, targetVersion: version + 1 } });
  await call(origin, `${portal}/posts/${post}/comments`, { cookie: alex, value: { body: 'Still useful for us.', parent: null, internal: false, key: randomUUID() } });
  const full = await read(post);
  await edit({ version: full.version, board: hidden.id });
  const moved = await read(post);
  assert.deepEqual([moved.board_id, moved.votes, moved.comments], [hidden.id, full.votes, full.comments]);
  for (const id of [post, copy]) await call(origin, `${portal}/posts/${id}`, { cookie: alex, status: 404 });
  assert(!JSON.stringify((await call(origin, portal + '/notices', { cookie: alex })).result).includes(post));
  await edit({ version: moved.version, board: open[0].id });
  await call(origin, `${portal}/posts/${post}`, { cookie: alex });
  assert.equal(sent(), before);
  const actions = JSON.stringify((await call(origin, team + '/activity', { cookie: manager })).result);
  assert(actions.includes('Moved feedback to ' + hidden.name) && actions.includes('Edited feedback'));
  done('a post keeps its votes and comments when it is corrected or moved');
}
