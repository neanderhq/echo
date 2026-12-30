import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';
import { galleryBrowser } from './gallery-browser.mjs';
import { still } from './still.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
const box = async item => { await expect(item).toBeVisible(); await still(item.page()); const { x, y, width, height } = await item.boundingBox(); return { x, y, width, height, middle: y + height / 2, end: x + width }; };
const near = (one, two, by = 1) => assert(Math.abs(one - two) <= by, `${one} is not near ${two}`);

/** A post in the drawer over the feedback list, and the vote box and navigation of the public page. */
export async function checkDrawer(origin, done = name => console.log('PASS ' + name)) {
  const mark = randomUUID().slice(0, 8), title = 'Drawer idea ' + mark, other = 'Second idea ' + mark;
  const admin = (await call(origin, '/api/team/login', { value: { email: 'admin@lumen.example', password } })).cookie;
  const alex = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  const board = (await call(origin, team, { cookie: admin })).result.boards.find(item => item.slug === 'features');
  const write = async name => (await call(origin, portal + '/posts', { cookie: alex, value: { board: board.id, title: name, body: 'A request that is opened over the list.', category: null, key: randomUUID() } })).result.id;
  const second = await write(other), id = await write(title);
  const read = async () => (await call(origin, `${team}/posts/${id}?staff=1`, { cookie: admin })).result;

  const browser = await galleryBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage(), errors = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    const drawer = page.locator('.record-drawer'), top = page.getByRole('dialog'), button = (name, exact = true) => page.getByRole('button', { name, exact });
    const signIn = async target => {
      await target.goto(origin + '/');
      await target.getByLabel('Email address').fill('admin@lumen.example');
      await target.getByLabel('Password', { exact: true }).fill(password);
      await target.getByRole('button', { name: 'Sign in', exact: true }).click();
      await target.waitForURL('**/staff**');
    };
    await signIn(page);
    const list = origin + '/w/lumen/staff/feedback?sort=newest';
    const row = page.locator('main').getByRole('link', { name: title, exact: true, includeHidden: true });
    const open = async () => { await row.click(); await expect(drawer.locator('.post-actions')).toBeVisible(); };
    const at = async (post, sort = 'newest') => { await expect.poll(() => { const query = new URL(page.url()).searchParams; return [query.get('post'), query.get('sort')]; }).toEqual([post, sort]); };

    await page.setViewportSize({ width: 1440, height: 420 });
    await page.goto(list);
    await expect(row).toBeVisible();
    await page.evaluate(() => { window.sameList = true; scrollTo(0, 60); });
    const scrolled = await page.evaluate(() => scrollY);
    assert(scrolled > 0);
    // A click by script, because the browser driver scrolls by itself before it clicks.
    await row.evaluate(link => link.click());
    await expect(drawer.locator('.post-actions')).toBeVisible();
    await at(id);
    await expect(top).toHaveCount(1);
    await expect(top).toHaveAccessibleName(title);
    await expect(row).toHaveCount(1);
    assert(await page.evaluate(() => window.sameList));
    near(await page.evaluate(() => scrollY), scrolled);
    await button('Close dialog').click();
    await expect(drawer).toHaveCount(0);
    await at(null);
    near(await page.evaluate(() => scrollY), scrolled);
    await expect(row).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 900 });
    done('a post opens over the list, which keeps its filters, scroll place and focus');

    await open();
    await page.reload();
    await expect(top).toHaveAccessibleName(title);
    await at(id);
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(row).toBeFocused();
    await page.goto(list);
    await open();
    await page.goBack();
    await expect(drawer).toHaveCount(0);
    await at(null);
    await page.goForward();
    await expect(top).toHaveAccessibleName(title);
    await button('Close dialog').click();
    await expect(drawer).toHaveCount(0);
    assert.equal(await row.getAttribute('href'), '/w/lumen/staff/post/' + id);
    const [tab] = await Promise.all([context.waitForEvent('page'), row.click({ modifiers: ['ControlOrMeta'] })]);
    await expect(tab.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(tab.getByRole('dialog')).toHaveCount(0);
    for (const name of ['Linked evidence', 'Discussion', 'Details', 'Voters', 'Attachments']) await expect(tab.getByRole('heading', { name })).toBeVisible();
    const pill = await box(tab.locator('.post-title .status-pill')), menu = await box(tab.locator('.post-title').getByRole('button'));
    near(pill.middle, menu.middle);
    await tab.close();
    await page.goto(list + '&post=not-a-post');
    await expect(row).toBeVisible();
    await expect(top).toHaveCount(0);
    done('reload, Back, Forward, a new tab and a direct link work');

    await page.goto(list);
    await open();
    near((await box(drawer.locator('.status-pill'))).middle, (await box(button('More actions for ' + title))).middle);
    const vote = drawer.locator('.vote'), follow = drawer.getByRole('button', { name: /^Follow/ });
    const same = async () => { const one = await box(vote), two = await box(follow); assert.equal(one.height, two.height); near(one.y, two.y); near((await box(vote.locator('svg'))).middle, (await box(vote.locator('span'))).middle, 2); };
    await same();
    const pressed = await vote.getAttribute('aria-pressed') === 'true', votes = (await read()).post.votes;
    await vote.click();
    await expect(vote).toHaveAttribute('aria-pressed', String(!pressed));
    await expect(vote).toHaveText(String(votes + (pressed ? -1 : 1)));
    await expect(page.locator('.post-row').filter({ hasText: title }).locator('.vote')).toHaveText(String(votes + (pressed ? -1 : 1)));
    await same();
    await vote.click();
    await expect(vote).toHaveText(String(votes));
    const following = await follow.getAttribute('aria-pressed') === 'true';
    await follow.click();
    await expect(follow).toHaveAttribute('aria-pressed', String(!following));
    await follow.click();
    await expect(follow).toHaveAttribute('aria-pressed', String(following));
    done('voting and following stay level and update the list');

    const text = drawer.locator('.comment-compose textarea'), staffOnly = drawer.getByRole('checkbox', { name: 'Staff-only note' });
    await text.fill('Customers see this ' + mark);
    await expect(text).toHaveAccessibleDescription('Customers can read this');
    const post = await box(drawer.getByRole('button', { name: 'Post comment' })), toggle = await box(staffOnly);
    near(post.middle, toggle.middle, 2);
    near(toggle.x, (await box(text)).x);
    await staffOnly.click();
    await expect(text).toHaveValue('Customers see this ' + mark);
    await expect(text).toHaveAccessibleDescription('Only your team can read this');
    await expect(drawer.getByRole('button', { name: 'Post comment' })).toHaveCount(0);
    await staffOnly.click();
    await drawer.getByRole('button', { name: 'Post comment' }).click();
    await expect(drawer.locator('.comment').filter({ hasText: 'Customers see this ' + mark })).toBeVisible();
    await expect(text).toHaveValue('');
    await staffOnly.click();
    await text.fill('Only the team ' + mark);
    await drawer.getByRole('button', { name: 'Add internal note' }).click();
    await expect(drawer.locator('.comment.internal').filter({ hasText: 'Only the team ' + mark })).toBeVisible();
    const seen = JSON.stringify((await call(origin, `${portal}/posts/${id}`, { cookie: alex })).result);
    assert(seen.includes('Customers see this ' + mark) && !seen.includes('Only the team ' + mark));
    await staffOnly.click();
    done('a public comment and a staff-only note go to the right people');

    const question = page.getByRole('dialog', { name: 'Discard what you typed?' });
    const keep = async () => { await expect(question).toBeVisible(); await button('Keep editing').click(); await expect(question).toHaveCount(0); await expect(text).toHaveValue('Not sent yet'); await at(id); };
    await text.fill('Not sent yet');
    await button('Close dialog').click(); await keep();
    await text.press('Escape'); await keep();
    await page.goBack(); await keep();
    await page.goBack(); await keep();
    await drawer.getByRole('link', { name: 'Open the full page' }).click(); await keep();
    await page.goBack();
    await button('Discard').click();
    await expect(drawer).toHaveCount(0);
    await at(null);
    await open();
    await expect(text).toHaveValue('');
    await drawer.getByRole('button', { name: 'Reply' }).first().click();
    await drawer.getByLabel('Reply', { exact: true }).fill('A started reply');
    await button('Close dialog').click();
    await expect(question).toBeVisible();
    await button('Discard').click();
    await expect(drawer).toHaveCount(0);
    done('text that is not sent is never lost without a question');

    await open();
    const inner = async (name, act) => {
      await act();
      const window = page.getByRole('dialog', { name, exact: true });
      await expect(window).toBeVisible();
      assert.equal(await window.getAttribute('data-drawer'), null);
      return window;
    };
    const shut = async window => { await page.keyboard.press('Escape'); await expect(window).toHaveCount(0); await expect(drawer).toBeVisible(); await at(id); };
    const details = button('Edit details');
    await details.focus();
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    await expect(page.getByRole('tooltip')).toHaveText('Edit details');
    let window = await inner('Edit details', () => page.keyboard.press('Enter'));
    await shut(window);
    await expect(details).toBeFocused();
    window = await inner('Edit details', () => details.click());
    await window.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Planned', exact: true }).click();
    await window.getByLabel('Tags').fill('drawer');
    await window.getByRole('button', { name: 'Save details' }).click();
    await expect(window).toHaveCount(0);
    await expect(drawer.locator('.status-pill')).toHaveText('Planned');
    await expect(page.locator('.post-row').filter({ hasText: title }).locator('.status-pill')).toHaveText('Planned');
    await expect(drawer.locator('dl')).toContainText('drawer');
    const menuItem = name => async () => { await button('More actions for ' + title).click(); await page.getByRole('menuitem', { name, exact: true }).click(); };
    window = await inner('Edit post', menuItem('Edit post'));
    await window.getByLabel('Details').fill('A clearer request, written in the window.');
    await window.getByRole('button', { name: 'Save post' }).click();
    await expect(drawer.locator('.post-body')).toHaveText('A clearer request, written in the window.');
    for (const [name, act] of [['Merge duplicate', menuItem('Merge duplicate')], ['Archive feedback', menuItem('Archive post')], ['Delete this post?', menuItem('Delete post')], ['Who voted', () => button('See who voted').click()]]) await shut(await inner(name, act));
    window = await inner('Add a vote for a customer', () => button('Add a vote for a customer').click());
    await window.getByLabel('Customer’s email').fill(mark + '@visitor.example');
    await window.getByLabel(/^Name/).fill('Vera ' + mark);
    await window.getByRole('button', { name: 'Add vote' }).click();
    await expect(drawer.getByText('Vote added for Vera ' + mark)).toBeVisible();
    await expect(vote).toHaveText(String(votes + 1));
    window = await inner('Who voted', () => button('See who voted').click());
    await expect(window.getByText('Vera ' + mark)).toBeVisible();
    await shut(window);
    done('forms inside the drawer are windows, and Escape closes only the inner one');

    const group = drawer.getByRole('group', { name: 'Add evidence' }), parts = await group.getByRole('button').all();
    assert.equal(parts.length, 3);
    const boxes = await Promise.all(parts.map(box)), heading = await box(drawer.getByRole('heading', { name: 'Linked evidence' }));
    boxes.slice(1).forEach((part, index) => { near(part.x, boxes[index].end, 1.5); near(part.y, boxes[index].y); });
    assert(boxes[0].x > heading.end);
    window = await inner('Link a submission', () => button('Link submission').click());
    await window.getByLabel('Search submissions').fill(other);
    await window.getByRole('button', { name: 'Link ' + other }).click();
    await expect(window.getByText('Evidence linked.')).toBeVisible();
    await window.getByRole('button', { name: 'Close dialog' }).click();
    window = await inner('Record a support observation', () => button('Record support observation').click());
    await window.getByLabel('Source channel').fill('Phone');
    await window.getByLabel('Summary').fill('Asked on a call ' + mark);
    await window.getByRole('button', { name: 'Record and link' }).click();
    await expect(drawer.getByText('2 distinct sources')).toBeVisible();
    await button('Unlink Asked on a call ' + mark).click();
    await expect(drawer.getByText('1 distinct source ')).toBeVisible();
    window = await inner('Link a support observation', () => button('Link support observation').click());
    await window.getByLabel('Search support observations').fill(mark);
    await window.getByRole('button', { name: 'Link Asked on a call ' + mark }).click();
    await expect(window.getByText('Evidence linked.')).toBeVisible();
    await window.getByRole('button', { name: 'Close dialog' }).click();
    await drawer.getByRole('link', { name: other }).click();
    await expect(top).toHaveAccessibleName(other);
    await at(second);
    await page.goBack();
    await expect(top).toHaveAccessibleName(title);
    await at(id);

    const picker = drawer.getByLabel('Choose attachment');
    await expect(drawer.getByText('No attachments yet.')).toBeVisible();
    await picker.setInputFiles({ name: 'mistake.txt', mimeType: 'text/plain', buffer: Buffer.from('wrong file') });
    await drawer.locator('.chosen-file').getByRole('button', { name: 'Cancel' }).click();
    await expect(drawer.locator('.chosen-file')).toHaveCount(0);
    await picker.setInputFiles({ name: 'photo.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
    await button('Add attachment').click();
    await expect(drawer.getByText('Choose a PNG, JPEG, PDF or text file.')).toBeVisible();
    await picker.setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('a short plan') });
    await button('Add attachment').click();
    await expect(drawer.getByRole('link', { name: 'plan.txt' })).toBeVisible();
    await button('Remove plan.txt').click();
    await button('Remove attachment').click();
    await expect(drawer.getByRole('link', { name: 'plan.txt' })).toHaveCount(0);
    done('evidence and attachments work from the drawer');

    await menuItem('Delete post')();
    await button('Delete post').click();
    await expect(drawer).toHaveCount(0);
    await at(null);
    await expect(row).toHaveCount(0);
    await button('New post').click();
    await top.getByLabel('Title', { exact: true }).fill(title);
    await top.getByLabel('Details').fill('Written by the team from the list.');
    await button('Create post').click();
    await expect(drawer.locator('.post-actions')).toBeVisible();
    await expect(top).toHaveAccessibleName(title);
    await page.goBack();
    await expect(top).toHaveCount(0);
    await expect(page).not.toHaveURL(/open=|post=/);
    done('deleting returns to the list, and a new post opens in the drawer');

    for (const colorScheme of ['light', 'dark']) for (const width of [320, 390]) {
      const phone = await browser.newContext({ viewport: { width, height: 844 }, colorScheme, storageState: await context.storageState() }), small = await phone.newPage();
      await small.goto(origin + '/w/lumen/staff/feedback?post=' + second);
      const sheet = small.locator('.record-drawer');
      await expect(sheet.locator('.post-actions')).toBeVisible();
      await expect.poll(async () => Math.round((await box(sheet)).x)).toBe(0);
      near((await box(sheet)).width, width);
      assert.equal(await sheet.locator('.drawer-body').evaluate(item => item.scrollWidth - item.clientWidth), 0);
      for (const item of await sheet.locator('.dialog-tools, .button-group, .panel-top .file-button').all()) for (const part of await item.locator('button, a, label').all()) { const { height } = await box(part); assert(height > 43.9, `${await part.innerHTML()} is ${height} high`); }
      await phone.close();
    }
    done('the drawer fills a phone and nothing is cut off');
    assert.deepEqual(errors, []);
    await context.close();

    // The vote box with every length of number, voted or not, and the navigation above it.
    for (const colorScheme of ['light', 'dark']) for (const width of [1280, 390]) {
      const visitor = await browser.newContext({ viewport: { width, height: 844 }, colorScheme }), view = await visitor.newPage(), numbers = [7, 42, 128, 1234];
      await view.route('**/api/portal/lumen/{posts?*,roadmap?*}', async route => {
        const response = await route.fetch(), data = await response.json();
        data.posts.forEach((item, index) => { item.votes = numbers[index % 4]; item.voted = index % 8 > 3; });
        await route.fulfill({ response, json: data });
      });
      for (const place of ['', '/roadmap']) {
        await view.goto(origin + '/w/lumen' + place);
        await expect(view.locator('.vote').first()).toBeVisible();
        for (const item of (await view.locator('.vote').all()).slice(0, 8)) {
          // Measured together, because the page may still be sliding in.
          const [square, arrow, number] = await item.evaluate(button => [button, button.querySelector('svg'), button.querySelector('span')].map(part => { const { x, y, width, height } = part.getBoundingClientRect(); return { x, width, height, middle: y + height / 2 }; }));
          near(square.width, square.height, 0.1);
          near(square.width, 48, 0.1);
          assert(number.width <= square.width - 6, 'the number touches the edge');
          near(arrow.x + arrow.width / 2, square.x + square.width / 2); near(number.x + number.width / 2, square.x + square.width / 2);
          near((arrow.middle - 3 + number.middle + 5) / 2, square.middle, 2);
        }
        const nav = view.locator('.site-nav'), current = nav.locator('[aria-current]'), slide = nav.locator('[data-slide-mark]');
        await expect.poll(async () => Math.round((await box(slide)).x - (await box(current)).x)).toBe(0);
        await expect.poll(async () => Math.round((await box(slide)).width - (await box(current)).width)).toBe(0);
        const highlight = await box(slide), bar = await box(width > 700 ? view.locator('.site-header') : nav);
        assert(highlight.height <= bar.height - 8, 'the highlight fills the bar');
        near(highlight.middle, bar.middle);
        const look = await slide.evaluate(item => { const style = getComputedStyle(item); return [style.borderBottomWidth, style.borderRadius]; });
        assert.equal(look[0], '0px');
        assert(parseFloat(look[1]) >= 8, 'the highlight has square corners');
        const inside = await current.evaluate(item => { const range = document.createRange(); range.selectNodeContents(item); const text = range.getBoundingClientRect(), all = item.getBoundingClientRect(); return [text.left - all.left, all.right - text.right]; });
        near(inside[0], inside[1]);
      }
      await visitor.close();
    }
    done('the vote box is square, and the navigation has an even highlight');
  } finally {
    await browser.close();
  }
}
