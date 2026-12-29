import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const reader = new URL('../lib/echo/feedback-read.ts',import.meta.url).href;
const dbModule = new URL('./db.ts',reader).href;
const hooks = registerHooks({
  resolve(specifier,context,next) {
    if(context.parentURL===reader && (specifier==='./db' || specifier==='./model')) specifier+='.ts';
    return next(specifier,context);
  },
  load(url,context,next) {
    if(url===dbModule) return {format:'module',shortCircuit:true,
      source:stripTypeScriptTypes(readFileSync(new URL(url),'utf8'),{mode:'transform'})};
    return next(url,context);
  },
});
const {detail}=await import(reader);
hooks.deregister();

test('anonymous merged feedback is paged in thread order with current board access',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`
    CREATE TABLE boards(id, workspace_id, audience, archived DEFAULT 0);
    CREATE TABLE board_grants(board_id, account_id);
    CREATE TABLE posts(id, board_id, author_id, category_id, archived, merged_into, version, status, owner_id);
    CREATE TABLE accounts(id, name);
    CREATE TABLE comments(id, post_id, author_id, body, parent_id, created_at, edited_at, version, internal, removed_at);
    CREATE TABLE attachments(id, post_id, name, mime, author_id, bytes);
  `);
  const workspace=randomUUID(), board=randomUUID(), author=randomUUID();
  const [canonical,...duplicates]=Array.from({length:3},()=>randomUUID());
  const posts=[canonical,...duplicates];
  db.prepare("INSERT INTO boards(id,workspace_id,audience) VALUES (?,?,'public')").run(board,workspace);
  db.prepare("INSERT INTO accounts VALUES (?,'Casey')").run(author);
  for(const id of posts) db.prepare("INSERT INTO posts VALUES (?,?,?,NULL,0,?,1,'open',NULL)")
    .run(id,board,author,id===canonical?null:canonical);
  const comment=db.prepare('INSERT INTO comments VALUES (?,?,?,?,?,?,NULL,1,?,NULL)');
  const addComment=(post,body,parent,created,internal=0)=>{
    const id=randomUUID();
    comment.run(id,post,author,body,parent,created,internal);
    return id;
  };
  const parent=addComment(duplicates[0],'Release discussion',null,0);
  const body='☁️ '.repeat(800).trim();
  const replies=Array.from({length:14},(_,i)=>addComment(duplicates[0],body,parent,i+2));
  const topics=Array.from({length:10},(_,i)=>addComment(posts[i%3],`Feedback ${i}`,null,i+1));
  const note=addComment(duplicates[1],'Internal planning note',null,1,1);
  const file=db.prepare("INSERT INTO attachments VALUES (?,?,?,'text/plain',?,?)");
  const files=Array.from({length:21},(_,i)=>{
    const id=randomUUID();
    file.run(id,posts[i%3],`document-${String(i).padStart(2,'0')}.txt`,author,Buffer.from('Example'));
    return id;
  });
  const ctx={workspace:{id:workspace},viewer:null,db:{query(sql,args){
    // The unrelated post summary uses PostgreSQL lateral aggregates.
    if(sql.includes('CROSS JOIN LATERAL')) return {rows:[{id:canonical}]};
    const bindings=Object.fromEntries(args.map((value,i)=>['$'+(i+1),typeof value==='boolean'?Number(value):value]));
    const rows=db.prepare(sql.replace(/::(?:boolean|uuid)\b/g,'')).all(bindings);
    if(sql.includes('WITH visible_comments'))assert(rows.length<=13);
    if(sql.includes('WITH visible_files'))assert(rows.length<=9);
    return {rows};
  }}};
  const first=await detail(ctx,canonical,false);
  assert.equal(first.post.id,canonical);
  assert(first.discussion.length>0 && first.discussion.length<12);
  assert.equal(first.attachments.length,8);
  assert(first.discussionAfter && first.attachmentsAfter);
  const discussion=[], attachments=[];
  for(let page=first;;) {
    assert(Buffer.byteLength(JSON.stringify(page.discussion))<=48*1024);
    assert(Buffer.byteLength(JSON.stringify(page.attachments))<=16*1024);
    assert(page.discussion.length<=12 && page.attachments.length<=8);
    discussion.push(...page.discussion.map(row=>row.id));
    attachments.push(...page.attachments.map(row=>row.id));
    const cursors=new URLSearchParams();
    if(page.discussionAfter)cursors.set('discussionAfter',page.discussionAfter);
    if(page.attachmentsAfter)cursors.set('attachmentsAfter',page.attachmentsAfter);
    if(!cursors.size)break;
    assert(discussion.length<=25 && attachments.length<=21);
    page=await detail(ctx,canonical,false,cursors);
  }
  assert.deepEqual(discussion,[parent,...replies,...topics]);
  assert(!discussion.includes(note));
  assert.deepEqual(attachments,files);

  db.prepare('DELETE FROM attachments WHERE id=?').run(first.attachmentsAfter);
  await assert.rejects(detail(ctx,canonical,false,new URLSearchParams({attachmentsAfter:first.attachmentsAfter})),{status:409});
  const reopened=await detail(ctx,canonical,false);
  const nextFiles=await detail(ctx,canonical,false,new URLSearchParams({attachmentsAfter:reopened.attachmentsAfter}));
  assert.equal(nextFiles.attachments[0].id,files[9]);
  assert(!reopened.attachments.some(row=>row.id===first.attachmentsAfter));

  db.prepare('UPDATE posts SET merged_into=NULL WHERE id=?').run(duplicates[0]);
  await assert.rejects(detail(ctx,canonical,false,new URLSearchParams({discussionAfter:first.discussionAfter})),{status:409});
  assert((await detail(ctx,canonical,false)).discussion.every(row=>row.post_id!==duplicates[0]));

  db.prepare("UPDATE boards SET audience='staff' WHERE id=?").run(board);
  for(const key of ['discussionAfter','attachmentsAfter']) {
    await assert.rejects(detail(ctx,canonical,false,new URLSearchParams({[key]:first[key]})),{status:404});
  }
});
