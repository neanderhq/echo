import { createHmac, timingSafeEqual } from 'node:crypto';
import { CreateScheduleCommand, GetScheduleCommand, SchedulerClient, UpdateScheduleCommand } from '@aws-sdk/client-scheduler';
import { NodeHttpHandler } from '@smithy/node-http-handler';

import { one, transaction } from './db';

const scheduler = new SchedulerClient({
  maxAttempts:1,
  requestHandler:new NodeHttpHandler({connectionTimeout:2000,requestTimeout:3000}),
});

export const publishedEmailRuntime=()=>Boolean(process.env.K_SERVICE);

async function dispatchKey() {
  const origin=process.env.ECHO_APP_ORIGIN;
  if(!origin) return null;
  const row=await transaction(false,db=>one<{secret:string}>(db,'SELECT secret FROM feedback_email_dispatch'));
  return row ? createHmac('sha256',row.secret).update(new URL(origin).origin).digest('base64url') : null;
}

async function scheduleSpec() {
  const group=process.env.AWS_SCHEDULER_GROUP;
  const arn=process.env.ECHO_EMAIL_DISPATCH_ARN;
  const role=process.env.AWS_SCHEDULER_EXECUTION_ROLE_ARN;
  if(!group||!arn||!role) return null;
  const key=await dispatchKey();
  if(!key) return null;
  return {
    Name:'feedback-email',
    GroupName:group,
    ScheduleExpression:'rate(1 minute)',
    FlexibleTimeWindow:{Mode:'OFF' as const},
    State:'ENABLED' as const,
    Target:{
      Arn:arn,RoleArn:role,Input:JSON.stringify({key}),
      RetryPolicy:{MaximumRetryAttempts:0,MaximumEventAgeInSeconds:60},
    },
  };
}

export async function authorizedDispatch(value:string|null) {
  if(!publishedEmailRuntime() || !value || !/^Bearer [\w-]{43}$/.test(value)) return false;
  const key=await dispatchKey();
  return key!==null && timingSafeEqual(Buffer.from(value),Buffer.from('Bearer '+key));
}

let provisioning:Promise<boolean>|undefined;
let confirmedUntil=0;
export async function ensureEmailSchedule(force=false):Promise<boolean> {
  if(!publishedEmailRuntime()) return false;
  if(!force && confirmedUntil>Date.now()) return true;
  if(provisioning) return provisioning;
  provisioning=(async()=>{
    try {
      const spec=await scheduleSpec();
      if(!spec) return false;
      const current=await scheduler.send(new GetScheduleCommand({Name:spec.Name,GroupName:spec.GroupName})).catch(error=>{
        if(error.name==='ResourceNotFoundException') return null;
        throw error;
      });
      if(!current) {
        await scheduler.send(new CreateScheduleCommand(spec));
      } else if(current.State!==spec.State || current.Target?.Arn!==spec.Target.Arn ||
        current.Target?.RoleArn!==spec.Target.RoleArn || current.Target?.Input!==spec.Target.Input ||
        current.ScheduleExpression!==spec.ScheduleExpression) {
        await scheduler.send(new UpdateScheduleCommand(spec));
      }
      confirmedUntil=Date.now()+60_000;
      return true;
    } catch {
      return false;
    }
  })();
  try { return await provisioning; }
  finally { provisioning=undefined; }
}
