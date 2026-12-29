import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { extname } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CreateScheduleCommand, GetScheduleCommand, SchedulerClient, UpdateScheduleCommand } from '@aws-sdk/client-scheduler';
import { Pool } from 'pg';

test('manager delivery status reads the schedule and a same-origin POST reconciles it', async (t) => {
  const origin='https://echo.example';
  Object.assign(process.env,{
    DATABASE_URL:'postgresql://localhost/echo_test', ECHO_APP_ORIGIN:origin, K_SERVICE:'test',
    AWS_SCHEDULER_GROUP:'test', AWS_SCHEDULER_EXECUTION_ROLE_ARN:'test-role', ECHO_EMAIL_DISPATCH_ARN:'test-target',
  });
  const secret=randomUUID();
  const workspace={id:randomUUID(),slug:'demo',name:'Demo'};
  const viewer={id:randomUUID(),name:'Manager',role:'manager'};
  const connect=t.mock.method(Pool.prototype,'connect',async()=>({
    async query(sql) {
      if(sql.includes('FROM workspaces')) return {rows:[workspace]};
      if(sql.includes('FROM sessions')) return {rows:[viewer]};
      if(sql.includes('FROM feedback_email_dispatch')) return {rows:[{secret}]};
      return {rows:[]};
    },
    release() {},
  }));

  let current;
  const send=t.mock.method(SchedulerClient.prototype,'send',async command=>{
    if(command instanceof GetScheduleCommand) {
      if(current) return current;
      throw Object.assign(new Error('Schedule missing'),{name:'ResourceNotFoundException'});
    }
    assert(command instanceof CreateScheduleCommand || command instanceof UpdateScheduleCommand);
    current=command.input;
    return {};
  });

  // Resolve the app's bundler imports and transform the database module's parameter property.
  const libURL=new URL('../lib/echo/',import.meta.url).href;
  const routeURL=new URL('../app/api/echo/[workspace]/[[...resource]]/route.ts',import.meta.url).href;
  const routePath=fileURLToPath(routeURL);
  const hooks=registerHooks({
    resolve(specifier,context,next) {
      const fromRoute=context.parentURL?.startsWith('file:') && fileURLToPath(context.parentURL)===routePath;
      const fromResponder=context.parentURL===libURL+'respond.ts';
      if((fromRoute || fromResponder) && specifier==='next/server') {
        return next('data:text/javascript,export function after() { throw new Error("Unexpected background task"); }',context);
      }
      if((fromRoute || context.parentURL?.startsWith(libURL)) && specifier.startsWith('.') && !extname(specifier)) {
        return next(specifier+'.ts',context);
      }
      return next(specifier,context);
    },
    load(url,context,next) {
      if(url===libURL+'db.ts') {
        const source=stripTypeScriptTypes(readFileSync(new URL(url),'utf8'),{mode:'transform'});
        return {format:'module',source,shortCircuit:true};
      }
      return next(url,context);
    },
  });
  t.after(()=>hooks.deregister());
  const {GET,POST}=await import(routeURL);
  const cookie='echo_session='+randomBytes(32).toString('base64url');
  const url=origin+'/api/echo/demo/email-delivery';
  const params={params:Promise.resolve({workspace:workspace.slug,resource:['email-delivery']})};
  const commands=()=>send.mock.calls.map(call=>call.arguments[0].constructor);
  const readDelivery=()=>GET(new Request(url,{headers:{cookie}}),params);
  const reconcileDelivery=(requestOrigin=origin)=>POST(new Request(url,{
    method:'POST',headers:{cookie,origin:requestOrigin,'content-type':'application/json'},body:'{}',
  }),params);

  viewer.role='member';
  const nonManagerRead=await readDelivery();
  assert(nonManagerRead.status>=400 && nonManagerRead.status<500,'Expected a client error for a non-manager GET');
  assert.deepEqual(commands(),[]);
  const nonManager=await reconcileDelivery();
  assert(nonManager.status>=400 && nonManager.status<500,'Expected a client error for a non-manager POST');
  assert.deepEqual(commands(),[]);
  viewer.role='manager';

  connect.mock.resetCalls();
  const disallowedOrigin=await reconcileDelivery('https://other.example');
  assert(disallowedOrigin.status>=400 && disallowedOrigin.status<500,'Expected a client error for a disallowed origin');
  assert.equal(connect.mock.callCount(),0,'Expected a disallowed origin to be rejected before opening a database transaction');
  assert.deepEqual(commands(),[]);

  for(const write of [CreateScheduleCommand,UpdateScheduleCommand]) {
    send.mock.resetCalls();
    const status=await readDelivery();
    assert.equal(status.status,200);
    assert.equal((await status.json()).scheduled,false);
    assert.deepEqual(commands(),[GetScheduleCommand]);

    const reconcile=await reconcileDelivery();
    assert.equal(reconcile.status,200);
    assert.equal((await reconcile.json()).scheduled,true);
    assert.deepEqual(commands(),[GetScheduleCommand,GetScheduleCommand,write]);

    send.mock.resetCalls();
    const healthyStatus=await readDelivery();
    assert.equal(healthyStatus.status,200);
    assert.equal((await healthyStatus.json()).scheduled,true);
    assert.deepEqual(commands(),[GetScheduleCommand]);

    current={...current,State:'DISABLED'};
  }
});
