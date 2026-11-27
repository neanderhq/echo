import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { checkFeedback, demoPassword } from './check-feedback.mjs';
import { checkBrowser } from './check-browser.mjs';
import { checkOnboarding } from './check-onboarding.mjs';
import { freePort, waitReady } from './test-server.mjs';

const image=process.env.NEANDER_TEMPLATE_IMAGE || 'echo:local';
const suffix=randomUUID().slice(0,12), db='echo-postgres-'+suffix, app='echo-app-'+suffix, network='echo-test-'+suffix;
const onboardingDb='echo-setup-postgres-'+suffix, onboardingApp='echo-setup-app-'+suffix, smtp='echo-smtp-'+suffix;
const origin='http://127.0.0.1:'+await freePort();
const credentialsFor=(database)=>['--env',`DATABASE_URL=postgresql://echo@${database}:5432/echo`];
const credentials=credentialsFor(db);
const checks={};
const docker=(...args)=>execFileSync('docker',args,{stdio:'pipe',encoding:'utf8'});
const seed=()=>docker('run','--rm','--network',network,...credentials,'--env','ECHO_DEMO_PASSWORD='+demoPassword,'--entrypoint','node',image,'scripts/seed.mjs','--demo');
const migrate=(database=db)=>docker('run','--rm','--network',network,...credentialsFor(database),'--entrypoint','node',image,'scripts/migrate.mjs');
async function startDatabase(database) {
  docker('run','--detach','--name',database,'--network',network,'--env','POSTGRES_DB=echo','--env','POSTGRES_USER=echo',
    '--env','POSTGRES_HOST_AUTH_METHOD=trust','postgres:16-alpine');
  for(let attempt=0;attempt<80;attempt++){
    if(spawnSync('docker',['exec',database,'pg_isready','-h','127.0.0.1','-U','echo','-d','echo'],{stdio:'ignore'}).status===0)return;
    await setTimeout(250);
  }
  throw new Error('Disposable PostgreSQL failed to become ready.');
}
const check=(name)=>{if(checks[name])throw new Error('Duplicate check '+name);checks[name]='passed';console.log('PASS '+name);};
let succeeded=false;
const legacyMigrations=await mkdtemp(join(tmpdir(),'echo-legacy-migrations-'));
try {
  docker('network','create',network);
  await startDatabase(db);
  await chmod(legacyMigrations,0o755);
  await copyFile('db/migrations/001-product.sql',join(legacyMigrations,'001-product.sql'));
  assert.match(docker('run','--rm','--network',network,...credentials,
    '--volume',legacyMigrations+':/app/db/migrations:ro','--entrypoint','node',image,'scripts/migrate.mjs'),/Applied 001-product\.sql/);
  assert.match(seed(),/200 fictional staff, 40 fictional customers/);
  assert.match(migrate(),/Applied 002-onboarding\.sql/);
  assert.equal(migrate(),'');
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
  check('legacy migration upgrade, seed replay and application restart');

  await startDatabase(onboardingDb);
  const selfServeHost='127.0.0.1:'+await freePort();
  const mailboxHost='127.0.0.1:'+await freePort();
  const selfServe='http://'+selfServeHost;
  docker('run','--detach','--name',smtp,'--network',network,'--publish',mailboxHost+':8025',
    'axllent/mailpit:v1.34.0');
  const startEmail=async()=>{
    for(let attempt=0;attempt<80;attempt++){
      if((await fetch('http://'+mailboxHost+'/readyz',{signal:AbortSignal.timeout(1000)}).catch(()=>null))?.ok)return;
      await setTimeout(250);
    }
    throw new Error('Test SMTP mailbox failed to become ready.');
  };
  await startEmail();
  docker('run','--detach','--name',onboardingApp,'--network',network,'--publish',selfServeHost+':8080',
    ...credentialsFor(onboardingDb),'--env','ECHO_APP_ORIGIN='+selfServe,
    '--env','ECHO_SMTP_URL=smtp://'+smtp+':1025','--env','ECHO_MAIL_FROM=echo@sender.example',image);
  await waitReady(selfServe);
  assert.equal((await fetch(selfServe+'/api/ready')).status,503);
  assert.match(migrate(onboardingDb),/Applied 002-onboarding\.sql/);
  assert.deepEqual(await (await fetch(selfServe+'/api/ready')).json(),{status:'ready'});
  check('production readiness detects an uninitialized database');
  await checkOnboarding(selfServe,'http://'+mailboxHost,check,{
    pauseMail:()=>docker('stop',smtp),
    resumeMail:async()=>{docker('start',smtp);await startEmail();},
    expireMail:()=>docker('exec',onboardingDb,'psql','-U','echo','-d','echo','-c',
      "UPDATE onboarding_links SET expires_at=now()-interval '1 minute' WHERE email='expired@harbor.example'"),
  });
  succeeded=true;
} finally {
  await mkdir('test-results',{recursive:true});
  const candidate=process.env.ECHO_TEST_COMMIT??spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
  await writeFile('test-results/qualification.json',JSON.stringify({candidate,checks,result:succeeded?'passed':'failed'},null,2)+'\n');
  if(!succeeded){
    for (const container of [app,onboardingApp]) {
      const logs=spawnSync('docker',['logs','--tail','80',container],{encoding:'utf8'});
      if(!logs.status)await writeFile('test-results/'+container+'.log',logs.stdout+logs.stderr);
    }
  }
  for(const name of [onboardingApp,app,smtp,onboardingDb,db])spawnSync('docker',['rm','--force',name],{stdio:'ignore'});
  spawnSync('docker',['network','rm',network],{stdio:'ignore'});
  await rm(legacyMigrations,{recursive:true,force:true});
}
