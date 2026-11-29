import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

export async function checkPreviewEmail(origin,mailbox,fixture,check){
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
  const {body:post}=await api(base+'/posts',{
    board:board.id,title:'Preview feedback email',body:'Fictional feedback through the normal preview app.',category:null,key:randomUUID(),
  },voter);
  const {body:outcome}=await api(base+'/posts/'+post.id+'/triage',{
    version:1,status:'complete',priority:'normal',category:null,owner:null,tags:[],notifyCustomers:true,
  },admin);
  assert.equal(outcome.emailQueued,1);
  for(let i=0;i<25;i++){
    if((await messages()).some(row=>row.Subject==='Feedback status changed'&&row.To.some(a=>a.Address===customer)))break;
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
