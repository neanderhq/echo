import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const echo = new URL('../lib/echo/', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(echo) && /^\.\/[\w-]+$/.test(specifier)) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
const { comment } = await import('../lib/echo/feedback-write.ts').finally(() => hooks.deregister());

test('customer reply email is coalesced and budgeted per workspace while discussion continues', async () => {
  using database = new DatabaseSync(':memory:');
  database.function('gen_random_uuid', () => randomUUID());
  database.function('statement_timestamp', () => 7200);
  database.function('now', () => 7200);
  database.exec(`
    CREATE TABLE boards (id, workspace_id, audience, archived DEFAULT 0);
    CREATE TABLE board_grants (board_id, account_id);
    CREATE TABLE posts (id, workspace_id, board_id, author_id, category_id, archived DEFAULT 0,
      merged_into, version, status, owner_id, title);
    CREATE TABLE accounts (id, email, email_verified_at);
    CREATE TABLE memberships (workspace_id, account_id, role, active, feedback_email_enabled, feedback_email_revision);
    CREATE TABLE votes (post_id, account_id);
    CREATE TABLE merge_ballots (post_id, account_id, voted);
    CREATE TABLE customer_votes (post_id, account_id, notify);
    CREATE TABLE follows (post_id, account_id);
    CREATE TABLE comments (id DEFAULT (gen_random_uuid()), post_id, author_id, parent_id, body, internal, removed_at, created_at DEFAULT 7200,
      request_key, request_fingerprint);
    CREATE TABLE notifications (id DEFAULT (gen_random_uuid()), workspace_id, account_id, post_id, event, created_at, read_at);
    CREATE TABLE feedback_emails (workspace_id, recipient_id, post_id, actor_id, event, event_key, comment_id,
      status, preference_revision, customer_reply, created_at, UNIQUE(post_id,event,event_key,recipient_id));
  `);
  // Run the write queries against an isolated fixture, adapting PostgreSQL's cast and interval syntax.
  const db = {
    async query(sql, values) {
      const statement = database.prepare(sql.replaceAll('::boolean', '').replaceAll('::int', '').replace("interval '1 hour'", '3600'));
      const params = Object.fromEntries([...new Set(sql.match(/\$\d+/g))].map(key => {
        const value = values[Number(key.slice(1)) - 1];
        return [key, typeof value === 'boolean' ? Number(value) : value];
      }));
      if (statement.columns().length) {
        const rows = statement.all(params);
        for (const row of rows) {
          if (Object.hasOwn(row, 'internal')) row.internal = Boolean(row.internal);
        }
        return { rows };
      }
      return { rows: [], rowCount: statement.run(params).changes };
    },
  };

  const viewer = { id: randomUUID(), name: 'Avery', role: 'customer' };
  const recipient = randomUUID();
  const addAccount = database.prepare('INSERT INTO accounts VALUES (?, ?, 1)');
  addAccount.run(viewer.id, 'avery@example.test');
  addAccount.run(recipient, 'blair@example.test');
  const addWorkspace = () => {
    const id = randomUUID(), board = randomUUID();
    database.prepare("INSERT INTO boards(id,workspace_id,audience) VALUES (?, ?, 'public')").run(board, id);
    const addMember = database.prepare("INSERT INTO memberships VALUES (?, ?, 'customer', 1, 1, 1)");
    addMember.run(id, viewer.id);
    addMember.run(id, recipient);
    return { ctx: { db, workspace: { id }, viewer }, board };
  };
  const addDiscussion = ({ ctx, board }) => {
    const post = randomUUID(), parent = randomUUID();
    database.prepare('INSERT INTO posts (id,workspace_id,board_id,author_id,title) VALUES (?,?,?,?,?)')
      .run(post, ctx.workspace.id, board, recipient, 'Feedback discussion');
    database.prepare('INSERT INTO follows VALUES (?,?)').run(post, recipient);
    database.prepare('INSERT INTO comments (id,post_id,author_id,body,internal) VALUES (?,?,?,?,0)')
      .run(parent, post, recipient, 'Initial comment');
    return { post, parent };
  };
  const reply = ({ ctx }, { post, parent }, body) => comment(ctx, post, undefined, {
    parent, body, internal: false, key: randomUUID(),
  });

  const primary = addWorkspace(), other = addWorkspace();
  const first = addDiscussion(primary);
  assert.equal((await reply(primary, first, 'First reply')).emailQueued, 1);
  const unread = database.prepare("SELECT id FROM notifications WHERE post_id=? AND event='comment' AND read_at IS NULL");
  const initialNotice = unread.get(first.post).id;
  assert.equal((await reply(primary, first, 'Follow-up reply')).emailQueued, 0);
  assert.equal(unread.all(first.post).length, 1);
  assert.notEqual(unread.get(first.post).id, initialNotice);
  for (const expected of [1, 1, 0]) {
    assert.equal((await reply(primary, addDiscussion(primary), 'Reply in another discussion')).emailQueued, expected);
  }
  assert.equal((await reply(other, addDiscussion(other), 'Reply in another workspace')).emailQueued, 1);
  for (const [fixture, emails, replies, discussions] of [[primary, 3, 5, 4], [other, 1, 1, 1]]) {
    const id = fixture.ctx.workspace.id;
    assert.equal(database.prepare('SELECT count(*) AS total FROM feedback_emails WHERE workspace_id=?').get(id).total, emails);
    assert.equal(database.prepare(`SELECT count(*) AS total FROM comments c JOIN posts p ON p.id=c.post_id
      WHERE p.workspace_id=? AND c.author_id=? AND c.parent_id IS NOT NULL`).get(id, viewer.id).total, replies);
    assert.equal(database.prepare(`SELECT count(*) AS total FROM notifications
      WHERE workspace_id=? AND account_id=? AND event='comment' AND read_at IS NULL`).get(id, recipient).total, discussions);
  }
});
