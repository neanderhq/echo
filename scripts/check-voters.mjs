import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
/** Votes the team adds for customers, and the list of who voted. */
export async function checkVoters(origin, latest, sql, done = name => console.log('PASS ' + name)) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const admin = await login('admin@lumen.example'), manager = await login('maya@lumen.example'), sam = await login('sam@lumen.example');
  const alex = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  const alexId = sql("SELECT id FROM accounts WHERE email='alex@customer.example'");
  const board = sql("SELECT b.id FROM boards b JOIN workspaces w ON w.id=b.workspace_id WHERE w.slug='lumen' AND b.audience='public' LIMIT 1");
  const make = async title => (await call(origin, team + '/posts', { cookie: admin, value: { title: title + ' ' + randomUUID().slice(0, 6), body: 'Something several customers asked for in calls.', board, category: null, key: randomUUID() } })).result.id;
  const post = await make('Votes for customers'), voters = `${team}/posts/${post}/voters`;
  const votes = async id => (await call(origin, portal + '/posts/' + (id ?? post))).result.post.votes;
  const add = (value, options = {}) => call(origin, options.url ?? voters, { value, cookie: sam, ...options });
  const list = async (url = voters) => (await call(origin, url, { cookie: sam })).result;
  const emails = () => Number(sql('SELECT count(*) FROM feedback_emails')) ;
  const start = await votes();

  // Only the team, only from the app, only in its own workspace.
  await add({ email: 'new@client.example', name: 'New' }, { cookie: '', status: 401 });
  await add({ email: 'new@client.example', name: 'New' }, { from: 'https://unrelated.example', status: 403 });
  sql(`INSERT INTO sessions(token_hash,workspace_id,account_id,expires_at) SELECT encode(sha256('${'c'.repeat(43)}'),'hex'),workspace_id,account_id,now()+interval '1 hour' FROM memberships WHERE account_id='${alexId}'`);
  const asStaff = 'echo_session=' + 'c'.repeat(43);
  await add({ email: 'new@client.example', name: 'New' }, { cookie: asStaff, status: 403 });
  await call(origin, voters, { cookie: asStaff, status: 403 });
  await call(origin, voters, { cookie: alex, status: 401 });
  await call(origin, voters, { status: 401 });
  await call(origin, `${portal}/posts/${post}/voters`, { cookie: alex, status: 404 });
  await add({ email: 'new@client.example', name: 'New' }, { url: `/api/echo/northstar/posts/${post}/voters`, status: 401 });
  await call(origin, voters + '?format=csv', { cookie: sam, status: 403 });
  assert.equal(await votes(), start);
  done('only the team adds votes and sees who voted');

  // A new customer needs a name, counts once and hears nothing.
  const queued = emails();
  await add({ email: 'Priya@Client.example' }, { status: 422 });
  assert.equal(sql("SELECT count(*) FROM accounts WHERE email LIKE '%priya@client.example'"), '0');
  assert.equal((await add({ email: 'Priya@Client.example', name: 'Priya Shah', note: '=1+1 asked in a call' })).result.name, 'Priya Shah');
  await add({ email: 'priya@client.example' }, { status: 409 });
  await Promise.allSettled(Array.from({ length: 4 }, () => fetch(origin + voters, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: sam }, body: JSON.stringify({ email: 'race@client.example', name: 'Race' }) })));
  assert.equal(await votes(), start + 2);
  await add({ email: 'admin@lumen.example' }, { status: 409 });
  await add({ email: 'alex@customer.example' });
  const row = (await list()).voters.find(item => item.id === alexId);
  assert.equal(row.email, 'alex@customer.example');
  assert(row.added_by && row.voted_at);
  assert.equal((await list()).voters.find(item => item.name === 'Priya Shah').email, 'priya@client.example');
  assert(!(await latest('priya@client.example')) && emails() === queued, 'A silent vote must send nothing');
  const shown = JSON.stringify((await call(origin, portal + '/posts/' + post, { cookie: alex })).result);
  assert(!/asked in a call|added_by|priya/i.test(shown));
  assert.equal(JSON.parse(shown).post.voted, true);
  done('one silent vote per person, for new and existing customers');

  // The file opens in a spreadsheet, so nothing in it may run.
  const file = await fetch(origin + voters + '?format=csv', { headers: { Cookie: manager } }), text = await file.text();
  assert.match(file.headers.get('content-type'), /text\/csv/);
  assert(text.includes(`"'=1+1 asked in a call"`) && text.includes('"priya@client.example"') && text.split('\r\n').length === (await list()).total + 2);
  done('the voter file lists everyone and is safe to open');

  // The search covers everyone, reads addresses as people know them, and skips capitals and accents.
  await add({ email: 'zoe.long@client.example', name: 'Zoë Ångström' });
  const search = q => list(voters + '?' + new URLSearchParams({ q }));
  for (const q of ['zoe angstrom', 'ZOË', 'Long@Client']) assert.deepEqual((await search(q)).voters.map(item => item.name), ['Zoë Ångström'], q);
  const nobody = await search('nobody at all');
  assert.deepEqual([nobody.total, nobody.voters.length, nobody.all], [0, 0, (await list()).total]);
  assert.equal((await search('%')).total, 0);
  await call(origin, voters + '?q=zoe', { cookie: alex, status: 401 });
  assert((await (await fetch(origin + voters + '?format=csv&q=zoe', { headers: { Cookie: manager } })).text()).includes('priya@client.example'), 'The file always holds everyone');
  done('the team finds a voter by name or email');

  // Silent now means silent later. A vote of their own changes that.
  const status = async next => {
    const { post: current } = (await call(origin, `${team}/posts/${post}?staff=1`, { cookie: admin })).result;
    return (await call(origin, `${team}/posts/${post}/triage`, { cookie: admin, value: { version: current.version, status: next, category: null, owner: null, priority: current.priority, tags: [], notifyCustomers: true } })).result;
  };
  sql(`UPDATE accounts SET email_verified_at=now() WHERE id='${alexId}'`);
  const alexJobs = () => Number(sql(`SELECT count(*) FROM feedback_emails WHERE post_id='${post}' AND recipient_id='${alexId}'`));
  await status('planned');
  assert.equal(alexJobs(), 0);
  await call(origin, `${portal}/posts/${post}/vote`, { cookie: alex, value: { active: true } });
  assert.equal((await list()).voters.find(item => item.id === alexId).added_by, null);
  await status('progress');
  assert.equal(alexJobs(), 1);
  await call(origin, `${voters}/${alexId}`, { cookie: admin, method: 'DELETE', status: 404 });
  done('a silent vote stays silent until the customer votes');

  // Telling the customer is a choice.
  sql('DELETE FROM onboarding_attempts');
  assert.equal((await add({ email: 'told@client.example', name: 'Told', notify: true })).result.emailed, true);
  const mail = await latest('told@client.example');
  assert(mail.text.includes('/w/lumen/post/' + post) && !/Neander/.test(mail.text + mail.html));
  const hidden = sql("SELECT p.id FROM posts p JOIN boards b ON b.id=p.board_id JOIN workspaces w ON w.id=b.workspace_id WHERE w.slug='lumen' AND b.audience<>'public' AND NOT p.archived AND p.merged_into IS NULL LIMIT 1");
  await add({ email: 'told@client.example', notify: true }, { url: `${team}/posts/${hidden}/voters`, status: 409 });
  done('an email goes out only when asked, and never about a hidden board');

  // Taking it back: by the person who added it or a manager.
  const priya = (await list()).voters.find(item => item.name === 'Priya Shah').id;
  const byAdmin = (await add({ email: 'boss@client.example', name: 'Boss' }, { cookie: admin }), (await list()).voters.find(item => item.name === 'Boss').id);
  const before = await votes();
  await call(origin, `${voters}/${byAdmin}`, { cookie: alex, method: 'DELETE', status: 401 });
  if (sql("SELECT m.role FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE a.email='sam@lumen.example'") === 'contributor') await call(origin, `${voters}/${byAdmin}`, { cookie: sam, method: 'DELETE', status: 403 });
  await call(origin, `${voters}/${priya}`, { cookie: sam, method: 'DELETE' });
  await call(origin, `${voters}/${byAdmin}`, { cookie: manager, method: 'DELETE' });
  await call(origin, `${voters}/${priya}`, { cookie: sam, method: 'DELETE', status: 404 });
  assert.equal(await votes(), before - 2);
  const activity = (await call(origin, team + '/activity', { cookie: admin })).result.activity.map(entry => entry.action);
  assert(activity.includes('Added a vote for a customer') && activity.includes('Removed a vote added for a customer'));
  done('a vote is recorded and can be taken back');

  // Duplicates joined together still count one person once.
  const source = await make('Same idea twice'), target = await make('The idea to keep');
  const at = id => `${team}/posts/${id}/voters`;
  await add({ email: 'twice@client.example', name: 'Twice' }, { url: at(source) });
  const version = async id => (await call(origin, `${team}/posts/${id}?staff=1`, { cookie: admin })).result.post.version;
  await call(origin, `${team}/posts/${source}/merge`, { cookie: admin, value: { version: await version(source), target, targetVersion: await version(target) } });
  const joined = await votes(target);
  await add({ email: 'twice@client.example' }, { url: at(target), status: 409 });
  await add({ email: 'later@client.example', name: 'Later' }, { url: at(target) });
  assert.equal(await votes(target), joined + 1);
  for (const person of (await list(at(target))).voters.filter(item => ['Twice', 'Later'].includes(item.name))) await call(origin, `${at(target)}/${person.id}`, { cookie: sam, method: 'DELETE' });
  assert.equal(await votes(target), joined - 1);
  done('merged posts count and release each person once');
}
