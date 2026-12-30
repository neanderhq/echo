import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { galleryBrowser } from './gallery-browser.mjs';
import { expect } from '@playwright/test';
import { demoPassword } from './check-feedback.mjs';

const desktop={width:1440,height:900};
const phone={width:375,height:812};
const output='test-results';
const dialog=(page)=>page.getByRole('dialog');

async function checkWidth(page){
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page exceeds the viewport');
  if(await dialog(page).count())assert(await dialog(page).evaluate(el=>el.scrollWidth<=el.clientWidth+1),'dialog content exceeds its width');
}
// The team's sign-in form shows at the address that needs it.
async function signIn(page,email){
  await expect(page.locator('[data-ui=brand-mark]')).toHaveCSS('width','44px');
  await expect(page.locator('[data-ui=brand-mark] svg')).toHaveCSS('width','24px');
  await expect(page.locator('[data-ui=brand-name]')).toHaveCSS('font-size','28px');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password',{exact:true}).fill(demoPassword);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.locator('[data-app-shell]')).toBeVisible();
}
// A customer who already has a password, recognized on the public page.
async function identify(page,origin,email){
  const response=await page.request.post(origin+'/api/portal/lumen/auth/login',{headers:{Origin:origin},data:{email,password:demoPassword}});
  await expect(response).toBeOK();
  await page.reload();
  await expect(page.getByRole('button',{name:/^Your menu/})).toBeVisible();
}
async function assertNoTeamControls(page){
  await expect(page.getByRole('button',{name:/^(Sign in|Edit details|Archive post)$/})).toHaveCount(0);
  await expect(page.locator('a[href*="/staff"]')).toHaveCount(0);
  await expect(page.getByText('Neander Customer Feedback')).toHaveCount(0);
}
async function capture(page,name) {
  await checkWidth(page);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations()
      .filter(animation => animation instanceof CSSTransition)
      .map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.screenshot({path:`${output}/${name}.png`});
}
async function goto(page,origin,path=''){
  await page.goto(origin+'/w/lumen'+path);
  await expect(page.getByRole('main')).toBeVisible();
}
async function choose(page, scope, field, option){
  await scope.getByRole('combobox',{name:field,exact:true}).click();
  await page.getByRole('option',{name:option,exact:true}).click();
}
async function chooseByKey(page,scope,field,key,option){
  const picker=scope.getByRole('combobox',{name:field,exact:true});
  await activate(page,picker);
  await expect(page.getByRole('option',{selected:true})).toBeFocused();
  await page.keyboard.press(key);
  await expect(page.getByRole('option',{name:option,exact:true})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker).toContainText(option);
}
async function focusWithin(page,locator,max=65){
  for(let i=0;i<max;i++){
    if(await locator.evaluate(node=>node===document.activeElement))return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Could not reach a required control using Tab.');
}
async function activate(page,locator,key='Enter'){
  await focusWithin(page,locator);
  await page.keyboard.press(key);
}
async function pick(page,name,item,byKey=false){
  const more=page.getByRole('button',{name:'More actions for '+name,exact:true}), choice=page.getByRole('menuitem',{name:item,exact:true});
  if(!byKey){await more.click();return choice.click();}
  await activate(page,more);
  // The menu moves a moment after the key, so each step is awaited. Otherwise a second key goes past the choice.
  const at=()=>page.evaluate(()=>document.activeElement?.getAttribute('role')==='menuitem'?document.activeElement.textContent:'');
  await expect.poll(at).not.toBe('');
  for(let i=0;i<9&&!await choice.evaluate(node=>node===document.activeElement);i++){
    const before=await at();
    await page.keyboard.press('ArrowDown');
    await expect.poll(at).not.toBe(before);
  }
  await expect(choice).toBeFocused();
  await page.keyboard.press('Enter');
}
async function type(page,locator,value){
  await focusWithin(page,locator);
  await page.keyboard.type(value);
}

export async function checkBrowser(origin) {
  let sequence=0;
  const nonce=()=>String(++sequence).padStart(8,'0');
  await mkdir(output,{recursive:true});
  const browser=await galleryBrowser();
  const errors=[];
  const track=page=>{
    page.setDefaultTimeout(9000);
    page.on('pageerror',err=>errors.push(err.message));
  };
  try {
    const publicContext=await browser.newContext({viewport:desktop});
    const portal=await publicContext.newPage();
    track(portal);
    // The browser tab shows the product's mark on every page, without signing in.
    for(const path of ['/','/w/lumen','/w/lumen/staff','/embed/lumen','/not-a-page']){
      await portal.goto(origin+path);
      const icons=await portal.locator('link[rel="icon"],link[rel="apple-touch-icon"]').evaluateAll(links=>links.map(link=>[link.getAttribute('href'),link.type,link.sizes.value]));
      assert.deepEqual(icons.map(([,,size])=>size),['any','16x16','32x32','48x48','180x180'],path);
      for(const [href,type] of icons){const file=await portal.request.get(origin+href);assert.deepEqual([file.status(),file.headers()['content-type']],[200,type],href);}
    }
    assert.equal((await portal.request.get(origin+'/favicon.ico')).status(),200);
    await goto(portal,origin);
    await expect(portal.getByRole('heading',{name:'Help shape what’s next.'})).toBeVisible();
    await expect(portal.getByRole('link',{name:'A calmer notifications inbox'})).toBeVisible();
    await capture(portal,'portal-desktop');
    await assertNoTeamControls(portal);
    await portal.getByRole('button',{name:'New post'}).click();
    await expect(dialog(portal).getByRole('heading',{name:'Share feedback'})).toBeVisible();
    await portal.keyboard.press('Escape');
    await expect(portal.getByRole('button',{name:'New post'})).toBeFocused();
    await portal.getByRole('link',{name:'Roadmap',exact:true}).click();
    await expect(portal.getByText('What we’re working on')).toBeVisible();
    await expect(portal.getByRole('link',{name:'Printable weekly overview'})).toBeVisible();
    await capture(portal,'roadmap-desktop');
    const cards=portal.locator('.roadmap-card'), boardFilter=portal.getByRole('combobox',{name:'Board'});
    await expect(cards.first()).toBeVisible();
    const everything=await cards.count();
    await boardFilter.click();
    await portal.getByRole('option',{name:'Integrations'}).click();
    // While the shorter list loads there are no cards at all.
    await expect.poll(async()=>{const now=await cards.count();return now>0&&now<everything;}).toBe(true);
    const narrowed=await cards.count();
    await portal.reload();
    await expect(boardFilter).toHaveText('Integrations');
    await expect(cards).toHaveCount(narrowed);
    await portal.goBack();
    await expect(cards).toHaveCount(everything);
    await portal.getByRole('link',{name:'Changelog',exact:true}).click();
    await expect(portal.getByRole('link',{name:'Deadlines in your local time'})).toBeVisible();
    await capture(portal,'changelog-desktop');
    await publicContext.close();

    const customerContext=await browser.newContext({viewport:phone,isMobile:true,hasTouch:true});
    const customer=await customerContext.newPage();
    track(customer);
    await goto(customer,origin);
    await identify(customer,origin,'alex@customer.example');
    const title='Phone feedback '+nonce();
    await customer.getByRole('button',{name:'New post'}).click();
    let modal=dialog(customer);
    await choose(customer,modal,'Board','Feature requests');
    await modal.getByLabel('Title',{exact:true}).fill('    ');
    await modal.getByLabel('Details').fill('A full explanation to exercise the server-side title validation.');
    await modal.getByRole('button',{name:'Create post'}).click();
    await expect(modal.getByRole('alert')).toContainText('Title');
    await expect(modal.getByLabel('Details')).toHaveValue('A full explanation to exercise the server-side title validation.');
    await capture(customer,'phone-validation');
    await modal.getByLabel('Title',{exact:true}).fill(title);
    await modal.getByRole('button',{name:'Create post'}).click();
    await expect(customer.getByRole('heading',{name:title})).toBeVisible();
    await expect(customer.getByRole('button',{name:'Remove vote for '+title+', 1 votes'})).toBeVisible();
    await customer.getByRole('button',{name:'Remove vote for '+title+', 1 votes'}).click();
    await customer.getByRole('button',{name:'Vote for '+title+', 0 votes'}).click();
    await customer.getByLabel('Your comment').fill('Confirmed on a phone viewport.');
    await customer.getByRole('button',{name:'Post comment',exact:true}).click();
    // The words also stand in the field while they are sent, so an empty field says that they arrived.
    await expect(customer.getByLabel('Your comment')).toHaveValue('');
    await expect(customer.getByText('Confirmed on a phone viewport.')).toBeVisible();
    await customer.reload();
    await expect(customer.getByText('Confirmed on a phone viewport.')).toBeVisible();
    await expect(customer.getByRole('button',{name:'Remove vote for '+title+', 1 votes'})).toBeVisible();
    await capture(customer,'phone-feedback');
    console.log('PASS public-phone');
    const phonePostURL=customer.url();

    const kbPublic=await browser.newContext({viewport:desktop});
    const keyboard=await kbPublic.newPage();
    track(keyboard);
    await goto(keyboard,origin);
    await identify(keyboard,origin,'alex@customer.example');
    const keyboardTitle='Keyboard feedback '+nonce();
    await activate(keyboard,keyboard.getByRole('button',{name:'New post'}));
    modal=dialog(keyboard);
    await type(keyboard,modal.getByLabel('Title',{exact:true}),keyboardTitle);
    await type(keyboard,modal.getByLabel('Details'),'Created with keyboard navigation and a visible focus indicator.');
    await activate(keyboard,modal.getByRole('button',{name:'Create post'}));
    await expect(keyboard.getByRole('heading',{name:keyboardTitle})).toBeVisible();
    await type(keyboard,keyboard.getByLabel('Your comment'),'Keyboard comment persisted.');
    await activate(keyboard,keyboard.getByRole('button',{name:'Post comment',exact:true}));
    await expect(keyboard.getByText('Keyboard comment persisted.')).toBeVisible();
    await activate(keyboard,keyboard.getByRole('link',{name:'Back to feedback'}));
    const search=keyboard.getByRole('searchbox',{name:'Search feedback'});
    await type(keyboard,search,keyboardTitle);
    await keyboard.keyboard.press('Enter');
    await expect(keyboard.getByText('1 result for')).toBeVisible();
    await expect(keyboard.getByRole('link',{name:keyboardTitle})).toBeVisible();
    await focusWithin(keyboard,keyboard.getByRole('link',{name:keyboardTitle}));
    assert(await keyboard.getByRole('link',{name:keyboardTitle}).evaluate(el=>getComputedStyle(el).textDecorationLine==='underline'));
    await capture(keyboard,'keyboard-focus');
    await focusWithin(keyboard,search);
    await keyboard.keyboard.press('End');
    await keyboard.keyboard.type(' unmatched');
    await keyboard.keyboard.press('Enter');
    await expect(keyboard.getByRole('heading',{name:'No matching feedback'})).toBeVisible();
    await capture(keyboard,'portal-empty');
    console.log('PASS keyboard-public');
    await kbPublic.close();

    const adminContext=await browser.newContext({viewport:phone,isMobile:true,hasTouch:true});
    const staff=await adminContext.newPage();
    track(staff);
    await goto(staff,origin,'/staff');
    await expect(staff.getByRole('heading',{name:'Welcome back'})).toBeVisible();
    await signIn(staff,'admin@lumen.example');
    await expect(staff.getByRole('heading',{name:'Dashboard'})).toBeVisible();
    await expect(staff.getByRole('heading',{name:'Top-voted ideas'})).toBeVisible();
    // A signed-in team member sees the same public page as everyone else.
    await goto(staff,origin);
    await expect(staff.getByRole('link',{name:'A calmer notifications inbox'})).toBeVisible();
    await assertNoTeamControls(staff);
    await expect(staff.getByText('Team ideas')).toHaveCount(0);
    await staff.goto(origin+'/');
    await expect(staff).toHaveURL(origin+'/w/lumen/staff');
    await checkWidth(staff);
    const postId=phonePostURL.split('/').at(-1);
    const noticesURL=origin+'/api/portal/lumen/notices';
    const commentOnPhonePost=async body=>{
      const response=await staff.request.post(origin+`/api/echo/lumen/posts/${postId}/comments`,{
        headers:{Origin:origin},data:{body,parent:null,internal:false},
      });
      await expect(response).toBeOK();
    };
    const isInboxResponse=response=>response.url()===noticesURL&&response.request().method()==='GET';
    const unreadComment=notices=>notices.find(n=>n.post_id===postId&&n.event==='comment'&&!n.read_at);
    await commentOnPhonePost('The team has an update on this feedback.');
    const [openedInbox]=await Promise.all([
      customer.waitForResponse(isInboxResponse),
      customer.getByRole('button',{name:'Notifications',exact:true}).click(),
    ]);
    const staleNotice=unreadComment(await openedInbox.json());
    assert.ok(staleNotice);
    const noticeRow=dialog(customer).getByRole('listitem').filter({hasText:title});
    const markRead=noticeRow.getByRole('button',{name:'Mark read'});
    await expect(markRead).toBeVisible();
    const staleButton=await markRead.elementHandle();
    await commentOnPhonePost('The team has a newer update on this feedback.');
    const [staleAck,refreshedInbox]=await Promise.all([
      customer.waitForResponse(response=>response.url()===noticesURL+'/'+staleNotice.id&&response.request().method()==='POST'),
      customer.waitForResponse(isInboxResponse),
      markRead.click(),
    ]);
    assert.equal(staleAck.status(),404);
    const replacement=unreadComment(await refreshedInbox.json());
    assert.ok(replacement);
    assert.notEqual(replacement.id,staleNotice.id);
    await staleButton.waitForElementState('hidden');
    await expect(noticeRow).toHaveClass('unread');
    await expect(markRead).toBeEnabled();
    await expect(dialog(customer).getByRole('alert')).toHaveCount(0);
    const [replacementAck]=await Promise.all([
      customer.waitForResponse(response=>response.url().startsWith(noticesURL+'/')&&response.request().method()==='POST'),
      markRead.click(),
    ]);
    assert.equal(replacementAck.url(),noticesURL+'/'+replacement.id);
    assert.equal(replacementAck.status(),200);
    await expect(markRead).toHaveCount(0);
    console.log('PASS inbox refreshes after a stale acknowledgment');
    await customerContext.close();

    await goto(staff,origin,'/staff/post/'+postId);
    await staff.getByRole('button',{name:'Edit details'}).click();
    modal=dialog(staff);
    await choose(staff,modal,'Status','Planned');
    await choose(staff,modal,'Priority','High');
    await modal.getByLabel('Tags').fill('Phone dashboard');
    // The focused input scrolls into view on mobile. Settle the dialog before capture.
    await modal.getByLabel('Tags').evaluate(input =>
      input.scrollIntoView({behavior:'instant',block:'center'}));
    await capture(staff,'phone-triage');
    await modal.getByRole('button',{name:'Save details'}).click();
    await expect(staff.getByText('Phone dashboard')).toBeVisible();
    await pick(staff,title,'Merge duplicate');
    modal=dialog(staff);
    await modal.getByLabel('Find a post').fill('Printable weekly');
    await modal.getByRole('button',{name:'Search',exact:true}).click();
    await choose(staff,modal,'Keep this post','Printable weekly overview');
    await modal.getByRole('button',{name:'Confirm merge'}).click();
    await expect(staff.getByRole('heading',{name:'Printable weekly overview'})).toBeVisible();
    await staff.getByRole('button',{name:'Unmerge '+title}).click();
    await dialog(staff).getByRole('button',{name:'Confirm unmerge'}).click();
    await expect(staff.getByRole('button',{name:'Unmerge '+title})).toHaveCount(0);
    await expect(staff.getByText('Duplicate restored.')).toBeVisible();
    await staff.getByRole('button',{name:'Open menu'}).click();
    await expect(dialog(staff)).toBeVisible();
    await staff.getByRole('link',{name:'Releases',exact:true}).click();
    const releaseTitle='Phone release '+nonce();
    await staff.getByRole('button',{name:'New release'}).click();
    modal=dialog(staff);
    await modal.getByLabel('Release title').fill(releaseTitle);
    await modal.getByLabel('Release notes').fill('This is a **verified** product update with a preview.');
    await modal.getByRole('button',{name:'Preview',exact:true}).click();
    // The selected choice stands out from its track in light and dark.
    const view=modal.getByRole('group',{name:'View'}), mark=view.locator('[data-slide-mark]');
    for(const [dark,surface,base] of [[false,'rgb(255, 255, 255)','rgb(245, 245, 245)'],[true,'rgb(74, 74, 74)','rgb(38, 38, 38)']]){
      const before=await view.evaluate((element,on)=>{const root=document.documentElement.classList,was=root.contains('dark');root.toggle('dark',on);return was;},dark);
      await expect(mark).toHaveCSS('background-color',surface);
      await expect(view).toHaveCSS('background-color',base);
      await view.evaluate((element,on)=>document.documentElement.classList.toggle('dark',on),before);
    }
    await expect(modal.getByRole('heading',{name:releaseTitle})).toBeVisible();
    await modal.getByRole('button',{name:'Edit',exact:true}).click();
    await modal.getByRole('button',{name:'Save draft'}).click();
    await pick(staff,releaseTitle,'Publish');
    await dialog(staff).getByRole('button',{name:'Publish now'}).click();
    await expect(staff.getByText('Release published.')).toBeVisible();
    await capture(staff,'phone-releases');
    // A published release offers no deletion. After it is unpublished it does, and the question names it.
    const more=staff.getByRole('button',{name:'More actions for '+releaseTitle,exact:true});
    await more.click();
    await expect(staff.getByRole('menuitem',{name:'Unpublish',exact:true})).toBeVisible();
    await expect(staff.getByRole('menuitem',{name:'Delete',exact:true})).toHaveCount(0);
    await staff.getByRole('menuitem',{name:'Unpublish',exact:true}).click();
    await dialog(staff).getByRole('button',{name:'Confirm unpublish'}).click();
    await expect(staff.getByText('Release returned to draft.')).toBeVisible();
    await pick(staff,releaseTitle,'Delete');
    await expect(dialog(staff)).toContainText(releaseTitle);
    await dialog(staff).getByRole('button',{name:'Cancel'}).click();
    await expect(more).toBeVisible();
    await pick(staff,releaseTitle,'Delete');
    await dialog(staff).getByRole('button',{name:'Delete release'}).click();
    await expect(staff.getByText('Release deleted.')).toBeVisible();
    await expect(more).toHaveCount(0);
    console.log('PASS staff-phone');

    const desktopStaff=await browser.newContext({viewport:desktop});
    const operator=await desktopStaff.newPage();
    track(operator);
    await goto(operator,origin,'/staff');
    await signIn(operator,'admin@lumen.example');
    const sidebar=operator.locator('[data-app-shell] > [data-app-sidebar]');
    const header=operator.locator('[data-ui=shell-header]');
    await expect(header).toHaveCSS('height','56px');
    await expect(sidebar).toHaveCSS('width','256px');
    await operator.getByRole('button',{name:'Collapse sidebar'}).click();
    await expect(sidebar).toHaveCSS('width','76px');
    const expand=operator.getByRole('button',{name:'Expand sidebar'});
    await sidebar.getByRole('link',{name:'Releases'}).click();
    await expect(operator.getByRole('button',{name:'New release'})).toBeVisible();
    await expect(expand).toBeVisible();
    await sidebar.getByRole('link',{name:'Feedback',exact:true}).click();
    await expect(operator.getByRole('heading',{name:'Feedback',exact:true})).toBeVisible();
    await expand.focus();
    await operator.keyboard.press('Enter');
    await expect(sidebar).toHaveCSS('width','256px');
    await expect(operator.getByRole('combobox',{name:'Board'})).toContainText('All boards');
    await capture(operator,'staff-desktop');
    // Two quick choices both count, also before the first list has loaded.
    await operator.getByRole('button',{name:'Status: All statuses'}).click();
    await operator.getByRole('menuitemcheckbox',{name:'Planned'}).evaluate(first=>{first.click();[...document.querySelectorAll('[role=menuitemcheckbox]')].find(item=>item.textContent.includes('In progress')).click();});
    await expect(operator.locator('[data-multi-select]')).toHaveText('2 statuses');
    await expect(operator).toHaveURL(/status=planned(,|%2C)progress/);
    await operator.getByRole('menuitem',{name:'Clear'}).click();
    await operator.keyboard.press('Escape');
    await expect(operator).not.toHaveURL(/status=/);
    await type(operator,operator.getByRole('searchbox',{name:'Search feedback'}),title);
    await operator.keyboard.press('Enter');
    await expect(operator.getByRole('link',{name:title,exact:true})).toBeVisible();
    await activate(operator,operator.getByRole('link',{name:title,exact:true}));
    await activate(operator,operator.getByRole('button',{name:'Edit details'}));
    modal=dialog(operator);
    await chooseByKey(operator,modal,'Status','i','In progress');
    await activate(operator,modal.getByRole('button',{name:'Save details'}));
    await expect(operator.getByRole('dialog',{name:'Edit details'})).toHaveCount(0);
    await expect(operator.getByRole('button',{name:'Edit details'})).toBeFocused();
    await expect(operator.getByRole('dialog',{name:title}).getByText('In progress',{exact:true})).toBeVisible();
    await capture(operator,'staff-post-drawer');
    await operator.keyboard.press('Escape');
    await expect(operator.getByRole('dialog')).toHaveCount(0);
    await expect(operator.getByRole('link',{name:title,exact:true})).toBeFocused();
    await activate(operator,operator.getByRole('link',{name:'Releases',exact:true}));
    await expect(operator.getByRole('navigation',{name:'Breadcrumb'}).locator('[aria-current]')).toHaveText('Releases');
    await activate(operator,operator.getByRole('button',{name:'New release'}));
    modal=dialog(operator);
    const keyboardRelease='Keyboard release '+nonce();
    await type(operator,modal.getByLabel('Release title'),keyboardRelease);
    await type(operator,modal.getByLabel('Release notes'),'Release written and saved using the keyboard.');
    await activate(operator,modal.getByRole('button',{name:'Save draft'}));
    await expect(operator.getByRole('button',{name:'New release'})).toBeFocused();
    await pick(operator,keyboardRelease,'Publish',true);
    await activate(operator,dialog(operator).getByRole('button',{name:'Publish now'}));
    await expect(operator.getByText('Release published.')).toBeVisible();
    await capture(operator,'staff-releases');
    await activate(operator,operator.getByRole('link',{name:'Settings',exact:true}));
    await activate(operator,operator.getByRole('navigation',{name:'Settings'}).getByRole('link',{name:'Boards'}));
    await expect(operator.getByRole('navigation',{name:'Breadcrumb'})).toHaveText('SettingsBoards');
    const boardButton=operator.getByRole('button',{name:'New board'});
    await activate(operator,boardButton);
    modal=dialog(operator);
    await focusWithin(operator,modal.getByRole('button',{name:'Save board'}));
    await operator.keyboard.press('Tab');
    if(!await modal.evaluate(el=>el.contains(document.activeElement))) await operator.keyboard.press('Tab');
    assert(await modal.evaluate(el=>el.contains(document.activeElement)),'dialog focus did not return to its controls');
    await operator.keyboard.press('Escape');
    await expect(boardButton).toBeFocused();
    await activate(operator,boardButton);
    modal=dialog(operator);
    const boardTitle='Keyboard board '+nonce();
    await type(operator,modal.getByLabel('Name',{exact:true}),boardTitle);
    await activate(operator,modal.getByRole('button',{name:'Save board'}));
    await expect(operator.getByRole('button',{name:boardTitle,exact:true})).toBeVisible();
    await capture(operator,'staff-boards');
    await activate(operator,operator.getByRole('link',{name:'People',exact:true}));
    await expect(operator.getByText('200 members')).toBeVisible();
    const memberSearch=operator.getByRole('searchbox',{name:'Search people'});
    await type(operator,memberSearch,'Sam Rivera');
    await operator.keyboard.press('Enter');
    const edit=operator.getByRole('button',{name:'Sam Rivera',exact:true});
    await activate(operator,edit);
    await operator.keyboard.press('Escape');
    await expect(edit).toBeFocused();
    await activate(operator,edit);
    modal=dialog(operator);
    await chooseByKey(operator,modal,'Role','m','Manager');
    await activate(operator,modal.getByRole('button',{name:'Save member'}));
    await expect(operator.getByText('manager',{exact:true})).toBeVisible();
    await expect(edit).toBeFocused();
    await capture(operator,'staff-people');
    console.log('PASS keyboard-staff');

    const stale=await browser.newContext({viewport:desktop});
    const second=await stale.newPage();
    track(second);
    await goto(second,origin,'/staff/post/'+postId);
    await signIn(second,'admin@lumen.example');
    await goto(operator,origin,'/staff/post/'+postId);
    await operator.getByRole('button',{name:'Edit details'}).click();
    await second.getByRole('button',{name:'Edit details'}).click();
    await dialog(second).getByLabel('Tags').fill('Winner');
    await dialog(second).getByRole('button',{name:'Save details'}).click();
    await expect(second.getByText('Winner')).toBeVisible();
    await dialog(operator).getByLabel('Tags').fill('Unsaved conflict text');
    await dialog(operator).getByRole('button',{name:'Save details'}).click();
    await expect(dialog(operator).getByRole('alert')).toContainText('Your input is still here');
    await expect(dialog(operator).getByLabel('Tags')).toHaveValue('Unsaved conflict text');
    await capture(operator,'staff-conflict');
    // The text is not saved, so Escape asks first.
    await operator.keyboard.press('Escape');
    await operator.getByRole('button',{name:'Discard',exact:true}).click();
    await expect(operator.getByRole('button',{name:'Edit details'})).toBeFocused();
    await expect(operator.getByText('Winner',{exact:true})).toBeVisible();
    await activate(operator,operator.getByRole('button',{name:'Edit details'}));
    await expect(dialog(operator).getByLabel('Tags')).toHaveValue('Winner');
    await operator.keyboard.press('Escape');
    // Pages that moved into Settings still open from old links.
    for(const [old,now,heading] of [['company','company','Company'],['boards?open=new-board','boards?open=new-board','Boards'],['activity','activity','Activity'],['account?open=change-password','password?open=change-password','Password']]){
      await second.goto(origin+'/w/lumen/staff/'+old);
      await expect(second).toHaveURL(origin+'/w/lumen/staff/settings/'+now);
      await expect(second.locator('h1',{hasText:heading})).toBeVisible();
    }
    // The company name is edited where it stands, and a logo is checked when it is chosen.
    await goto(second,origin,'/staff/settings/company');
    const pencil=second.getByRole('button',{name:'Edit company name'}), company=second.getByRole('textbox',{name:'Company name'});
    const rename=async name=>{await pencil.click();await expect(company).toBeFocused();await company.fill(name);};
    await rename('Not kept');
    await second.keyboard.press('Escape');
    await expect(pencil).toBeFocused();
    await expect(second.getByText('Not kept')).toHaveCount(0);
    await rename('Half typed');
    await second.getByRole('link',{name:'Boards',exact:true}).click();
    await dialog(second).getByRole('button',{name:'Keep editing'}).click();
    await expect(company).toHaveValue('Half typed');
    await company.fill('Lumen Works');
    await second.keyboard.press('Enter');
    await expect(pencil).toBeFocused();
    await expect(second.locator('[data-app-sidebar]').getByText('Lumen Works').first()).toBeVisible();
    await rename('Lumen Labs');
    await second.getByRole('button',{name:'Save company name'}).click();
    await expect(second.locator('[data-app-sidebar]').getByText('Lumen Labs').first()).toBeVisible();
    const logo=second.locator('input[type=file]'), current=second.locator('.picture-button > img');
    await logo.setInputFiles({name:'logo.png',mimeType:'image/png',buffer:Buffer.from('not a picture')});
    await expect(second.getByText('This file could not be opened as a picture.')).toBeVisible();
    await expect(current).toHaveCount(0);
    const picture=await second.evaluate(async()=>{const c=document.createElement('canvas');c.width=3000;c.height=1500;const g=c.getContext('2d');g.fillStyle='#2563eb';g.fillRect(0,0,3000,1500);return c.toDataURL('image/webp').split(',')[1];});
    await logo.setInputFiles({name:'holiday.txt',mimeType:'text/plain',buffer:Buffer.concat([Buffer.from(picture,'base64'),Buffer.from('extra')])});
    await expect(current).toBeVisible();
    assert.deepEqual(await current.evaluate(async e=>{await e.decode();return [e.naturalWidth,e.naturalHeight];}),[512,256]);
    await second.getByRole('button',{name:'Change logo'}).click();
    await second.getByRole('menuitem',{name:'Remove logo'}).click();
    await expect(current).toHaveCount(0);
    assert.deepEqual(errors,[]);
    console.log('PASS rendered empty, validation, denial, success and stale-conflict states');
    await adminContext.close();
    return {postId, title};
  } finally { await browser.close(); }
}
