import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';
import { galleryBrowser } from './gallery-browser.mjs';
import { still } from './still.mjs';

const team = '/api/echo/lumen';
/** A click beside a drawer or window, and the spacing of the cards on a post. */
export async function checkLayers(origin, done = name => console.log('PASS ' + name)) {
  const admin = (await call(origin, '/api/team/login', { value: { email: 'admin@lumen.example', password } })).cookie, mark = randomUUID().slice(0, 8);
  const board = (await call(origin, team, { cookie: admin })).result.boards.find(item => item.slug === 'features').id;
  const post = async title => (await call(origin, team + '/posts', { cookie: admin, value: { board, title: `${title} ${mark}`, body: 'Checks windows and cards.', category: null, key: randomUUID() } })).result.id;
  const id = await post('Layers'), other = await post('Neighbour');
  const browser = await galleryBrowser();
  const enter = async options => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })).newPage();
    page.setDefaultTimeout(15000);
    await page.goto(origin + '/');
    await page.getByLabel('Email address').fill('admin@lumen.example');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/staff**');
    return page;
  };
  const staff = origin + '/w/lumen/staff', open = '[data-slot=dialog-content][data-state=open]', question = 'Discard what you typed?';
  const settled = async page => { await expect.poll(() => page.locator('[data-slot=dialog-content][data-state=closed]').count()).toBe(0); await page.waitForTimeout(260); };
  try {
    // Each way to a window, with a field to type in where it has one.
    const press = name => page => page.getByRole('button', { name, exact: true }).first().click();
    const menu = (row, item) => async page => { await page.getByRole('button', { name: row }).first().click(); await page.getByRole('menuitem', { name: item }).click(); };
    const own = 'Actions for Layers ' + mark, record = `/feedback?post=${id}`;
    const windows = [
      ['New post', '/feedback', press('New post'), 'Title'], ['Notifications', '/feedback', page => page.getByRole('button', { name: /^Notifications/ }).click()],
      ['Edit details', record, press('Edit details'), 'Tags'], ['Edit post', record, menu(own, 'Edit post'), 'Title'], ['Merge duplicate', record, menu(own, 'Merge duplicate')],
      ['Who voted', record, press('See who voted')], ['Add a vote', record, press('Add a vote for a customer'), 'Customer’s email'],
      ['Link a submission', record, press('Link submission')], ['Link an observation', record, press('Link support observation')], ['Record an observation', record, press('Record support observation'), 'Summary'],
      ['Delete post', record, menu(own, 'Delete post'), null, true], ['Archive post', record, menu(own, 'Archive post'), null, true],
      ['Scoring settings', '/prioritization', press('Scoring settings')], ['New release', '/releases', press('New release'), 'Release title'],
      ['New board', '/settings/boards', press('New board'), 'Name'], ['Invite teammate', '/people', press('Invite teammate'), 'Email'], ['Change password', '/settings/password', press('Change password'), 'Current password'],
    ];
    for (const [kind, options, beside] of [['mouse', {}, (page, x = 4, y = 450) => page.mouse.click(x, y)], ['touch', { viewport: { width: 820, height: 1100 }, hasTouch: true }, (page, x = 4, y = 450) => page.touchscreen.tap(x, y)]]) {
      const page = await enter(options);
      for (const [name, path, show, field, asks] of windows) {
        await page.goto(staff + path);
        const below = path === record ? 1 : 0;
        if (below) await expect(page.locator('.record-drawer .post-record .detail-grid')).toBeVisible();
        await show(page);
        const shown = page.locator(open);
        await expect(shown, name).toHaveCount(below + 1);
        await settled(page);
        await beside(page);
        if (asks) {
          await page.waitForTimeout(300);
          await expect(shown, name + ' waits for its answer').toHaveCount(below + 1);
          continue;
        }
        await expect(shown, name + ' closes alone').toHaveCount(below);
        if (!field) continue;
        await settled(page);
        await show(page);
        await expect(shown).toHaveCount(below + 1);
        await settled(page);
        const input = field === 'Summary' ? shown.last().getByRole('textbox', { name: field, exact: true }) : shown.last().getByLabel(field, { exact: true });
        const before = await input.inputValue();
        await input.fill('Not saved yet');
        await beside(page);
        await expect(page.getByRole('dialog', { name: question }), name + ' asks').toBeVisible();
        await settled(page);
        await beside(page);
        await page.waitForTimeout(300);
        await expect(page.getByRole('dialog', { name: question }), 'The question stays').toBeVisible();
        await page.getByRole('button', { name: 'Keep editing' }).click();
        await expect(input).toHaveValue('Not saved yet');
        await settled(page);
        await beside(page);
        await page.getByRole('button', { name: 'Discard', exact: true }).click();
        await expect(shown, name + ' closes after the answer').toHaveCount(below);
        await settled(page);
        await show(page);
        await expect(input).toHaveValue(before);
        // Text that was typed and taken back is nothing to lose.
        await settled(page);
        await input.fill('Short'); await input.fill(before);
        await beside(page);
        await expect(shown).toHaveCount(below);
      }

      // The post drawer: its address, its row and the row underneath.
      await page.goto(staff + '/feedback?sort=newest');
      const row = page.getByRole('link', { name: 'Layers ' + mark, exact: true }), drawer = page.locator(open + '.record-drawer');
      await row.click();
      await expect(drawer.locator('.detail-grid')).toBeVisible(); await settled(page);
      await still(page);
      const neighbour = await page.locator('.post-row a', { hasText: 'Neighbour ' + mark }).first().boundingBox();
      const free = (await drawer.boundingBox()).x;
      await beside(page, Math.min(neighbour.x + 6, free - 4), neighbour.y + neighbour.height / 2);
      await expect(drawer).toHaveCount(0);
      await page.waitForTimeout(400);
      assert(!new URL(page.url()).searchParams.has('post') && page.url().includes('sort=newest'), 'The row underneath opened, or the address was lost: ' + page.url());
      await expect(row).toBeFocused();
      if (kind === 'mouse') {
        await row.click();
        await expect(drawer.locator('.detail-grid')).toBeVisible(); await settled(page);
        for (const [x, y] of [[4, 450], [1437, 450], [900, 3]]) {
          await beside(page, x, y); await expect(drawer).toHaveCount(0); await settled(page);
          await row.click(); await expect(drawer.locator('.detail-grid')).toBeVisible(); await settled(page);
        }
        // A press that starts inside, or ends inside, is not a click beside it.
        await still(page);
        const body = await drawer.locator('.post-body').boundingBox();
        for (const [from, to] of [[[body.x + 40, body.y + 8], [100, 500]], [[100, 500], [body.x + 40, body.y + 8]]]) {
          await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 5 }); await page.mouse.up();
          await page.waitForTimeout(300); await expect(drawer).toHaveCount(1);
        }
      } else { await row.click(); await expect(drawer.locator('.detail-grid')).toBeVisible(); await settled(page); }
      // A menu on top closes alone. So does a choice in a window.
      await drawer.getByRole('button', { name: own }).click();
      await expect(page.getByRole('menu')).toBeVisible(); await page.waitForTimeout(200);
      await beside(page);
      await expect(page.getByRole('menu')).toHaveCount(0); await page.waitForTimeout(300); await expect(drawer).toHaveCount(1);
      await drawer.getByRole('button', { name: 'Edit details' }).click();
      await expect(page.locator(open)).toHaveCount(2); await settled(page);
      await page.locator(open).last().getByRole('combobox').first().click();
      await expect(page.getByRole('listbox')).toBeVisible(); await page.waitForTimeout(200);
      await beside(page);
      await expect(page.getByRole('listbox')).toHaveCount(0); await page.waitForTimeout(300); await expect(page.locator(open)).toHaveCount(2);
      await beside(page); await expect(page.locator(open)).toHaveCount(1); await settled(page);
      // Text in the comment field asks. While it is being sent, the drawer stays and says so.
      const text = drawer.locator('.comment-compose textarea');
      await text.fill('Hold this ' + kind);
      await beside(page);
      await page.getByRole('dialog', { name: question }).getByRole('button', { name: 'Keep editing' }).click();
      await expect(text).toHaveValue('Hold this ' + kind); await settled(page);
      let go; const held = new Promise(resolve => { go = resolve; });
      await page.route('**/comments', async route => { await held; await route.continue(); });
      await drawer.getByRole('button', { name: 'Post comment' }).click();
      await beside(page);
      await expect(drawer.getByText('Still saving…')).toBeVisible();
      await expect(page.getByRole('dialog', { name: question })).toHaveCount(0);
      go();
      await expect(drawer.getByText('Hold this ' + kind)).toBeVisible(); await expect(drawer.getByText('Still saving…')).toHaveCount(0);
      await beside(page); await expect(drawer).toHaveCount(0);
      await page.unroute('**/comments');

      // Customers and the menu on a phone.
      const visitor = await (await browser.newContext({ viewport: options.viewport ?? { width: 1440, height: 900 }, hasTouch: kind === 'touch' })).newPage();
      await visitor.goto(origin + '/w/lumen');
      const share = visitor.getByRole('button', { name: 'New post' }).first();
      await share.click(); await expect(visitor.locator(open)).toHaveCount(1); await settled(visitor);
      await beside(visitor); await expect(visitor.locator(open)).toHaveCount(0); await settled(visitor);
      await share.click(); await settled(visitor);
      await visitor.getByLabel('Title', { exact: true }).fill('An idea'); await beside(visitor);
      await visitor.getByRole('button', { name: 'Discard', exact: true }).click(); await expect(visitor.locator(open)).toHaveCount(0);
      await visitor.context().close();
      await page.context().close();
      done('a ' + kind + ' click beside a window closes the top one only, and never loses text');
    }
    const small = await enter({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await small.getByRole('button', { name: 'Open menu' }).click();
    await expect(small.locator('[data-side-drawer]')).toBeVisible(); await small.waitForTimeout(400);
    await small.touchscreen.tap(384, 500);
    await expect(small.locator('[data-side-drawer]')).toHaveCount(0);
    await small.context().close();

    // Every card: the same way from its edge to the title, to the line under it and to its content.
    const measure = scope => scope.evaluate(root => Object.fromEntries([...root.querySelectorAll('.panel-top')].map(top => {
      const card = top.closest('.content-panel').getBoundingClientRect(), box = top.getBoundingClientRect(), title = top.querySelector('h2').getBoundingClientRect(), note = top.querySelector('p')?.getBoundingClientRect();
      const next = top.nextElementSibling, inner = next && (next.matches('.grid') ? next.firstElementChild : next), content = inner?.getBoundingClientRect(), buttons = [...top.querySelectorAll('button, label')].at(-1)?.getBoundingClientRect();
      const round = value => value === undefined ? undefined : Math.round(value * 10) / 10;
      return [top.querySelector('h2').textContent, { top: round(title.top - card.top - 1), left: round(title.left - card.left - 1), note: note && round(note.top - title.bottom), content: content && round(content.top - box.bottom),
        button: buttons && [round(buttons.top - card.top - 1), round(card.right - buttons.right - 1)], height: round(card.height) }];
    })));
    const table = {};
    const file = async page => {
      await page.locator('.detail-aside input[type=file]').setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('A plan') });
      await expect(page.getByText('PNG, JPEG, PDF or text · up to 2 MB')).toBeVisible();
      await page.getByRole('button', { name: 'Add attachment' }).click();
      await expect(page.locator('.file-list li').first()).toBeVisible();
    };
    for (const state of ['empty', 'filled']) {
      for (const [look, options] of [['light', {}], ['dark', { colorScheme: 'dark' }], ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
        const page = await enter(options);
        for (const [place, path] of [['drawer', '/feedback?post='], ['page', '/post/']]) {
          await page.goto(staff + path + (state === 'empty' ? other : id));
          await expect(page.getByText(/distinct source/)).toBeVisible();
          if (state === 'filled' && look === 'light' && place === 'drawer') {
            await file(page.locator('.record-drawer')); 
            await page.getByRole('button', { name: 'Link submission' }).click();
            await page.locator('.list-window li').first().getByRole('button').click();
            await expect(page.getByText('1 distinct source', { exact: false })).toBeVisible();
            await page.locator('.list-window').getByRole('button', { name: 'Close dialog' }).click();
            await page.reload(); await expect(page.getByText(/1 distinct source/)).toBeVisible();
          }
          await page.waitForTimeout(500);
          const cards = table[`${state} ${look} ${place}`] = await measure(page.locator('main, .record-drawer').last());
          assert.deepEqual(Object.keys(cards), ['Linked evidence', 'Discussion', 'Details', 'Voters', 'Attachments']);
          for (const [name, card] of Object.entries(cards)) {
            const side = ['Details', 'Voters', 'Attachments'].includes(name), edge = look === 'phone' ? 16 : side ? 20 : 24, where = `${state} ${look} ${place} ${name} ${JSON.stringify(card)}`;
            for (const [key, want] of [['top', edge], ['left', edge], ['note', 2], ['content', 12]]) if (card[key] !== undefined) assert(Math.abs(card[key] - want) <= 1, `${key} should be ${want}: ${where}`);
            if (card.button) for (const value of card.button) assert(Math.abs(value - edge) <= 1, 'button edge: ' + where);
          }
          if (state === 'empty') assert(Math.abs(cards.Voters.height - cards.Attachments.height) <= 1);
          else await expect(page.getByText('1 file', { exact: true })).toBeVisible();
        }
        await page.context().close();
      }
    }
    // On a slow computer a closed menu or window must not take the letters someone is already typing elsewhere.
    const slow = await enter(), text = 'Typed at once 1', find = slow.getByRole('searchbox', { name: 'Search feedback' });
    const session = await slow.context().newCDPSession(slow), pace = rate => session.send('Emulation.setCPUThrottlingRate', { rate });
    for (const [name, show] of [['filter menu', async () => { await slow.getByRole('button', { name: /^Status: / }).click(); await slow.getByRole('menuitemcheckbox', { name: 'Planned' }).click(); }],
      ['choice', () => slow.getByRole('combobox', { name: 'Board' }).click()], ['window', press('New post').bind(null, slow)]]) for (const rate of [1, 4, 10]) for (let round = 0; round < 3; round++) {
      await slow.goto(staff + '/feedback'); await expect(find).toBeVisible(); await slow.waitForTimeout(300);
      await show(); await slow.waitForTimeout(300); await pace(rate);
      await slow.keyboard.press('Escape');
      if (name === 'filter menu') await find.focus();
      else await expect.poll(async () => { await find.focus(); return find.evaluate(node => node === document.activeElement); }, { intervals: [5] }).toBe(true);
      await slow.keyboard.type(text); await slow.waitForTimeout(400); await pace(1);
      await expect(find, `${name}, ${rate} times slower`).toHaveValue(text);
      await expect(slow.locator('[role=menu], [role=listbox], ' + open)).toHaveCount(0);
    }
    // Someone who stays gets the focus back on the button, as before.
    await slow.goto(staff + '/feedback');
    const status = slow.getByRole('button', { name: /^Status: / });
    await status.click(); await slow.keyboard.press('Escape'); await expect(status).toBeFocused();
    await press('New post')(slow); await expect(slow.locator(open)).toBeVisible(); await slow.keyboard.press('Escape');
    await expect(slow.getByRole('button', { name: 'New post', exact: true })).toBeFocused();
    await slow.context().close();
    done('letters typed right after closing a menu, a choice or a window all arrive');
    if (process.env.SHOW_CARDS) console.log(JSON.stringify(table));
    done('every card on a post has the same spacing, empty and filled, light, dark and on a phone');
  } finally { await browser.close(); }
}
