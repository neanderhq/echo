import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { checkFeedback, demoPassword } from './check-feedback.mjs';
import { checkBrowser } from './check-browser.mjs';
import { freePort, waitReady } from './test-server.mjs';

const image=process.env.NEANDER_TEMPLATE_IMAGE || 'echo:local';
const suffix=randomUUID().slice(0,12), db='echo-postgres-'+suffix, app='echo-app-'+suffix, network='echo-test-'+suffix;
const origin='http://127.0.0.1:'+await freePort();
const credentials=['--env',`DATABASE_URL=postgresql://echo@${db}:5432/echo`];
const checks={};
const docker=(...args)=>execFileSync('docker',args,{stdio:'pipe',encoding:'utf8'});
const seed=()=>docker('run','--rm','--network',network,...credentials,'--env','ECHO_DEMO_PASSWORD='+demoPassword,'--entrypoint','node',image,'scripts/seed.mjs','--demo');
const migrate=()=>docker('run','--rm','--network',network,...credentials,'--entrypoint','node',image,'scripts/migrate.mjs');
const check=(name)=>{if(checks[name])throw new Error('Duplicate check '+name);checks[name]='passed';console.log('PASS '+name);};
let succeeded=false;
try {
  docker('network','create',network);
  docker('run','--detach','--name',db,'--network',network,'--env','POSTGRES_DB=echo','--env','POSTGRES_USER=echo',
    '--env','POSTGRES_HOST_AUTH_METHOD=trust','postgres:16-alpine');
  for(let attempt=0;attempt<80;attempt++){
    if(spawnSync('docker',['exec',db,'pg_isready','-h','127.0.0.1','-U','echo','-d','echo'],{stdio:'ignore'}).status===0)break;
    if(attempt===79)throw new Error('Disposable PostgreSQL failed to become ready.');
    await setTimeout(250);
  }
  assert.match(migrate(),/Applied 001-product\.sql/);
  assert.equal(migrate(),'');
  assert.match(seed(),/200 fictional staff, 40 fictional customers/);
  const host=new URL(origin);
  docker('run','--detach','--name',app,'--network',network,'--publish',host.host+':8080',
    ...credentials,'--env','ECHO_APP_ORIGIN='+origin,image);
  await waitReady(origin);
  const health=await fetch(origin+'/api/health');
  assert.deepEqual(await health.json(),{status:'ok'});
  assert.equal((await fetch(origin+'/api/missing')).status,404);
  const homepage=await fetch(origin+'/');
  assert.equal(new URL(homepage.url).pathname,'/w/lumen');
  assert((await homepage.text()).includes('/_next/static/'));
  const fixture=await checkFeedback(origin,check);
  const browser=await checkBrowser(origin);
  for(const test of ['public-phone','keyboard-public','staff-phone','keyboard-staff'])checks[test]='passed';
  assert.match(seed(),/Existing records preserved/);
  docker('restart',app);
  await waitReady(origin);
  const saved=await (await fetch(origin+'/api/echo/lumen/posts/'+fixture.id)).json();
  assert.equal(saved.post.title,fixture.title);
  assert.equal(saved.post.status,'complete');
  const phone=await (await fetch(origin+'/api/echo/lumen/posts/'+browser.postId)).json();
  assert.equal(phone.post.title,browser.title);
  assert(phone.discussion.some(c=>c.body==='Confirmed on a phone viewport.'));
  const board=(await (await fetch(origin+'/api/echo/lumen')).json()).boards.find(b=>b.id===fixture.board);
  assert.equal(board.name,fixture.expectedBoardName);
  assert(board.categories.some(c=>c.id===fixture.category));
  const inactive=(await fetch(origin+'/api/echo/lumen/auth/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:'maya@lumen.example',password:demoPassword})}));
  assert.equal(inactive.status,401);
  check('migration seed replay and application restart');
  succeeded=true;
} finally {
  await mkdir('test-results',{recursive:true});
  const candidate=process.env.ECHO_TEST_COMMIT??spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
  await writeFile('test-results/qualification.json',JSON.stringify({candidate,checks,result:succeeded?'passed':'failed'},null,2)+'\n');
  if(!succeeded){
    const logs=spawnSync('docker',['logs','--tail','80',app],{encoding:'utf8'});
    if(!logs.status)await writeFile('test-results/app.log',logs.stdout+logs.stderr);
  }
  for(const name of [app,db])spawnSync('docker',['rm','--force',name],{stdio:'ignore'});
  spawnSync('docker',['network','rm',network],{stdio:'ignore'});
}
