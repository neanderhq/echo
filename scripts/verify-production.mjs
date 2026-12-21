import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { Client } from 'pg';
import { checkCandidateReviewLocally } from './check-candidate-review.mjs';
import { checkFeedback, demoPassword } from './check-feedback.mjs';
import { checkBrowser } from './check-browser.mjs';
import { checkPreviewEmail } from './check-preview-email.mjs';
import { checkEmail } from './check-email.mjs';
import { checkLegacyReplyBudget, checkReplyBudget, prepareLegacyReplyBudget } from './check-reply-budget.mjs';
import { checkOnboarding } from './check-onboarding.mjs';
import { checkOnboardingRetirement } from './check-onboarding-retirement.mjs';
import { handler } from '../functions/feedback-email/dispatch.mjs';
import { assertStartupReadiness, freePort, waitReady } from './test-server.mjs';

const image=process.env.NEANDER_TEMPLATE_IMAGE || 'echo:local';
const suffix=randomUUID().slice(0,12), db='echo-postgres-'+suffix, app='echo-app-'+suffix, network='echo-test-'+suffix;
const onboardingDb='echo-setup-postgres-'+suffix, onboardingApp='echo-setup-app-'+suffix, smtp='echo-smtp-'+suffix;
const aws='echo-aws-'+suffix;
const previewDb='echo-preview-db-'+suffix, previewApp='echo-preview-'+suffix;
const bootstrapDb='echo-bootstrap-db-'+suffix;
const templateDb='echo-template-db-'+suffix;
const origin='http://127.0.0.1:'+await freePort();
const credentialsFor=(database)=>['--env',`DATABASE_URL=postgresql://echo@${database}:5432/echo`];
const credentials=credentialsFor(db);
const checks={};
const docker=(...args)=>execFileSync('docker',args,{stdio:'pipe',encoding:'utf8'});
const seed=()=>docker('run','--rm','--network',network,...credentials,'--env','ECHO_DEMO_PASSWORD='+demoPassword,'--entrypoint','node',image,'scripts/seed.mjs','--demo');
// Match Publish: migrations run separately from the web image, with locked source.
const migrate=(database=db,journalPath)=>docker('run','--rm','--network',network,...credentialsFor(database),
  '--volume',resolve('.')+':/workspace:ro','--workdir','/workspace',
  ...(journalPath?['--volume',journalPath+':/workspace/drizzle/meta/_journal.json:ro']:[]),
  'node:24.22.3-bookworm-slim','node','scripts/migrate.mjs');
async function startDatabase(database, localPort) {
  docker('run','--detach','--name',database,'--network',network,'--env','POSTGRES_DB=echo','--env','POSTGRES_USER=echo',
    '--env','POSTGRES_HOST_AUTH_METHOD=trust',...(localPort?['--publish','127.0.0.1:'+localPort+':5432']:[]),'postgres:16-alpine');
  for(let attempt=0;attempt<80;attempt++){
    if(spawnSync('docker',['exec',database,'pg_isready','-h','127.0.0.1','-U','echo','-d','echo'],{stdio:'ignore'}).status===0)return;
    await setTimeout(250);
  }
  throw new Error('Disposable PostgreSQL failed to become ready.');
}
async function verifyLoginIsolation(port) {
  const database = new Client({ connectionString:`postgresql://echo@127.0.0.1:${port}/echo` });
  const request = (workspace, resource, data, extra = {}) => fetch(origin+'/api/echo/'+workspace+'/'+resource,{
    method:'POST', headers:{Origin:origin,'Content-Type':'application/json',...extra},
    body:JSON.stringify(data), signal:AbortSignal.timeout(2500),
  });
  const login = (workspace,email,source) => request(workspace,'auth/login',{email,password:demoPassword},{'X-Echo-Fixture-IP':source});
  const exhaustedSource = '192.0.2.10';
  await database.connect();
  try {
    const {rows:[workspace]} = await database.query("SELECT id FROM workspaces WHERE slug='lumen'");
    const key = createHash('sha256').update('password-login:'+workspace.id+':'+exhaustedSource).digest('hex');
    await database.query("INSERT INTO onboarding_attempts VALUES ($1,120,now()+interval '15 minutes')",[key]);
    assert.equal((await login('lumen','admin@lumen.example',exhaustedSource)).status,429);
    assert.equal((await login('lumen','admin@lumen.example','192.0.2.11')).status,200);
    const outsider = await login('northstar','outsider@northstar.example','192.0.2.11');
    assert.equal(outsider.status,200);
    const cookie = outsider.headers.get('set-cookie').split(';',1)[0];
    const expiredKey=createHash('sha256').update('login:expired-fixture@example.invalid').digest('hex');
    await database.query("INSERT INTO login_attempts VALUES ($1,$2,1,now()-interval '1 minute')",[workspace.id,expiredKey]);
    await database.query('BEGIN');
    await database.query('SELECT id FROM workspaces WHERE id=$1 FOR NO KEY UPDATE',[workspace.id]);
    await database.query('SELECT key FROM login_attempts WHERE workspace_id=$1 AND key=$2 FOR UPDATE',[workspace.id,expiredKey]);
    const [accounting, otherWrite] = await Promise.all([
      login('lumen','unregistered@example.invalid','192.0.2.12'),
      request('northstar','boards',{
        name:'Concurrent fixture board',slug:'fixture-login-isolation',description:'Disposable proof of an authorized write.',audience:'staff',
      },{Cookie:cookie}),
    ]);
    assert.equal(accounting.status,401);
    assert.equal(otherWrite.status,200,await otherWrite.text());
  } finally {
    await database.query('ROLLBACK').catch(()=>{});
    await database.end();
  }
}
const check=(name)=>{if(checks[name])throw new Error('Duplicate check '+name);checks[name]='passed';console.log('PASS '+name);};
let succeeded=false;
let dev;
const legacyMigrations=await mkdtemp(join(tmpdir(),'echo-legacy-migrations-'));
try {
  docker('network','create',network);
  const databasePort = await freePort();
  await startDatabase(db,databasePort);
  await chmod(legacyMigrations,0o755);
  const journal=JSON.parse(await readFile('drizzle/meta/_journal.json','utf8'));
  for(const entry of journal.entries.slice(0,2)) {
    const migration=await readFile('drizzle/'+entry.tag+'.sql','utf8');
    const original=migration.split('-- echo legacy source begin\n')[1].split('-- echo legacy source end\n')[0];
    const [,name,hash]=migration.match(/VALUES \('([^']+)','([a-f0-9]{64})'\)/);
    assert.equal(createHash('sha256').update(original).digest('hex'),hash);
    await writeFile(join(legacyMigrations,name),original);
  }
  assert.match(docker('run','--rm','--network',network,...credentials,
    '--volume',legacyMigrations+':/app/db/migrations:ro',
    '--volume',resolve('tests/fixtures/legacy-migrate.mjs')+':/app/scripts/migrate.mjs:ro',
    '--entrypoint','node',image,'scripts/migrate.mjs'),/Applied 001-product\.sql/);
  assert.match(seed(),/200 fictional staff, 40 fictional customers/);
  assert.match(migrate(),/Database migrations complete/);
  assert.match(docker('exec',db,'psql','-U','echo','-d','echo','-Atc','SELECT count(*) FROM feedback_emails'),/^0\s*$/);
  assert.match(migrate(),/Database migrations complete/);
  assert.equal(docker('exec',db,'psql','-U','echo','-d','echo','-Atc',
    'SELECT count(*) FROM drizzle.__drizzle_migrations').trim(),String(journal.entries.length));
  // A current legacy database has all three old records but no Drizzle history.
  const dataDigests=()=>{
    const tables=docker('exec',db,'psql','-U','echo','-d','echo','-Atc',
      "SELECT quote_ident(tablename) FROM pg_tables WHERE schemaname='public' ORDER BY tablename").trim().split('\n');
    return tables.map(table=>[table,docker('exec',db,'psql','-U','echo','-d','echo','-Atc',
      `SELECT md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) FROM public.${table} t`).trim()]);
  };
  const priorData=dataDigests();
  docker('exec',db,'psql','-U','echo','-d','echo','-c','TRUNCATE drizzle.__drizzle_migrations');
  migrate();
  assert.deepEqual(dataDigests(),priorData);
  check('Drizzle adoption preserves every populated legacy table');
  const host=new URL(origin);
  docker('run','--detach','--name',app,'--network',network,'--publish',host.host+':8080',
    ...credentials,'--env','ECHO_APP_ORIGIN='+origin,'--env','ECHO_TRUSTED_CLIENT_IP_HEADER=x-echo-fixture-ip',image);
  await waitReady(origin);
  const health=await fetch(origin+'/api/health');
  assert.deepEqual(await health.json(),{status:'ok'});
  assert.equal((await fetch(origin+'/api/missing')).status,404);
  const homepage=await fetch(origin+'/');
  assert.equal(new URL(homepage.url).pathname,'/w/lumen');
  assert((await homepage.text()).includes('/_next/static/'));
  const fixture=await checkFeedback(origin,check,statement=>
    docker('exec',db,'psql','-v','ON_ERROR_STOP=1','-U','echo','-d','echo','-Atc',statement));
  await verifyLoginIsolation(databasePort);
  check('sign-in budgets preserve access for other sources and concurrent workspace writes');
  const browser=await checkBrowser(origin);
  for(const test of ['public-phone','keyboard-public','staff-phone','keyboard-staff'])checks[test]='passed';
  checks['inbox refreshes after a stale acknowledgment']='passed';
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

  await startDatabase(templateDb);
  migrate(templateDb);
  const templateSeedCommand=JSON.parse(await readFile('package.json','utf8')).scripts['db:seed:template'];
  // The isolated seed runner has Node and Corepack, without a global pnpm shim.
  const templateSeed=()=>docker('run','--rm','--network',network,...credentialsFor(templateDb),
    '--volume',resolve('.')+':/workspace:ro','--workdir','/workspace',
    'node:24.22.3-bookworm-slim','sh','-c',templateSeedCommand);
  assert.match(templateSeed(),/200 fictional staff, 40 fictional customers/);
  const templateSql=statement=>docker('exec',templateDb,'psql','-v','ON_ERROR_STOP=1','-U','echo','-d','echo','-Atc',statement).trim();
  assert.equal(templateSql('SELECT count(*) FROM accounts WHERE password_hash IS NOT NULL'),'0');
  assert.equal(templateSql('SELECT count(*) FROM accounts'),'241');
  templateSql("UPDATE posts SET title='Saved template edit' WHERE title='Printable weekly overview'");
  assert.match(templateSeed(),/Existing records preserved/);
  assert.equal(templateSql("SELECT count(*) FROM posts WHERE title='Saved template edit'"),'1');
  check('template seed has no shared login and preserves edited sample data');

  await startDatabase(onboardingDb);
  // The share link displays its origin. Reserve a known loopback port for serial gallery replays.
  const selfServePort=process.env.ECHO_CAPTURE_PORT ? Number(process.env.ECHO_CAPTURE_PORT) : await freePort();
  assert(Number.isInteger(selfServePort) && selfServePort>=1024 && selfServePort<=65535);
  const selfServeHost='127.0.0.1:'+selfServePort;
  const mailboxHost='127.0.0.1:'+await freePort();
  const awsHost='127.0.0.1:'+await freePort();
  const selfServe='http://'+selfServeHost;
  docker('run','--detach','--name',smtp,'--network',network,'--publish',mailboxHost+':8025',
    'axllent/mailpit:v1.34.0','--use-message-dates');
  const startEmail=async()=>{
    for(let attempt=0;attempt<80;attempt++){
      if((await fetch('http://'+mailboxHost+'/readyz',{signal:AbortSignal.timeout(1000)}).catch(()=>null))?.ok)return;
      await setTimeout(250);
    }
    throw new Error('Test SMTP mailbox failed to become ready.');
  };
  await startEmail();
  const awsFixture='http://'+awsHost+'/fixture';
  docker('run','--detach','--name',aws,'--network',network,'--publish',awsHost+':9000',
    '--env','TEST_SMTP_HOST='+smtp,'--volume',resolve('scripts/managed-email-fixture.mjs')+':/fixture.mjs:ro',
    'node:24.22.3-bookworm-slim','node','/fixture.mjs');
  for(let i=0;i<80;i++){
    if((await fetch(awsFixture,{signal:AbortSignal.timeout(1000)}).catch(()=>null))?.ok)break;
    await setTimeout(250);
  }
  const dispatchArn='arn:aws:lambda:us-east-1:000000000000:function:echo-feedback-email';
  const managed={
    AWS_ACCESS_KEY_ID:'echo-fixture',AWS_SECRET_ACCESS_KEY:'echo-fixture-secret',AWS_REGION:'us-east-1',
    AWS_ENDPOINT_URL:'http://'+aws+':9000',AWS_SES_CONFIGURATION_SET:'echo-fixture',
    NEANDER_EMAIL_FROM:'echo@sender.example',AWS_SCHEDULER_GROUP:'echo-fixture',
    AWS_SCHEDULER_EXECUTION_ROLE_ARN:'arn:aws:iam::000000000000:role/echo-fixture',
    ECHO_EMAIL_DISPATCH_ARN:dispatchArn,K_SERVICE:'echo-fixture',
  };
  const env=Object.entries(managed).flatMap(([key,value])=>['--env',key+'='+value]);
  const schedulerAdapter=join(legacyMigrations,'scheduler-adapter.mjs');
  // Resolve and patch the SDK from the app directory, as the published runtime does.
  await writeFile(schedulerAdapter,`
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { SchedulerClient } = createRequire(resolve('package.json'))('@aws-sdk/client-scheduler');
const send = SchedulerClient.prototype.send;
SchedulerClient.prototype.send = function (command, ...options) {
  command.middlewareStack.add(next => args => {
    args.request.headers['x-echo-test-scheduler-adapter'] = 'loaded';
    return next(args);
  }, { name: 'echoTestSchedulerAdapter', step: 'build' });
  return send.call(this, command, ...options);
};
`);
  env.push('--volume',schedulerAdapter+':/fixture-scheduler-adapter.mjs:ro',
    '--env','NODE_OPTIONS=--import=/fixture-scheduler-adapter.mjs');
  docker('run','--detach','--name',onboardingApp,'--network',network,'--publish',selfServeHost+':8080',
    ...credentialsFor(onboardingDb),'--env','ECHO_APP_ORIGIN='+selfServe,...env,
    image);
  await waitReady(selfServe);
  assert.equal((await fetch(selfServe+'/api/ready')).status,503);
  await assertStartupReadiness(selfServe, 503);
  docker('rm','--force',onboardingApp);
  const databaseSql=(database,statement)=>docker('exec',database,'psql','-v','ON_ERROR_STOP=1','-U','echo','-d','echo','-Atc',statement).trim();
  const sql=statement=>databaseSql(onboardingDb,statement);
  const priorJournal=join(legacyMigrations,'prior-feedback-journal.json');
  const roleMigration=journal.entries.findIndex(entry=>entry.tag==='0003_feedback_reply_role');
  assert.ok(roleMigration>0);
  await writeFile(priorJournal,JSON.stringify({...journal,entries:journal.entries.slice(0,roleMigration)}));
  migrate(onboardingDb,priorJournal);
  const legacyReply=prepareLegacyReplyBudget(sql);
  migrate(onboardingDb);
  docker('run','--detach','--name',onboardingApp,'--network',network,'--publish',selfServeHost+':8080',
    ...credentialsFor(onboardingDb),'--env','ECHO_APP_ORIGIN='+selfServe,...env,image);
  await waitReady(selfServe);
  assert.deepEqual(await (await fetch(selfServe+'/api/ready')).json(),{status:'ready'});
  await assertStartupReadiness(selfServe, 200);
  check('built image startup probe returned HTTP 503 before migration and HTTP 200 afterward');
  check('production readiness requires the separate pre-rollout migration; web startup does not migrate');
  await checkOnboarding(selfServe,'http://'+mailboxHost,check,{
    pauseMail:()=>docker('stop',smtp),
    resumeMail:async()=>{docker('start',smtp);await startEmail();},
    expireMail:()=>sql("UPDATE onboarding_links SET expires_at=now()-interval '1 minute' WHERE email='expired@harbor.example'"),
    dispatchFeedback:async()=>{
      const {schedule}=await (await fetch(awsFixture,{signal:AbortSignal.timeout(3000)})).json();
      assert(schedule,'Normal startup did not create the feedback schedule through the preloaded SDK adapter');
      process.env.ECHO_DISPATCH_URL=selfServe+'/api/email/dispatch';
      assert.deepEqual(await handler(JSON.parse(schedule.Target.Input)),{status:200});
    },
  });
  check('the published image creates the feedback schedule through the preloaded SDK adapter');
  await checkOnboardingRetirement(selfServe,sql,'http://'+mailboxHost);
  check('onboarding replacement revokes stale invitations and preserves a sign-in-capable administrator');
  await checkEmail(selfServe,'http://'+mailboxHost,check,{
    sql,awsFixture,dispatchArn,
    restart:async()=>{docker('restart',onboardingApp);await waitReady(selfServe);},
  });
  await checkReplyBudget(selfServe,sql);
  await checkLegacyReplyBudget(selfServe,sql,legacyReply);
  check('customer reply email limits hold across senders, recipients, role changes, and concurrent comments');
  check('legacy pending replies reserve staff capacity after upgrading');
  await startDatabase(previewDb);
  migrate(previewDb);
  const previewHost='127.0.0.1:'+await freePort();
  const previewOrigin='http://'+previewHost;
  const previewEnv=Object.entries(managed).filter(([key])=>key!=='K_SERVICE').flatMap(([key,value])=>['--env',key+'='+value]);
  docker('run','--detach','--name',previewApp,'--network',network,'--publish',previewHost+':8080',
    ...credentialsFor(previewDb),'--env','ECHO_APP_ORIGIN='+previewOrigin,...previewEnv,image);
  await waitReady(previewOrigin);
  await checkPreviewEmail(previewOrigin,'http://'+mailboxHost,awsFixture,check,statement=>databaseSql(previewDb,statement));

  await checkCandidateReviewLocally(origin);
  check('candidate evidence and ranking through the staff browser, with role and workspace boundaries');

  const dbPort=await freePort(), devPort=await freePort();
  await startDatabase(bootstrapDb,dbPort);
  const devOrigin='http://127.0.0.1:'+devPort;
  dev=spawn('pnpm',['dev'],{detached:true,stdio:['ignore','pipe','pipe'],
    env:{...process.env,DATABASE_URL:'postgresql://echo@127.0.0.1:'+dbPort+'/echo',
      ECHO_APP_ORIGIN:devOrigin,PORT:String(devPort),NEXT_TELEMETRY_DISABLED:'1'}});
  let devLogs='';
  for (const stream of [dev.stdout,dev.stderr])stream.on('data',chunk=>{devLogs=(devLogs+chunk).slice(-6000);});
  try {
    await waitReady(devOrigin,()=>dev.exitCode!==null);
    assert.deepEqual(await (await fetch(devOrigin+'/api/ready')).json(),{status:'ready'});
    const tables=docker('exec',bootstrapDb,'psql','-U','echo','-d','echo','-Atc',
      'SELECT count(*) FROM drizzle.__drizzle_migrations').trim();
    assert.equal(Number(tables),journal.entries.length);
  } catch(error) {
    console.error(devLogs);
    throw error;
  }
  check('preview-bootstrap');
  succeeded=true;
} finally {
  if(dev?.pid)try{process.kill(-dev.pid,'SIGTERM');}catch{}
  await mkdir('test-results',{recursive:true});
  const candidate=process.env.ECHO_TEST_COMMIT??spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
  await writeFile('test-results/qualification.json',JSON.stringify({candidate,checks,result:succeeded?'passed':'failed'},null,2)+'\n');
  if(!succeeded){
    for (const container of [app,onboardingApp,previewApp,aws]) {
      const logs=spawnSync('docker',['logs','--tail','80',container],{encoding:'utf8'});
      if(!logs.status)await writeFile('test-results/'+container+'.log',logs.stdout+logs.stderr);
    }
  }
  for(const name of [previewApp,onboardingApp,app,aws,smtp,templateDb,bootstrapDb,previewDb,onboardingDb,db])spawnSync('docker',['rm','--force',name],{stdio:'ignore'});
  spawnSync('docker',['network','rm',network],{stdio:'ignore'});
  await rm(legacyMigrations,{recursive:true,force:true});
}
