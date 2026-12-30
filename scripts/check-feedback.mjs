import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const demoPassword = 'echo-fixture-password-only';
const password = demoPassword;

export function client(origin, workspace='lumen', surface='echo') {
  let cookie = '';
  const request = async (path='', { method='GET', value, status=200, cookieOverride, originOverride }={}) => {
    const response=await fetch(origin+'/api/'+surface+'/'+workspace+(path?'/'+path:''),{
      method,headers:{'Content-Type':'application/json',Origin:originOverride??origin,Cookie:cookieOverride??cookie},
      body:value===undefined?undefined:JSON.stringify(value),
    });
    const type=response.headers.get('content-type')??'';
    const result=type.includes('application/json')?await response.json():Buffer.from(await response.arrayBuffer());
    assert.equal(response.status,status,`${method} ${path} ${JSON.stringify(result?.error??'')}`);
    const session=response.headers.get('set-cookie');
    if(session)cookie=session.split(';',1)[0];
    return {result,response};
  };
  return {
    request,get:async(path,status=200)=>(await request(path,{status})).result,
    post:async(path,value,status=200)=>(await request(path,{method:'POST',value,status})).result,
    logIn:async email=>(await request('auth/login',{method:'POST',value:{email,password}})),
    cookie:()=>cookie,
  };
}

export async function checkFeedback(origin, onCase, sql) {
  const a=client(origin), m=client(origin), c=client(origin), anon=client(origin), outside=client(origin,'northstar'), newcomer=client(origin);
  const suffix='c47f012a'; // Unique search term in the disposable verification database.
  const create=(actor,board,title,extra={})=>actor.post('posts',{board,title,body:'Use this fictional feedback to verify product behavior and recovery.',category:null,key:randomUUID(),...extra});
  const done=onCase??((name)=>console.log('PASS '+name));
  const ledger=await a.logIn('admin@lumen.example');
  assert.match(ledger.response.headers.get('set-cookie'),/HttpOnly; SameSite=Lax/);
  await m.logIn('maya@lumen.example');
  await c.logIn('alex@customer.example');
  await outside.logIn('outsider@northstar.example');
  const signed=await newcomer.post('auth/signup',{name:'Quinn Demo',email:`quinn-${suffix}@lumen.example`,password});
  assert.equal(signed.viewer.role,'customer');
  assert.equal((await anon.post('auth/login',{email:'missing@lumen.example',password},401)).error,
    (await anon.post('auth/login',{email:'maya@lumen.example',password:'wrong password'},401)).error);
  await withoutAccess(newcomer,'members',403);
  await a.request('posts',{method:'POST',originOverride:'https://unrelated.example',value:{},status:403});
  await anon.request('members',{cookieOverride:outside.cookie(),status:401});
  const previous=newcomer.cookie();
  await newcomer.post('auth/logout',{});
  assert.equal((await newcomer.request('',{cookieOverride:previous})).result.viewer,null);
  await newcomer.logIn(`quinn-${suffix}@lumen.example`);
  done('accounts');

  const features=(await a.get('')).boards.find(b=>b.slug==='features');
  const publicBoard=await a.post('boards',{name:'Portal '+suffix,slug:'portal-'+suffix,description:'Fictional portal board.',audience:'public'});
  const restricted=await a.post('boards',{name:'Partner '+suffix,slug:'partner-'+suffix,description:'Only explicitly granted partners.',audience:'custom'});
  await a.post('boards',{name:'Duplicate',slug:'portal-'+suffix,description:'Duplicate slug.',audience:'public'},409);
  let b=(await a.get('')).boards.find(b=>b.id===publicBoard.id);
  await a.post(`boards/${b.id}`,{name:b.name+' updated',slug:b.slug,description:b.description,audience:'public',version:b.version});
  await a.post(`boards/${b.id}/categories`,{name:'Shipping',version:b.version},409);
  b=(await a.get('')).boards.find(b=>b.id===publicBoard.id);
  await a.post(`boards/${b.id}/categories`,{name:'Shipping',version:b.version});
  b=(await a.get('')).boards.find(b=>b.id===publicBoard.id);
  assert.match(b.name,/updated$/);
  const category=b.categories.find(x=>x.name==='Shipping');
  assert(category);
  const privatePost=await create(a,restricted.id,'Custom visibility '+suffix);
  await anon.get('posts/'+privatePost.id,404);
  await newcomer.get('posts/'+privatePost.id,404);
  await newcomer.get('posts?board='+restricted.id,404);
  assert.equal((await anon.get('posts?q='+suffix)).total,0);
  let rb=(await a.get('')).boards.find(x=>x.id===restricted.id);
  await a.post(`boards/${rb.id}/grants`,{account:signed.viewer.id,active:true,version:rb.version});
  assert.equal((await newcomer.get('posts/'+privatePost.id)).post.id,privatePost.id);
  await outside.get('posts/'+privatePost.id,404);
  const staffBoard=(await a.get('')).boards.find(x=>x.slug==='team');
  await c.get('posts?board='+staffBoard.id,404);
  const putTriage=(actor,id,value,status=200)=>actor.post(`posts/${id}/triage`,value,status);
  const setTriage=async(actor,id,value,status=200)=>{
    const {post}=await m.get('posts/'+id+'?staff=1');
    return putTriage(actor,id,{version:post.version,status:post.status,priority:'normal',owner:null,category:post.category_id,tags:[],...value},status);
  };
  await setTriage(a,privatePost.id,{status:'planned'});
  assert((await newcomer.get('roadmap')).posts.some(p=>p.id===privatePost.id));
  assert(!(await anon.get('roadmap')).posts.some(p=>p.id===privatePost.id));
  await withoutAccess(c,'export',403);
  await a.post(`boards/${rb.id}/grants`,{account:signed.viewer.id,active:false,version:rb.version},409);
  done('boards');

  const key=randomUUID();
  const fixture={board:b.id,title:'Formula '+suffix+' feedback',body:'This body includes shipping context and a second line.',category:category.id,key};
  const created=await Promise.all([c.post('posts',fixture),c.post('posts',fixture),c.post('posts',fixture)]);
  const id=created[0].id;
  assert(created.every(x=>x.id===id));
  assert.equal(created.filter(x=>!x.replayed).length,1);
  assert.equal((await anon.get('posts?board='+b.id)).total,1);
  assert.equal((await c.get('posts/'+id)).post.votes,1);
  await c.post('posts',{...fixture,title:'Other with repeated key'},409);
  await c.post('posts',{...fixture,title:'x',key:randomUUID()},400);
  await c.post('posts',{...fixture,category:features.categories[0].id,key:randomUUID()},400);
  await anon.post('posts',{...fixture,key:randomUUID()},401);
  await c.post('posts',{...fixture,board:restricted.id,category:null,key:randomUUID()},404);
  assert.equal((await anon.get('posts?board='+b.id)).total,1);
  done('submit');

  for(const sort of ['newest','top','trending']){
    const params='posts?sort='+sort;
    const first=await anon.get(params+'&page=1'), second=await anon.get(params+'&page=2');
    assert(first.total>12 && first.posts.length===12 && second.posts.length>0);
    assert(!second.posts.some(p=>first.posts.some(q=>q.id===p.id)));
    assert.deepEqual(first.posts.map(x=>x.id),(await anon.get(params)).posts.map(x=>x.id));
  }
  const composed='board='+b.id+'&category='+category.id+'&status=open&q=shipping+context';
  assert.deepEqual((await anon.get('posts?'+composed)).posts.map(p=>p.id),[id]);
  assert.equal((await anon.get('posts?'+composed+'&page=2')).posts.length,0);
  assert.equal((await anon.get('posts?q=unmatched-'+suffix)).total,0);
  await anon.get('posts?status=bad',400);
  await anon.get('posts?board='+b.id+'&category='+features.categories[0].id,400);
  assert.equal((await anon.get('posts?q=fictional+print+fixture')).total,0);
  done('browse');

  await Promise.all(Array.from({length:5},()=>newcomer.post(`posts/${id}/vote`,{active:true})));
  assert.equal((await newcomer.get('posts/'+id)).post.votes,2);
  assert.equal((await newcomer.get('posts/'+id)).post.voted,true);
  await newcomer.post(`posts/${id}/vote`,{active:false});
  await newcomer.post(`posts/${id}/vote`,{active:false});
  await newcomer.post(`posts/${id}/follow`,{active:true});
  assert.equal((await newcomer.get('posts/'+id)).post.following,true);
  assert.equal((await newcomer.get('posts/'+id)).post.votes,1);
  await newcomer.post(`posts/${id}/follow`,{active:false});
  assert.equal((await newcomer.get('posts/'+id)).post.following,false);
  await anon.post(`posts/${id}/vote`,{active:true},401);
  await c.post(`posts/${privatePost.id}/follow`,{active:true},404);
  done('votes');

  const publicComment=await newcomer.post(`posts/${id}/comments`,{body:'The audit context would help us.',parent:null,internal:false});
  const privateComment=await m.post(`posts/${id}/comments`,{body:'Staff-only review '+suffix,parent:null,internal:true});
  const reply=await c.post(`posts/${id}/comments`,{body:'Thanks for the extra context.',parent:publicComment.id,internal:false});
  let post=await c.get('posts/'+id);
  assert.equal(post.post.comments,2);
  assert(post.discussion.some(x=>x.id===reply.id && x.parent_id===publicComment.id && x.author && x.created_at));
  assert(!post.discussion.some(x=>x.id===privateComment.id));
  await c.post(`posts/${id}/comments/${privateComment.id}`,{body:'Not allowed',version:1},404);
  await c.post(`posts/${id}/comments/${publicComment.id}`,{body:'Not the author',version:1},403);
  await newcomer.post(`posts/${id}/comments/${publicComment.id}`,{body:'Edited from the author account.',version:1});
  await newcomer.post(`posts/${id}/comments/${publicComment.id}`,{body:'Outdated save',version:1},409);
  await newcomer.post(`posts/${id}/comments/${publicComment.id}`,{body:'   ',version:2},400);
  assert.equal((await c.get('posts/'+id)).discussion.find(x=>x.id===publicComment.id).body,'Edited from the author account.');
  assert((await m.get('posts/'+id+'?staff=1')).discussion.some(x=>x.internal));
  done('discussion');

  const maya=(await a.get('staff')).find(s=>s.name==='Maya Brooks');
  const foreign=(await outside.get('')).viewer.id;
  const beforeTriage=(await m.get('posts/'+id+'?staff=1')).post;
  await setTriage(m,id,{owner:foreign,status:'review'},400);
  await setTriage(m,id,{category:features.categories[0].id,status:'review'},400);
  assert.equal((await m.get('posts/'+id+'?staff=1')).post.version,beforeTriage.version);
  await setTriage(a,id,{owner:maya.id,status:'planned',priority:'high',tags:['Quarterly','Audit']});
  await setTriage(a,id,{status:'complete',version:beforeTriage.version},409);
  await setTriage(c,id,{status:'complete'},403);
  const triaged=(await m.get('posts/'+id+'?staff=1')).post;
  assert.equal(triaged.priority,'high');assert.deepEqual(triaged.tags,['Quarterly','Audit']);assert.equal(triaged.owner_id,maya.id);
  const publicResult=(await anon.get('posts/'+id)).post;
  assert.equal(publicResult.status,'planned');assert.equal(publicResult.category,'Shipping');
  for(const key of ['owner_id','owner','priority','tags'])assert(!(key in publicResult));
  assert((await a.get('activity')).activity.some(x=>x.subject_id===id&&x.actor==='Aria Mercer'&&x.at));
  done('triage');

  const same=await create(c,b.id,'Duplicate response '+suffix);
  const other=await create(a,features.id,'Wrong board '+suffix);
  const sourceComment=await newcomer.post(`posts/${same.id}/comments`,{body:'Original duplicate comment.',parent:null,internal:false});
  await newcomer.post(`posts/${same.id}/vote`,{active:true});
  const sourceVersion=(await a.get('posts/'+same.id+'?staff=1')).post.version;
  const mergeValue={target:id,version:sourceVersion,targetVersion:triaged.version};
  await a.post(`posts/${same.id}/merge`,{...mergeValue,target:other.id,targetVersion:1},400);
  await a.post(`posts/${same.id}/merge`,{...mergeValue,target:same.id,targetVersion:sourceVersion},400);
  await a.post(`posts/${same.id}/merge`,mergeValue);
  await a.post(`posts/${same.id}/merge`,mergeValue,409);
  post=await c.get('posts/'+same.id);
  assert.equal(post.post.id,id);assert.equal(post.post.votes,2);assert(post.discussion.some(x=>x.id===sourceComment.id));
  await c.post(`posts/${id}/vote`,{active:false});
  assert.equal((await c.get('posts/'+id)).post.votes,1);
  await c.post(`posts/${id}/vote`,{active:true});
  const third=await create(a,b.id,'Another duplicate '+suffix);
  const canonical=await a.get('posts/'+id+'?staff=1');
  await a.post(`posts/${third.id}/merge`,{target:same.id,version:1,targetVersion:canonical.merged[0].version},400);
  await a.post(`posts/${id}/merge`,{target:third.id,version:canonical.post.version,targetVersion:1},409);
  await a.post(`posts/${same.id}/unmerge`,{target:id,version:canonical.merged[0].version,targetVersion:canonical.post.version});
  const separate=await c.get('posts/'+same.id);
  assert.equal(separate.post.id,same.id);assert.equal(separate.post.votes,2);assert(separate.discussion.some(x=>x.id===sourceComment.id));
  assert.equal((await c.get('posts/'+id)).post.votes,1);
  assert(!(await c.get('posts/'+id)).discussion.some(x=>x.id===sourceComment.id));
  done('merge');

  const buf=Buffer.from('fictional exact bytes\nسلام\n');
  const form={name:'details.txt',mime:'text/plain',data:buf.toString('base64')};
  const file=await c.post(`posts/${id}/files`,form);
  const duplicateFile=await c.post(`posts/${id}/files`,{...form,data:Buffer.from('different bytes\n').toString('base64')});
  assert.notEqual(duplicateFile.id,file.id);
  assert.deepEqual(await anon.get('files/'+file.id),buf);
  const dl=await anon.request('files/'+file.id);
  assert.equal(dl.response.headers.get('content-type'),'text/plain');
  assert.match(dl.response.headers.get('content-disposition'),/details\.txt/);
  await c.post(`posts/${id}/files`,{...form,mime:'application/pdf'},400);
  await c.post(`posts/${id}/files`,{...form,data:Buffer.alloc(2097153,65).toString('base64')},400);
  const secretFile=await a.post(`posts/${privatePost.id}/files`,form);
  await anon.get('files/'+secretFile.id,404);
  assert.deepEqual(await newcomer.get('files/'+secretFile.id),buf);
  await newcomer.request('files/'+file.id,{method:'DELETE',status:403});
  await c.request('files/'+duplicateFile.id,{method:'DELETE'});
  await anon.get('files/'+duplicateFile.id,404);

  const largePost=await create(a,b.id,'Paged attachments '+suffix);
  const largeDuplicate=await create(a,b.id,'Paged duplicate '+suffix);
  const expectedAttachments=[];
  for(let i=0;i<10;i++) {
    const postId=i<5?largePost.id:largeDuplicate.id;
    const result=await a.post(`posts/${postId}/files`,{...form,name:`document-${i}.txt`});
    expectedAttachments.push(result.id);
  }
  const source=(await a.get(`posts/${largeDuplicate.id}?staff=1`)).post;
  const target=(await a.get(`posts/${largePost.id}?staff=1`)).post;
  await a.post(`posts/${source.id}/merge`,{target:target.id,version:source.version,targetVersion:target.version});
  const firstFiles=await anon.get(`posts/${target.id}`);
  assert.equal(firstFiles.attachmentsAfter,expectedAttachments[7]);
  await a.request(`files/${firstFiles.attachmentsAfter}`,{method:'DELETE'});
  await anon.get(`posts/${target.id}?attachmentsAfter=${firstFiles.attachmentsAfter}`,409);
  const freshFiles=await anon.get(`posts/${target.id}`);
  const later=await anon.get(`posts/${target.id}?attachmentsAfter=${freshFiles.attachmentsAfter}`);
  assert.deepEqual([...freshFiles.attachments,...later.attachments].map(file=>file.id),expectedAttachments.filter(id=>id!==firstFiles.attachmentsAfter));
  done('files');

  const getVersion=async id=>(await a.get('posts/'+id+'?staff=1')).post.version;
  const v=await getVersion(id);
  await c.post(`posts/${id}/archive`,{version:v,archived:true},409);
  await a.post(`posts/${id}/archive`,{version:v-1,archived:true},409);
  await a.post(`posts/${id}/archive`,{version:v,archived:true});
  await anon.get('posts/'+id,404);
  await anon.get('files/'+file.id,404);
  assert(!(await anon.get('roadmap')).posts.some(x=>x.id===id));
  assert((await a.get('posts?staff=1&archived=1')).posts.some(x=>x.id===id));
  await a.post(`posts/${id}/archive`,{version:await getVersion(id),archived:false});
  assert.equal((await anon.get('posts/'+id)).post.comments,2);
  assert.deepEqual(await anon.get('files/'+file.id),buf);
  const unengaged=await create(c,b.id,'Author can remove '+suffix);
  await c.post(`posts/${unengaged.id}/archive`,{version:1,archived:true});
  await anon.get('posts/'+unengaged.id,404);
  done('archive');

  for(const status of ['review','planned','progress','complete']){
    await setTriage(a,id,{status});
    const cards=(await anon.get('roadmap?board='+b.id)).posts;
    assert.equal(cards.find(p=>p.id===id).status,status);
    assert(cards.every(p=>p.board===b.name));
  }
  assert(!(await anon.get('roadmap')).posts.some(p=>[privatePost.id,unengaged.id].includes(p.id)));
  assert.equal((await anon.get('roadmap?board='+b.id+'&status=closed')).posts.length,0);

  const roadmapTitle='Roadmap sample '+suffix;
  const restrictedCard=await create(a,restricted.id,roadmapTitle+' partner');
  await setTriage(a,restrictedCard.id,{status:'review'});
  const roadmapCapacity=12;
  const expectedCards={review:[],progress:[]};
  for(const [status,ids] of Object.entries(expectedCards)){
    for(let i=0;i<=roadmapCapacity;i++){
      const post=await create(a,b.id,`${roadmapTitle} ${status} ${i}`);
      await setTriage(a,post.id,{status});
      ids.push(post.id);
    }
  }
  const roadmapQuery='roadmap?'+new URLSearchParams({q:roadmapTitle});
  const firstRoadmap=await anon.get(roadmapQuery);
  const nextRoadmap=await anon.get(roadmapQuery+'&page=2');
  assert.equal(firstRoadmap.pageSize,roadmapCapacity);
  assert.equal(firstRoadmap.total,2*(roadmapCapacity+1));
  assert.equal(firstRoadmap.posts.length,2*roadmapCapacity);
  assert.equal(nextRoadmap.page,2);
  assert.equal(nextRoadmap.posts.length,2);
  const pagedCards=[...firstRoadmap.posts,...nextRoadmap.posts];
  assert(!pagedCards.some(p=>p.id===restrictedCard.id));
  for(const card of pagedCards){
    assert.deepEqual(Object.keys(card).sort(),['board','id','status','title','voted','votes']);
  }
  for(const [status,ids] of Object.entries(expectedCards)){
    const first=firstRoadmap.posts.filter(p=>p.status===status);
    const next=nextRoadmap.posts.filter(p=>p.status===status);
    assert.equal(first.length,roadmapCapacity);
    assert.equal(next.length,1);
    assert.deepEqual([...first,...next].map(p=>p.id).sort(),ids.sort());
  }
  await anon.get(`roadmap?board=${restricted.id}&page=2`,404);
  done('roadmap');

  const notes={title:'Shipping updates '+suffix,body:'**Shipping improvements**\n\n- A new tracking option is available.',kind:'new',labels:['Shipping'],posts:[id]};
  await c.post('releases',notes,403);
  await a.post('releases',{...notes,posts:[privatePost.id]},400);
  const entry=await m.post('releases',notes);
  await anon.get('releases/'+entry.id,404);
  const draft=await m.get('releases/'+entry.id+'?staff=1');
  assert.equal(draft.body,notes.body);assert.deepEqual(draft.labels,notes.labels);
  assert.equal(draft.links[0].id,id);
  await m.post('releases/'+entry.id,{...notes,title:'x',version:draft.version},400);
  await m.post('releases/'+entry.id+'/publication',{version:draft.version,published:true});
  const published=await anon.get('releases/'+entry.id);
  assert(published.published_at);
  await m.post('releases/'+entry.id+'/publication',{version:draft.version,published:false},409);
  await m.post('releases/'+entry.id+'/publication',{version:published.version,published:false});
  await anon.get('releases/'+entry.id,404);
  assert.equal((await m.get('releases/'+entry.id+'?staff=1')).title,notes.title);
  // Deleting: only what customers cannot see, only by those who edit releases, and never over a newer change.
  const drop=(who,release,version,status)=>who.post('releases/'+release+'/delete',{version},status);
  const withdrawn=await m.get('releases/'+entry.id+'?staff=1');
  await drop(c,entry.id,withdrawn.version,403);
  await drop(anon,entry.id,withdrawn.version,401);
  await m.post('releases/'+entry.id+'/delete',{},400);
  await drop(m,entry.id,withdrawn.version-1,409);
  await m.post('releases/'+entry.id+'/publication',{version:withdrawn.version,published:true});
  const live=await m.get('releases/'+entry.id+'?staff=1');
  await drop(m,entry.id,withdrawn.version,409);
  await drop(m,entry.id,live.version,409);
  assert.equal((await anon.get('releases/'+entry.id)).title,notes.title);
  await m.post('releases/'+entry.id+'/publication',{version:live.version,published:false});
  const gone=await m.get('releases/'+entry.id+'?staff=1');
  await drop(m,entry.id,gone.version);
  await m.get('releases/'+entry.id+'?staff=1',404);
  await drop(m,entry.id,gone.version,404);
  await m.post('releases/'+entry.id,{...notes,version:gone.version},404);
  assert.equal((await m.get('posts/'+id)).post.id,id);
  const written=(await m.get('activity')).activity.filter(row=>row.subject_id===entry.id&&row.action.startsWith('Deleted'));
  assert.deepEqual(written.map(row=>row.action),[`Deleted the release “${notes.title}”`]);
  const unseen=await m.post('releases',notes);
  await drop(m,unseen.id,(await m.get('releases/'+unseen.id+'?staff=1')).version);
  await m.get('releases/'+unseen.id+'?staff=1',404);
  done('changelog');

  const follower=await c.get('notices');
  assert.equal(follower.filter(n=>n.post_id===id&&n.event==='comment').length,1);
  assert.equal(follower.filter(n=>n.post_id===id&&n.event==='status').length,5);
  assert.equal((await m.get('notices')).filter(n=>n.post_id===id&&n.event==='assignment').length,1);
  // Someone who takes no part hears only that the post arrived.
  assert.deepEqual((await a.get('notices')).filter(n=>n.post_id===id).map(n=>n.event),['post']);
  const notice=follower.find(n=>n.post_id===id);
  await c.post('notices/'+notice.id,{});
  assert((await c.get('notices')).find(n=>n.id===notice.id).read_at);
  await newcomer.post(`posts/${privatePost.id}/follow`,{active:true});
  await setTriage(m,privatePost.id,{status:'progress'});
  const hidden=(await newcomer.get('notices')).find(n=>n.post_id===privatePost.id);
  assert(hidden);
  rb=(await a.get('')).boards.find(x=>x.id===restricted.id);
  await a.post(`boards/${rb.id}/grants`,{account:signed.viewer.id,active:false,version:rb.version});
  assert(!(await newcomer.get('notices')).some(n=>n.id===hidden.id));
  await newcomer.post('notices/'+hidden.id,{},404);
  await newcomer.get('files/'+secretFile.id,404);
  done('notifications');

  const assigned=await create(a,b.id,'Separate assignment '+suffix);
  await setTriage(a,assigned.id,{owner:(await m.get('')).viewer.id});
  const assignment=(await m.get('notices')).find(n=>n.post_id===assigned.id&&n.event==='assignment');
  assert.ok(assignment);
  const discussionPost=await create(m,b.id,'Discussion notifications '+suffix);
  const duplicate=await create(m,b.id,'Duplicate discussion notifications '+suffix);
  const addDiscussionComment=(post,body,parent=null)=>newcomer.post(`posts/${post}/comments`,{body,parent,internal:false,key:randomUUID()});
  const original=await addDiscussionComment(discussionPost.id,'The main discussion has a new update.');
  const duplicateComment=await addDiscussionComment(duplicate.id,'The duplicate has a related update.');
  const unread=(inbox,post)=>inbox.filter(n=>n.post_id===post&&n.event==='comment'&&!n.read_at);
  const beforeMerge=await m.get('notices');
  assert.equal(unread(beforeMerge,discussionPost.id).length,1);
  assert.equal(unread(beforeMerge,duplicate.id).length,1);
  const mergeVersions=async()=>({
    target:discussionPost.id,version:await getVersion(duplicate.id),targetVersion:await getVersion(discussionPost.id),
  });
  const merge=async()=>a.post(`posts/${duplicate.id}/merge`,await mergeVersions());
  const unmerge=async()=>a.post(`posts/${duplicate.id}/unmerge`,await mergeVersions());
  await merge();
  const mergedInbox=await m.get('notices');
  assert.equal(unread(mergedInbox,discussionPost.id).length,1);
  for(const post of [discussionPost,duplicate]) {
    const [notice]=unread(beforeMerge,post.id);
    await m.post(`notices/${notice.id}`,{},404);
  }
  await unmerge();
  const restored=await m.get('notices');
  assert.equal(unread(restored,discussionPost.id).length,1);
  assert.equal(unread(restored,duplicate.id).length,1);
  await merge();
  sql(`INSERT INTO notifications(workspace_id,account_id,post_id,event,created_at)
    SELECT n.workspace_id,n.account_id,n.post_id,'status',n.created_at+fixture.i*interval '1 microsecond'
    FROM notifications n CROSS JOIN generate_series(1,98) fixture(i) WHERE n.id='${assignment.id}'`);
  const atCapacity=await m.get('notices');
  assert.equal(atCapacity.length,100);
  assert(atCapacity.some(n=>n.id===assignment.id));
  const mergedNotices=unread(atCapacity,discussionPost.id);
  assert.equal(mergedNotices.length,1);
  const [oldNotice]=mergedNotices;

  const bodies=['The layout works for our team.','A short label would help.','Please include this in the release notes.'];
  const saved=await Promise.all(bodies.map(body=>addDiscussionComment(discussionPost.id,body)));
  const duplicateReply=await addDiscussionComment(discussionPost.id,'A reply to the original duplicate.',duplicateComment.id);
  const mergedDiscussion=await m.get(`posts/${discussionPost.id}?staff=1`);
  assert.deepEqual(new Set(mergedDiscussion.discussion.map(row=>row.id)),
    new Set([original.id,duplicateComment.id,duplicateReply.id,...saved.map(row=>row.id)]));
  assert.deepEqual(saved.map(row=>mergedDiscussion.discussion.find(comment=>comment.id===row.id)?.body),bodies);
  const refreshed=await m.get('notices');
  assert(refreshed.some(n=>n.id===assignment.id));
  const refreshedNotices=unread(refreshed,discussionPost.id);
  assert.equal(refreshedNotices.length,1);
  const [currentNotice]=refreshedNotices;
  assert.deepEqual(sql(`SELECT n.post_id FROM notifications n JOIN notifications a ON a.id='${assignment.id}'
    WHERE n.workspace_id=a.workspace_id AND n.account_id=a.account_id AND n.event='comment'
      AND n.read_at IS NULL AND n.post_id IN ('${discussionPost.id}','${duplicate.id}')`).trim().split('\n').sort(),
    [discussionPost.id,duplicate.id].sort());
  assert.notEqual(currentNotice.id,oldNotice.id);
  await m.post(`notices/${oldNotice.id}`,{},404);
  assert.deepEqual(unread(await m.get('notices'),discussionPost.id),[currentNotice]);
  sql(`DELETE FROM notifications WHERE post_id='${assigned.id}' AND event='status'`);
  await unmerge();
  const split=await m.get('notices');
  assert.equal(unread(split,discussionPost.id).length,1);
  assert.deepEqual(unread(split,duplicate.id).map(n=>n.id),[currentNotice.id]);
  assert.deepEqual(new Set((await m.get(`posts/${duplicate.id}`)).discussion.map(row=>row.id)),
    new Set([duplicateComment.id,duplicateReply.id]));
  assert.deepEqual(new Set((await m.get(`posts/${discussionPost.id}`)).discussion.map(row=>row.id)),
    new Set([original.id,...saved.map(row=>row.id)]));
  await merge();
  const remerged=unread(await m.get('notices'),discussionPost.id);
  assert.equal(remerged.length,1);
  const [remergedNotice]=remerged;
  for(const post of [discussionPost,duplicate]) {
    const [notice]=unread(split,post.id);
    await m.post(`notices/${notice.id}`,{},404);
  }
  assert.deepEqual(unread(await m.get('notices'),discussionPost.id),[remergedNotice]);
  await m.post(`notices/${remergedNotice.id}`,{});
  const acknowledged=await m.get('notices');
  assert(acknowledged.find(n=>n.id===remergedNotice.id)?.read_at);
  assert.equal(unread(acknowledged,discussionPost.id).length,0);
  await addDiscussionComment(discussionPost.id,'An update after reading the discussion.');
  const afterRead=await m.get('notices');
  assert(afterRead.find(n=>n.id===remergedNotice.id)?.read_at);
  assert.equal(unread(afterRead,discussionPost.id).length,1);
  await unmerge();
  const splitAfterRead=await m.get('notices');
  assert.equal(unread(splitAfterRead,discussionPost.id).length,1);
  assert.equal(unread(splitAfterRead,duplicate.id).length,0);
  done('merged comment notices stay bounded and preserve assignment visibility');

  assert.equal((await a.get('members')).total,200);
  const query=await a.get('members?q=Maya+Brooks');
  assert.equal(query.total,1);
  const change=(actor,id,value,status=200)=>actor.post('members/'+id,value,status);
  const admin=(await a.get('members?q=admin%40lumen.example')).members[0];
  await change(a,admin.id,{version:admin.version,active:false,role:'contributor'},409);
  await change(m,admin.id,{version:admin.version,active:false,role:'contributor'},403);
  await change(a,foreign,{version:1,active:false,role:'customer'},404);
  const old=await m.get('');
  await change(a,maya.id,{version:query.members[0].version,active:true,role:'contributor'});
  assert.equal((await m.get('')).viewer.role,'contributor');
  const kept=await a.post('releases',{...notes,posts:[]});
  await drop(m,kept.id,1,403);
  assert.equal((await a.get('releases/'+kept.id+'?staff=1')).title,notes.title);
  await putTriage(m,id,{version:await getVersion(id),status:'progress',priority:'normal',owner:null,category:category.id,tags:[]},403);
  const edited=(await a.get('members?q=Maya+Brooks')).members[0];
  await change(a,maya.id,{version:edited.version,active:false,role:'manager'});
  assert.equal((await m.request('',{cookieOverride:m.cookie()})).result.viewer,null);
  await putTriage(m,id,{version:1,status:'progress',priority:'normal',owner:null,category:null,tags:[]},401);
  assert.equal(old.viewer.id,maya.id);
  done('people');

  const risky=await create(a,b.id,'=Report "'+suffix+'"',{body:'CSV quoting, and a newline\nSecond line.'});
  for(let i=0;i<13;i++)await create(a,b.id,'Batch '+suffix+' '+i);
  const exportRows=(await a.get('export?board='+b.id+'&q=batch+'+suffix)).toString();
  assert.equal(exportRows.split('\r\n').filter(x=>x.startsWith('"Batch')).length,13);
  const riskyCsv=(await a.get('export?board='+b.id+'&q=report+%22'+suffix)).toString();
  assert(riskyCsv.includes('"\'=Report ""'+suffix+'"""') && riskyCsv.includes('newline\nSecond line.'));
  const all=(await a.get('export')).toString();
  assert(all.includes('Batch '+suffix)&&all.includes('Internal launch readiness review')&&!all.includes('Northstar confidential feedback'));
  await outside.get('export?board='+b.id,404);
  await anon.get('export',401);
  await c.get('activity',403);
  assert((await a.get('activity')).activity.some(x=>x.subject_id===risky.id&&x.actor&&x.at));
  done('reports');
  return {id,category:category.id,board:b.id,title:fixture.title,expectedBoardName:b.name};
}
async function withoutAccess(actor,path,status){await actor.get(path,status);}
