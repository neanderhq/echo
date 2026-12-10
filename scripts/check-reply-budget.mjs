import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

export async function checkReplyBudget(origin, sql) {
  const workspace = randomUUID();
  const slug = 'reply-budget-' + workspace.slice(0, 8);
  const board = randomUUID();
  const senders = Array.from({ length: 12 }, () => ({
    id: randomUUID(),
    token: randomBytes(32).toString('base64url'),
  }));
  const recipients = Array.from({ length: 20 }, () => ({ id: randomUUID() }));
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
  const reply = async (sender, { post, parent }) => {
    const response = await fetch(`${origin}/api/echo/${slug}/posts/${post}/comments`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: `echo_session=${sender.token}` },
      body: JSON.stringify({ body: 'Fixture reply', parent, internal: false, key: randomUUID() }),
    });
    assert.equal(response.status, 200, 'the authenticated comment was accepted');
    return response.json();
  };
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
}
