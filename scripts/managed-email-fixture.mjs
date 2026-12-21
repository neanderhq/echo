import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';

const schedules = new Map();
const heldResponses = new Set();
let mode = 'normal';
let scheduleWrites = 0;
// Mailpit orders messages by their SMTP dates. Advance one second per delivery.
let nextDelivery = Date.parse('2026-10-15T10:30:00Z');

async function receiveInMailbox({FromEmailAddress:from, Destination:{ToAddresses:[to]}, Content:{Simple:content}}, id) {
  const socket=createConnection({host:process.env.TEST_SMTP_HOST,port:1025});
  const lines=createInterface({input:socket,crlfDelay:Infinity});
  const replies=lines[Symbol.asyncIterator]();
  socket.setTimeout(2000,()=>socket.destroy(new Error('SMTP fixture timed out')));
  async function command(message, expected) {
    if(message) socket.write(message+'\r\n');
    let line;
    do {
      const reply=await replies.next();
      if(reply.done) throw new Error('SMTP fixture disconnected');
      line=reply.value;
    } while (/^\d{3}-/.test(line));
    if(!line.startsWith(expected+' ')) throw new Error('SMTP fixture rejected a command');
  }
  try {
    await command(null,'220');
    await command('EHLO fixture.example','250');
    await command('MAIL FROM:<'+from+'>','250');
    await command('RCPT TO:<'+to+'>','250');
    await command('DATA','354');
    const encode=value=>Buffer.from(value,'utf8').toString('base64');
    const part=(type,value)=>[
      'Content-Type: '+type+'; charset=UTF-8','Content-Transfer-Encoding: base64','',
      encode(value).match(/.{1,76}/g).join('\r\n'),
    ];
    const boundary='echo-'+id;
    const payload=content.Body.Html ? [
      'Content-Type: multipart/alternative; boundary="'+boundary+'"','',
      '--'+boundary,...part('text/plain',content.Body.Text.Data),
      '--'+boundary,...part('text/html',content.Body.Html.Data),
      '--'+boundary+'--',
    ] : part('text/plain',content.Body.Text.Data);
    const sentAt=new Date(nextDelivery);
    nextDelivery+=1000;
    const mail=[
      'From: '+from,'To: '+to,'Subject: =?UTF-8?B?'+encode(content.Subject.Data)+'?=',
      'Date: '+sentAt.toUTCString(),'Message-ID: <'+id+'@fixture.example>','MIME-Version: 1.0',
      ...payload,'.',
    ].join('\r\n');
    await command(mail,'250');
    await command('QUIT','221');
  } finally {
    lines.close();
    socket.destroy();
  }
}

const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://fixture');
  const respond=(status,data,type)=>{
    res.writeHead(status,{'Content-Type':'application/json',...(type?{'x-amzn-errortype':type}:{})});
    res.end(JSON.stringify(data));
  };
  const methods={POST:'create',PUT:'update',GET:'get'};
  try {
    let incoming='';
    for await(const chunk of req) incoming+=chunk;
    const body=incoming?JSON.parse(incoming):{};
    if(url.pathname==='/fixture') {
      const schedule=schedules.get('feedback-email');
      if(req.method==='POST' && body.mode==='disable-schedule' && schedule) schedule.State='DISABLED';
      else if(req.method==='POST') {
        mode=body.mode;
        if(mode!=='hold-response') for(const release of heldResponses) release();
      }
      return respond(200,{mode,schedule:schedule??null,scheduleWrites,heldResponses:heldResponses.size});
    }
    if(!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ') ||
       !req.headers.authorization.includes('Credential=echo-fixture/')) return respond(403,{},'AccessDeniedException');
    if(url.pathname==='/v2/email/outbound-emails' && req.method==='POST') {
      if(body.ConfigurationSetName!=='echo-fixture' || body.FromEmailAddress!=='echo@sender.example' ||
         body.Destination.ToAddresses.length!==1 || !body.Destination.ToAddresses[0].endsWith('.example')) {
        return respond(400,{message:'Unexpected fixture envelope'},'BadRequestException');
      }
      if(process.env.TEST_EMAIL_CAPTURE_FILE){
        await appendFile(process.env.TEST_EMAIL_CAPTURE_FILE,JSON.stringify({mode,body})+'\n');
      }
      if(mode==='throttle') return respond(429,{message:'Fixture throttled'},'TooManyRequestsException');
      if(mode==='reject') return respond(400,{message:'Fixture rejected'},'MessageRejected');
      const id=randomUUID();
      try { await receiveInMailbox(body,id); }
      catch { return respond(400,{message:'Fixture inbox unavailable'},'MessageRejected'); }
      if(mode==='lose-response') return res.destroy();
      if(mode==='hold-response' && !res.destroyed) await new Promise(resolve=>{
        const release=()=>{
          heldResponses.delete(release);
          res.off('close',release);
          resolve();
        };
        heldResponses.add(release);
        res.once('close',release);
      });
      return respond(200,{MessageId:id});
    }
    const schedule=url.pathname.match(/^\/schedules\/([^/]+)$/)?.[1];
    if(schedule && methods[req.method]) {
      if(req.headers['x-echo-test-scheduler-adapter']!=='loaded') return respond(403,{},'AccessDeniedException');
      if(mode==='schedule-unavailable') return respond(403,{},'AccessDeniedException');
      const current=schedules.get(schedule);
      if(req.method==='GET') return current?respond(200,current):respond(404,{},'ResourceNotFoundException');
      if(req.method==='POST'&&current) return respond(409,{},'ConflictException');
      const ScheduleArn='arn:aws:scheduler:us-east-1:000000000000:schedule/echo-fixture/'+schedule;
      schedules.set(schedule,{...body,Name:schedule,ScheduleArn});
      scheduleWrites++;
      return respond(200,{ScheduleArn});
    }
    return respond(404,{});
  } catch {
    return respond(500,{message:'Fixture could not process the request'});
  }
});
server.listen(9000,'0.0.0.0');
