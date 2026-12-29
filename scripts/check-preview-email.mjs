import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

export async function checkPreviewEmail(origin,mailbox,fixture,check,sql){
  const workspace='preview-mail';
  const base='/api/echo/'+workspace;
  const password='preview-email-fixture-'+randomUUID();
  const owner='owner@preview.example';
  const customer='customer@preview.example';
  async function api(path,data,cookie,status=200){
    const response=await fetch(origin+path,{
      method:data===undefined?'GET':'POST',signal:AbortSignal.timeout(10000),
      headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
      body:data===undefined?undefined:JSON.stringify(data),
    });
    const body=await response.json();
    assert.equal(response.status,status,JSON.stringify({path,body}));
    return {body,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function messages(){
    const response=await fetch(mailbox+'/api/v1/messages?limit=200',{signal:AbortSignal.timeout(3000)});
    return (await response.json()).messages;
  }
  async function confirm(email,data){
    const row=(await messages()).find(mail=>mail.To.some(address=>address.Address===email));
    assert(row);
    const message=await (await fetch(mailbox+'/api/v1/message/'+row.ID)).json();
    const token=message.Text.match(/#token=([\w-]{43})/)[1];
    return (await api('/api/onboarding/complete',{token,password,...data})).cookie;
  }
  const scheduleBefore=(await (await fetch(fixture)).json()).schedule;
  await api('/api/onboarding/company',{email:owner},null,202);
  const admin=await confirm(owner,{slug:workspace,workspaceName:'Preview Mail',name:'Preview Owner'});
  const {body:board}=await api(base+'/boards',{name:'Requests',slug:'requests',description:'',audience:'public'},admin);
  await api('/api/onboarding/customer',{email:customer,workspace,board:'requests'},null,202);
  const voter=await confirm(customer,{name:'Preview Customer'});
  const {body:post}=await api('/api/portal/'+workspace+'/posts',{
    board:board.id,title:'Preview feedback email',body:'Fictional feedback through the normal preview app.',category:null,key:randomUUID(),
  },voter);
  // Seed a full budget with one due job before any request has started a drain.
  sql(`
    INSERT INTO feedback_emails(workspace_id,recipient_id,post_id,actor_id,event,event_key,status,
      preference_revision,customer_reply,due_at)
    SELECT p.workspace_id,p.author_id,p.id,staff.account_id,'status','preview-budget-'||n,'planned',
      recipient.feedback_email_revision,false,now()+CASE WHEN n=1 THEN interval '0' ELSE interval '1 hour' END
    FROM posts p
    JOIN memberships recipient ON recipient.workspace_id=p.workspace_id AND recipient.account_id=p.author_id
    JOIN memberships staff ON staff.workspace_id=p.workspace_id AND staff.role='admin'
    CROSS JOIN generate_series(1,30) AS jobs(n)
    WHERE p.id='${post.id}'
  `);
  const {body:beforeCap}=await api(base+'/email-delivery',undefined,admin);
  assert.deepEqual(beforeCap.counts,[{state:'queued',count:30}]);
  const {body:capped}=await api(base+'/posts/'+post.id+'/comments',{
    body:'The team is reviewing this feedback.',parent:null,internal:false,key:randomUUID(),
  },admin);
  assert.ok(capped.id);
  assert.deepEqual(capped,{id:capped.id,emailQueued:0});
  for(let i=0;i<25;i++){
    const {body:progress}=await api(base+'/email-delivery',undefined,admin);
    if(progress.counts.some(row=>row.state==='accepted')){
      assert.deepEqual(Object.fromEntries(progress.counts.map(row=>[row.state,row.count])),{accepted:1,queued:29});
      break;
    }
    if(i===24) throw new Error('A capped preview update did not drain the due feedback email.');
    await setTimeout(200);
  }
  check('capped preview updates advance due feedback email without admitting more jobs');
  const previousMail=new Set((await messages()).map(row=>row.ID));
  sql(`DELETE FROM feedback_emails WHERE post_id='${post.id}' AND event_key LIKE 'preview-budget-%'`);
  const {body:outcome}=await api(base+'/posts/'+post.id+'/triage',{
    version:1,status:'complete',priority:'normal',category:null,owner:null,tags:[],notifyCustomers:true,
  },admin);
  assert.equal(outcome.emailQueued,1);
  for(let i=0;i<25;i++){
    if((await messages()).some(row=>!previousMail.has(row.ID)&&row.Subject==='Feedback status changed'&&row.To.some(a=>a.Address===customer)))break;
    if(i===24) throw new Error('Preview did not drain feedback email after the request.');
    await setTimeout(200);
  }
  const {body:delivery}=await api(base+'/email-delivery',undefined,admin);
  assert.equal(delivery.preview,true);
  assert.equal(delivery.scheduled,false);
  assert.deepEqual(delivery.counts,[{state:'accepted',count:1}]);
  assert.deepEqual((await (await fetch(fixture)).json()).schedule,scheduleBefore);
  const forbidden=await fetch(origin+'/api/email/dispatch',{method:'POST',
    headers:{Authorization:'Bearer '+JSON.parse(scheduleBefore.Target.Input).key}});
  assert.equal(forbidden.status,404);
  check('preview drains native email on interaction and isolates scheduled dispatch');
}
