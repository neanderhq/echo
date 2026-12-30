import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const hooks=registerHooks({
  resolve(specifier, context, nextResolve) {
    if(context.parentURL?.includes('/lib/echo/') && specifier.startsWith('./') && !extname(specifier)) {
      return nextResolve(specifier+'.ts',context);
    }
    return nextResolve(specifier,context);
  },
});
const { context }=await import('../lib/echo/auth.ts');
const { transaction,Problem }=await import('../lib/echo/db.ts');
const { upload,file }=await import('../lib/echo/feedback-write.ts');
hooks.deregister();

test('concurrent attachment uploads respect workspace and uploader byte limits', async t=>{
  const db=new DatabaseSync(':memory:');
  const locks=new Map();
  const viewer={id:randomUUID(),name:'Fixture uploader',role:'customer'};
  db.function('attachment_id',()=>randomUUID());
  db.function('octet_length',value=>typeof value==='number'?value:value.byteLength);
  db.exec(`
    CREATE TABLE workspaces(id TEXT PRIMARY KEY, slug TEXT, name TEXT);
    CREATE TABLE boards(id TEXT PRIMARY KEY, workspace_id TEXT, audience TEXT, archived DEFAULT 0);
    CREATE TABLE board_grants(board_id TEXT, account_id TEXT);
    CREATE TABLE posts(id TEXT PRIMARY KEY, workspace_id TEXT, board_id TEXT, author_id TEXT,
      category_id TEXT, archived INTEGER, merged_into TEXT, version INTEGER, status TEXT, owner_id TEXT);
    CREATE TABLE attachments(id TEXT PRIMARY KEY DEFAULT (attachment_id()),
      post_id TEXT, author_id TEXT, name TEXT, mime TEXT, bytes BLOB);
  `);
  const previousUrl=process.env.DATABASE_URL;
  process.env.DATABASE_URL='postgresql:///echo_test';
  t.after(()=>{
    if(previousUrl===undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL=previousUrl;
    delete globalThis.echoDatabase;
    db.close();
  });
  globalThis.echoDatabase={
    async connect() {
      let unlock;
      return {
        release() {},
        async query(sql, args=[]) {
          if(sql==='BEGIN') return {rows:[]};
          if(sql==='COMMIT' || sql==='ROLLBACK') {
            unlock?.();
            return {rows:[]};
          }
          if(sql.endsWith(' FOR UPDATE')) {
            // Model the workspace row lock until the production transaction ends.
            const previous=locks.get(args[0]);
            locks.set(args[0],new Promise(resolve=>{unlock=resolve;}));
            await previous;
            sql=sql.slice(0,-' FOR UPDATE'.length);
          }
          if(sql.includes('FROM sessions s')) return {rows:[viewer]};
          const params=Object.fromEntries(args.map((value,index)=>[
            '$'+(index+1),typeof value==='boolean'?Number(value):value,
          ]));
          return {rows:db.prepare(sql.replace(/::(?:int|boolean)\b/g,'')).all(params)};
        },
      };
    },
  };

  function workspace(slug) {
    db.prepare('INSERT INTO workspaces VALUES (?,?,?)').run(slug,slug,slug);
    db.prepare("INSERT INTO boards(id,workspace_id,audience) VALUES (?,?,'public')").run(slug,slug);
    return (archived=0)=>{
      const id=randomUUID();
      db.prepare("INSERT INTO posts VALUES (?,?,?,?,NULL,?,NULL,1,'open',NULL)").run(id,slug,slug,viewer.id,archived);
      return id;
    };
  }
  const alpha=workspace('alpha'), beta=workspace('beta');
  const mib=1024*1024;
  function seed(post, uploader, totalBytes) {
    const insert=db.prepare('INSERT INTO attachments(post_id,author_id,bytes) VALUES (?,?,?)');
    for(let remaining=totalBytes;remaining>0;remaining-=2*mib) {
      insert.run(post,uploader,Math.min(remaining,2*mib));
    }
  }
  seed(alpha(1),viewer.id,16*mib-1);
  for(let i=0;i<8;i++) seed(beta(1),randomUUID(),16*mib-(i===0?1:0));

  const request=new Request('http://localhost',{headers:{cookie:'echo_session='+'a'.repeat(43)}});
  const write=(slug, action)=>transaction(true,async client=>action(await context(client,slug,request,true)));
  const add=(slug, id, text='a')=>write(slug,ctx=>upload(ctx,id,{
    name:'sample.txt',mime:'text/plain',data:Buffer.from(text).toString('base64'),
  }));
  async function fillLastByte(slug, posts, message) {
    const results=await Promise.allSettled(posts.map(id=>add(slug,id)));
    const saved=results.filter(result=>result.status==='fulfilled');
    const rejected=results.filter(result=>result.status==='rejected');
    assert.equal(saved.length,1,rejected.map(result=>String(result.reason)).join("\n"));
    assert.equal(rejected.length,1);
    assert(rejected[0].reason instanceof Problem);
    assert.equal(rejected[0].reason.status,409);
    assert.match(rejected[0].reason.message,message);
    return saved[0].value.id;
  }
  const alphaPosts=[alpha(),alpha()];
  const betaPosts=[beta(),beta()];
  const saved=await fillLastByte('alpha',alphaPosts,/your attachment storage limit/);
  await fillLastByte('beta',betaPosts,/workspace has reached/);

  await write('alpha',ctx=>file(ctx,saved,true));
  await assert.rejects(add('alpha',alphaPosts[0],'ab'),/your attachment storage limit/);
  await assert.rejects(add('beta',betaPosts[0]),/workspace has reached/);
  await add('alpha',alphaPosts[0]);
});
