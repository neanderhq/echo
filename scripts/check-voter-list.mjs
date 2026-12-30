import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';
import { galleryBrowser } from './gallery-browser.mjs';
import { still } from './still.mjs';

const team = '/api/echo/lumen', portal = '/api/portal/lumen';
/** The window that lists who voted, from no voter to hundreds, and what a staff-only note leaves behind. */
export async function checkVoterList(origin, sql, done = name => console.log('PASS ' + name)) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const admin = await login('admin@lumen.example'), mark = randomUUID().slice(0, 8);
  const board = (await call(origin, team, { cookie: admin })).result.boards.find(item => item.slug === 'features').id;
  const post = async (title, cookie = admin, base = team) => (await call(origin, base + '/posts', { cookie, value: { board, title: `${title} ${mark}`, body: 'Checks a list of voters.', category: null, key: randomUUID() } })).result.id;
  const long = 'Maximiliana Alexandrovna Konstantinopolskaya-Featherstonehaugh the Third';
  const posts = {};
  for (const count of [0, 1, 8, 34, 300]) {
    const id = posts[count] = await post(`Voters ${count}`);
    sql(`DELETE FROM votes WHERE post_id='${id}'`);
    sql(`WITH people AS (INSERT INTO accounts(email,name,password_hash) SELECT 'v'||n||'-${count}-${mark}@list.example',
        CASE n WHEN 1 THEN '${long}' WHEN 2 THEN 'Zoë Ångström' ELSE 'Person '||n END,'x' FROM generate_series(1,${count}) n RETURNING id),
      members AS (INSERT INTO memberships(workspace_id,account_id,role) SELECT w.id,people.id,'customer' FROM people,workspaces w WHERE w.slug='lumen')
      INSERT INTO votes(post_id,account_id,created_at) SELECT '${id}',id,now()-random()*interval '9 days' FROM people`);
  }

  const browser = await galleryBrowser();
  try {
    const enter = async (email, options = {}) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options }), page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/');
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.waitForURL('**/staff**');
      return page;
    };
    const parts = page => {
      const list = page.getByRole('dialog', { name: 'Who voted' });
      return { list, search: list.getByRole('searchbox', { name: 'Search by name or email' }), file: list.getByRole('link', { name: /^Export CSV/ }), rows: list.locator('article'), scroll: list.locator('.list-scroll'), close: list.getByRole('button', { name: 'Close dialog' }) };
    };
    const show = async (page, count) => {
      await page.goto(`${origin}/w/lumen/staff/feedback?sort=newest&post=${posts[count]}`);
      await page.getByRole('button', { name: 'See who voted' }).click();
      const found = parts(page);
      if (count) await expect(found.rows).toHaveCount(Math.min(count, 20)); else await expect(found.list.getByText('No votes yet')).toBeVisible();
      // Its size once the opening motion is over.
      await expect.poll(async () => { const one = (await found.list.boundingBox()).height; await page.waitForTimeout(80); return one === (await found.list.boundingBox()).height; }).toBe(true);
      return { ...found, height: (await found.list.boundingBox()).height };
    };
    const page = await enter('admin@lumen.example'), drawer = page.locator('.record-drawer');

    const heights = {};
    for (const count of [0, 1, 8, 34, 300]) {
      const view = await show(page, count);
      heights[count] = view.height;
      assert(view.height <= 560.5);
      assert.equal(await view.list.evaluate(item => item.scrollWidth - item.clientWidth), 0);
      await expect(view.search).toHaveCount(count > 8 ? 1 : 0);
      await expect(view.file).toHaveCount(count ? 1 : 0);
      if (count > 8) await expect(view.search).toBeFocused(); else await expect(view.list).toBeFocused();
      if (count) await expect(view.file).toHaveAccessibleName(count === 1 ? 'Export CSV. Export the only voter.' : `Export CSV. Export all ${count} voters.`);
    }
    assert(heights[1] < 300 && heights[34] === heights[300]);
    done('the window is as high as its list needs, and never too high');

    let view = await show(page, 34);
    await still(view.file.page());
    const [file, close] = await Promise.all([view.file.boundingBox(), view.close.boundingBox()]);
    assert(Math.abs(file.y - close.y) < 1 && Math.abs(file.height - close.height) < 1 && file.x + file.width <= close.x);
    const places = async () => [(await view.search.boundingBox()).y, (await view.close.boundingBox()).y], before = await places();
    await view.scroll.evaluate(item => item.scrollTo(0, 400));
    assert(await view.scroll.evaluate(item => item.scrollTop) > 300);
    assert.deepEqual(await places(), before);
    await view.file.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Export all 34 voters');
    await page.mouse.move(5, 5);
    // The search reaches people on a later page.
    for (const [text, name] of [['zoe ang', 'Zoë Ångström'], ['MAXIMILIANA', long], ['v29-34', 'Person 29']]) {
      await view.search.fill(text);
      await expect(view.rows).toHaveCount(1);
      await expect(view.rows.locator('h3')).toHaveText(name);
      assert.equal((await view.list.boundingBox()).height, view.height);
    }
    const [download] = await Promise.all([page.waitForEvent('download'), view.file.click()]);
    let text = ''; for await (const part of await download.createReadStream()) text += part;
    assert.equal(text.trim().split('\r\n').length, 35);
    await view.search.fill('nobody like this');
    await expect(view.list.getByText('No voters match', { exact: true })).toBeVisible();
    assert.equal((await view.list.boundingBox()).height, view.height);
    await view.scroll.getByRole('button', { name: 'Clear search' }).click();
    await expect(view.search).toHaveValue(''); await expect(view.search).toBeFocused(); await expect(view.rows).toHaveCount(20);
    await view.search.fill('person');
    await view.list.locator('.search-clear').getByRole('button', { name: 'Clear search' }).click();
    await expect(view.search).toHaveValue(''); await expect(view.search).toBeFocused();
    await view.search.pressSequentially('zoe');
    await expect(view.rows).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(view.search).toHaveValue(''); await expect(view.list).toBeVisible(); await expect(view.rows).toHaveCount(20);
    await page.keyboard.press('Escape');
    await expect(view.list).toHaveCount(0); await expect(drawer).toBeVisible();
    await expect(page.getByRole('button', { name: 'See who voted' })).toBeFocused();
    done('the search finds everyone, the file always holds everyone, and Escape goes one step at a time');

    view = await show(page, 300);
    await view.list.getByRole('button', { name: 'Next' }).click();
    await expect(view.list.getByText('Page 2 of 15')).toBeVisible();
    await view.search.fill('person 1');
    await expect(view.list.getByText('Page 1 of 6')).toBeVisible();
    await view.close.click();
    for (const [name, label] of [['Link submission', 'Search submissions'], ['Link support observation', 'Search support observations']]) {
      await page.getByRole('button', { name, exact: true }).click();
      const picker = page.locator('.list-window'), search = picker.getByRole('searchbox', { name: label });
      await expect(search).toBeFocused();
      await search.fill('nothing is called this');
      await expect(picker.getByText('Nothing matches')).toBeVisible();
      await expect.poll(async () => (await picker.boundingBox()).height).toBeLessThanOrEqual(560.5);
      await page.keyboard.press('Escape'); await expect(search).toHaveValue('');
      await page.keyboard.press('Escape'); await expect(picker).toHaveCount(0); await expect(drawer).toBeVisible();
    }
    done('hundreds of voters have pages, and the evidence windows work the same way');

    const member = await enter('sam@lumen.example');
    view = await show(member, 34);
    await expect(view.file).toHaveCount(0);
    await expect(view.search).toBeVisible();
    await member.context().close();
    for (const colorScheme of ['light', 'dark']) for (const width of [320, 390]) {
      const phone = await enter('admin@lumen.example', { viewport: { width, height: 700 }, colorScheme, hasTouch: true, isMobile: true });
      view = await show(phone, 34);
      assert(view.height <= 700 * .7 + 1);
      await expect(view.list).toBeFocused();
      for (const item of [view.file, view.close, view.search]) assert((await item.boundingBox()).height > 43.9);
      assert((await view.file.boundingBox()).width < 45);
      assert.equal(await view.list.evaluate(item => item.scrollWidth - item.clientWidth), 0);
      await phone.context().close();
    }
    done('contributors see the list without the file, and phones keep the keyboard closed');

    // A staff-only note: not on the page, in its data, in a count, in a notice or in an email.
    const alex = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
    const idea = await post('A quiet place', alex, portal), note = 'Staff secret ' + mark, open = 'Public answer ' + mark;
    sql("UPDATE accounts SET email_verified_at=now() WHERE email IN ('alex@customer.example','customer-1@lumen-demo.example','customer-2@lumen-demo.example')");
    sql("UPDATE memberships m SET feedback_email_enabled=true FROM accounts a WHERE a.id=m.account_id AND a.email IN ('alex@customer.example','customer-1@lumen-demo.example','customer-2@lumen-demo.example')");
    // One more person voted. Another only follows.
    sql(`INSERT INTO votes(post_id,account_id) SELECT '${idea}',id FROM accounts WHERE email='customer-1@lumen-demo.example'`);
    sql(`INSERT INTO follows(post_id,account_id) SELECT '${idea}',id FROM accounts WHERE email IN ('customer-1@lumen-demo.example','customer-2@lumen-demo.example') ON CONFLICT DO NOTHING`);
    const seen = async cookie => (await call(origin, `${portal}/posts/${idea}`, { cookie })).result;
    const stand = async () => ({
      mails: sql(`SELECT count(*) FROM feedback_emails WHERE post_id='${idea}'`), notices: sql(`SELECT count(*) FROM notifications WHERE post_id='${idea}'`),
      customer: JSON.stringify(await seen(alex)), visitor: JSON.stringify(await seen('')), list: JSON.stringify((await call(origin, portal + '/posts?q=' + mark, { cookie: '' })).result),
      roadmap: JSON.stringify((await call(origin, portal + '/roadmap?page=1', { cookie: '' })).result),
    });
    const quiet = await stand();
    await page.goto(`${origin}/w/lumen/staff/feedback?post=${idea}`);
    const text2 = drawer.locator('.comment-compose textarea'), staffOnly = drawer.getByRole('checkbox', { name: 'Staff-only note' });
    await staffOnly.click(); await text2.fill(note);
    await drawer.getByRole('button', { name: 'Add internal note' }).click();
    await expect(drawer.getByText('Internal note saved. No one was emailed.')).toBeVisible();
    await expect(drawer.getByText('0 public comments')).toBeVisible();
    assert.deepEqual(await stand(), quiet, 'A note changed something a customer can receive');
    const visitor = await (await browser.newContext()).newPage(), html = await visitor.goto(`${origin}/w/lumen/post/${idea}`);
    assert(!(await html.text()).includes(note));
    await expect(visitor.getByText('0 public comments')).toBeVisible();
    await expect(visitor.getByText(note)).toHaveCount(0);
    // The public answer reaches the author and the voter, and nobody who only follows. The team's own alert about the new post is left out.
    await staffOnly.click(); await text2.fill(open);
    await drawer.getByRole('button', { name: 'Post comment' }).click();
    await expect(drawer.getByText('2 feedback emails queued.')).toBeVisible();
    assert.equal(sql(`SELECT string_agg(a.email,',' ORDER BY a.email) FROM feedback_emails e JOIN accounts a ON a.id=e.recipient_id WHERE e.post_id='${idea}' AND e.event<>'post'`), 'alex@customer.example,customer-1@lumen-demo.example');
    // The line about those emails does not stay beside the next note.
    await staffOnly.click();
    await expect(drawer.getByText('2 feedback emails queued.')).toHaveCount(0);
    await text2.fill(note + ' again');
    await drawer.getByRole('button', { name: 'Add internal note' }).click();
    await expect(drawer.getByText('Internal note saved. No one was emailed.')).toBeVisible();
    assert.equal(sql(`SELECT count(*) FROM feedback_emails WHERE post_id='${idea}' AND event<>'post'`), '2');
    for (const cookie of [alex, '']) { const data = JSON.stringify(await seen(cookie)); assert(data.includes(open) && !data.includes('Staff secret')); }
    await visitor.reload();
    await expect(visitor.getByText('1 public comment', { exact: true })).toBeVisible();
    done('a staff-only note reaches no customer, visitor, count, notice or email');
  } finally { await browser.close(); }
}
