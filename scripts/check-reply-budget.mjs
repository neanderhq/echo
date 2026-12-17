import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

async function postAction(origin, slug, sender, path, payload) {
  const response = await fetch(`${origin}/api/echo/${slug}${path}`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: `echo_session=${sender.token}` },
    body: JSON.stringify(payload),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

function budgetWorkspace(sql, senderCount, recipientCount) {
  const workspace = randomUUID();
  const slug = 'reply-budget-' + workspace.slice(0, 8);
  const board = randomUUID();
  const senders = Array.from({ length: senderCount }, () => ({
    id: randomUUID(),
    token: randomBytes(32).toString('base64url'),
  }));
  const recipients = Array.from({ length: recipientCount }, () => ({ id: randomUUID() }));
  sql(`INSERT INTO workspaces (id,slug,name) VALUES ('${workspace}','${slug}','Reply budget fixture');
    INSERT INTO boards (id,workspace_id,slug,name,audience)
    VALUES ('${board}','${workspace}','feedback','Feedback','public');
    INSERT INTO accounts (id,email,name,email_verified_at) VALUES ${[...senders, ...recipients]
      .map(({ id }) => `('${id}','${id}@example.test','Fixture member',now())`).join(',')};
    INSERT INTO memberships (workspace_id,account_id,role) VALUES ${[...senders, ...recipients]
      .map(({ id }) => `('${workspace}','${id}','customer')`).join(',')};
    INSERT INTO sessions (token_hash,workspace_id,account_id,expires_at) VALUES ${senders
      .map(({ id, token }) => `('${createHash('sha256').update(token).digest('hex')}','${workspace}','${id}',now()+interval '1 hour')`).join(',')};`);

  const discussion = ({ id }) => {
    const post = randomUUID();
    const parent = randomUUID();
    sql(`INSERT INTO posts (id,workspace_id,board_id,author_id,title,body)
      VALUES ('${post}','${workspace}','${board}','${id}','Discussion fixture','Feedback');
      INSERT INTO comments (id,post_id,author_id,body) VALUES ('${parent}','${post}','${id}','Parent comment');`);
    return { post, parent };
  };
  return { workspace, slug, senders, recipients, discussion };
}

const addReply = (origin, slug, sender, { post, parent }) => postAction(origin, slug, sender, `/posts/${post}/comments`, {
  body: 'Fixture reply', parent, internal: false, key: randomUUID(),
});

export function prepareLegacyReplyBudget(sql) {
  const fixture = budgetWorkspace(sql, 2, 1);
  const { workspace, discussion, senders, recipients } = fixture;
  const [former] = senders;
  for (let index = 0; index < 33; index++) {
    const pending = index >= 3;
    const { post, parent } = discussion(recipients[0]);
    const reply = randomUUID();
    sql(`INSERT INTO comments (id,post_id,author_id,parent_id,body)
      VALUES ('${reply}','${post}','${former.id}','${parent}','Legacy fixture reply');
      INSERT INTO feedback_emails (workspace_id,recipient_id,post_id,actor_id,event,event_key,comment_id,
        preference_revision,state,created_at,due_at)
      VALUES ('${workspace}','${recipients[0].id}','${post}','${former.id}','reply','${reply}','${reply}',
        1,'${pending ? 'queued' : 'suppressed'}',now()-interval '${pending ? '2 hours' : '0 hours'}',now()+interval '1 day');`);
  }
  sql(`UPDATE memberships SET role='contributor' WHERE workspace_id='${workspace}' AND account_id='${former.id}'`);
  return fixture;
}

export async function checkLegacyReplyBudget(origin, sql, { workspace, slug, senders, recipients, discussion }) {
  assert.equal(sql(`SELECT count(*) FROM feedback_emails WHERE workspace_id='${workspace}' AND customer_reply IS NULL`), '33');
  const { id, emailQueued } = await addReply(origin, slug, senders[1], discussion(recipients[0]));
  assert.ok(id);
  assert.equal(emailQueued, 0);

  const capped = await addReply(origin, slug, senders[0], discussion(recipients[0]));
  assert.match(capped.id, /^[\da-f-]{36}$/);
  assert.equal(capped.emailQueued, 0);
  assert.equal(sql(`SELECT count(*) FROM comments WHERE id='${capped.id}'`), '1');
  assert.equal(sql(`SELECT count(*) FROM feedback_emails WHERE workspace_id='${workspace}' AND state='queued'`), '30');

  sql(`UPDATE feedback_emails SET state='suppressed' WHERE id=(
    SELECT id FROM feedback_emails WHERE workspace_id='${workspace}' AND customer_reply IS NULL
      AND state='queued' ORDER BY id LIMIT 1
  )`);
  const admitted = await addReply(origin, slug, senders[0], discussion(recipients[0]));
  assert.equal(admitted.emailQueued, 1);
  assert.equal(sql(`SELECT count(*) FROM feedback_emails WHERE workspace_id='${workspace}' AND state='queued'`), '30');
}

export async function checkReplyBudget(origin, sql) {
  const { workspace, slug, senders, recipients, discussion } = budgetWorkspace(sql, 12, 20);
  const reply = (sender, thread) => addReply(origin, slug, sender, thread);
  const expectEmail = async (sender, recipient, expected) => {
    const { id, emailQueued } = await reply(sender, discussion(recipient));
    assert.ok(id);
    assert.equal(emailQueued, expected);
  };

  const [first, second, third] = senders;
  for (const recipient of recipients.slice(0, 5)) await expectEmail(first, recipient, 1);
  await expectEmail(first, recipients[5], 0);
  await expectEmail(second, recipients[0], 1);
  await expectEmail(second, recipients[0], 1);

  sql(`UPDATE memberships SET role='contributor' WHERE workspace_id='${workspace}' AND account_id='${first.id}'`);
  await expectEmail(third, recipients[0], 0);
  await expectEmail(first, recipients[6], 1);
  sql(`UPDATE memberships SET role='customer' WHERE workspace_id='${workspace}' AND account_id='${first.id}'`);
  assert.equal(sql(`SELECT count(*) FROM feedback_emails WHERE workspace_id='${workspace}' AND customer_reply`), '7');

  for (let index = 0; index < 22; index++) {
    await expectEmail(senders[2 + Math.floor(index / 4)], recipients[7 + index % 11], 1);
  }
  const boundary = await Promise.all([
    reply(senders[10], discussion(recipients[18])),
    reply(senders[11], discussion(recipients[19])),
  ]);
  assert.deepEqual(boundary.map(({ emailQueued }) => emailQueued).sort(), [0, 1]);
  for (const { id } of boundary) {
    assert.match(id, /^[\da-f-]{36}$/);
    assert.equal(sql(`SELECT count(*) FROM comments WHERE id='${id}'`), '1');
  }
  await expectEmail(senders[11], recipients[18], 0);
  assert.equal(sql(`SELECT count(*) FROM feedback_emails WHERE workspace_id='${workspace}' AND customer_reply`), '30');

  // Move only this test workspace's prior jobs outside the hourly window.
  sql(`UPDATE feedback_emails SET created_at=now()-interval '2 hours' WHERE workspace_id='${workspace}';
    UPDATE memberships SET role='manager' WHERE workspace_id='${workspace}' AND account_id='${senders[9].id}';`);
  const source = discussion(recipients[0]);
  const target = discussion(recipients[0]);
  const changeMerge = (action, version) => postAction(origin, slug, senders[9], `/posts/${source.post}/${action}`, {
    target: target.post, version, targetVersion: version,
  });
  await changeMerge('merge', 1);
  assert.equal((await reply(first, { post: target.post, parent: source.parent })).emailQueued, 1);
  await changeMerge('unmerge', 2);
  assert.equal((await reply(second, source)).emailQueued, 0);
  assert.equal((await reply(second, target)).emailQueued, 1);
}
