import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
/** The team hears about new customer posts and assignments. */
export async function checkAlerts(origin, latestMail, sql, done = name => console.log('PASS ' + name)) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const people = { admin: await login('admin@lumen.example'), maya: await login('maya@lumen.example'), sam: await login('sam@lumen.example') };
  sql("UPDATE accounts SET email_verified_at=coalesce(email_verified_at,now()) WHERE email IN ('admin@lumen.example','maya@lumen.example','sam@lumen.example')");
  sql("DELETE FROM feedback_emails WHERE event='post'");
  const alex = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  const board = (await call(origin, portal, { cookie: alex })).result.boards.find(item => item.audience === 'public').id;
  // Delivery starts after the answer, so the email may arrive a moment later.
  const mailed = async (address, subject) => {
    for (let i = 0; i < 40; i++) {
      const mail = await latestMail(address);
      if (mail?.subject === subject) return mail;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.fail(`No email “${subject}” for ${address}`);
  };
  const unread = async cookie => (await call(origin, team + '/notices/unread', { cookie })).result.unread;
  const share = async () => (await call(origin, portal + '/posts', { cookie: alex, value: { board, title: 'Tell the team ' + randomUUID().slice(0, 8), body: 'The team should hear about this.', category: null, key: randomUUID() } })).result;
  const queued = (post, event) => sql(`SELECT string_agg(a.email,',' ORDER BY a.email) FROM feedback_emails e JOIN accounts a ON a.id=e.recipient_id WHERE e.post_id='${post}' AND e.event='${event}' AND a.email IN ('admin@lumen.example','maya@lumen.example','sam@lumen.example','alex@customer.example')`);
  const before = await Promise.all(Object.values(people).map(unread));
  const first = await share();
  // The customer never learns how many of the team are told.
  assert.deepEqual(Object.keys(first).sort(), ['id', 'replayed']);
  assert.deepEqual(await Promise.all(Object.values(people).map(unread)), before.map(count => count + 1));
  assert.equal(queued(first.id, 'post'), 'admin@lumen.example,maya@lumen.example');
  const mail = await mailed('maya@lumen.example', 'New feedback from a customer');
  assert(mail.text.includes(`/w/lumen/staff/post/${first.id}`));
  await call(origin, team + '/notices/unread', { status: 401 });
  await call(origin, portal + '/notices/unread', { cookie: alex, status: 404 });
  done('a new customer post reaches the whole team in the app, and admins and managers by email');

  const notice = (await call(origin, team + '/notices', { cookie: people.sam })).result.find(item => item.post_id === first.id);
  assert.equal(notice.event, 'post');
  await call(origin, `${team}/notices/${notice.id}`, { cookie: people.maya, value: {}, status: 404 });
  await call(origin, `${team}/notices/${notice.id}`, { cookie: people.sam, value: {} });
  assert.equal(await unread(people.sam), before[2]);
  const others = await unread(people.maya);
  await call(origin, team + '/notices/read', { cookie: people.sam, value: {} });
  assert.deepEqual([await unread(people.sam), await unread(people.maya)], [0, others]);
  done('reading notices changes only your own count');

  const sam = sql("SELECT id FROM accounts WHERE email='sam@lumen.example'");
  const assign = async post => {
    const { version, status } = (await call(origin, `${team}/posts/${post}?staff=1`, { cookie: people.maya })).result.post;
    return (await call(origin, `${team}/posts/${post}/triage`, { cookie: people.maya, value: { version, status, category: null, owner: sam, priority: 'normal', tags: [] } })).result;
  };
  assert(!('alertsQueued' in await assign(first.id)));
  assert.equal(queued(first.id, 'assignment'), 'sam@lumen.example');
  assert.equal(await unread(people.sam), 1);
  assert((await mailed('sam@lumen.example', 'Feedback was assigned to you')).text.includes(`/staff/post/${first.id}`));

  const setting = (cookie, enabled) => call(origin, team + '/email-preference', { cookie, value: { enabled } });
  await setting(people.sam, false); await setting(people.maya, false);
  const second = await share();
  await assign(second.id);
  assert.equal(queued(second.id, 'post'), 'admin@lumen.example');
  assert.equal(queued(second.id, 'assignment'), '');
  assert.equal(await unread(people.sam), 3);
  await setting(people.sam, true); await setting(people.maya, true);
  done('each person can turn alert emails off and keeps the bell');

  // A flood of posts fills the bell, not the inbox.
  sql(`INSERT INTO feedback_emails(workspace_id,recipient_id,post_id,actor_id,event,event_key,preference_revision,state)
    SELECT p.workspace_id,'${sam}',p.id,'${sam}','post','fill',1,'suppressed' FROM posts p JOIN workspaces w ON w.id=p.workspace_id WHERE w.slug='lumen' ORDER BY p.created_at LIMIT 20`);
  assert.equal(sql("SELECT count(DISTINCT post_id)>=20 FROM feedback_emails WHERE event='post'"), 't');
  const held = await share();
  assert.equal(queued(held.id, 'post'), '');
  assert(await unread(people.admin) > before[0]);
  sql("DELETE FROM feedback_emails WHERE event_key='fill'");
  done('many posts in an hour do not flood the team by email');
}
