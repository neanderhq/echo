import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { demoPassword as password } from './check-feedback.mjs';
import { galleryBrowser } from './gallery-browser.mjs';

/** The person's row fills the side panel, open or collapsed, and its menu holds "Sign out". */
export async function checkUserMenu(origin, done = name => console.log('PASS ' + name)) {
  const browser = await galleryBrowser(), staff = origin + '/w/lumen/staff', menu = '[data-side-menu][data-state=open]';
  const enter = async (email, options = {}, who) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })).newPage();
    page.setDefaultTimeout(15000);
    if (who) await page.route(url => url.pathname === '/api/echo/lumen', async route => {
      const response = await route.fetch(), data = await response.json();
      if (data.viewer) Object.assign(data.viewer, who);
      await route.fulfill({ response, json: data });
    });
    await page.goto(origin + '/');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/staff**');
    await expect(page.locator('[data-ui=user-menu]').first()).toBeAttached();
    return page;
  };
  // Panels and menus slide, so wait until two looks agree.
  const box = async locator => {
    let last, now = await locator.boundingBox();
    do { last = now; await locator.page().waitForTimeout(150); now = await locator.boundingBox(); } while (JSON.stringify(last) !== JSON.stringify(now));
    return now;
  };
  // The row starts and ends where the entries above it do, and the menu is as wide as the row.
  const lined = async (page, panel, name) => {
    const row = panel.locator('[data-ui=user-menu]'), a = await box(row), b = await box(panel.locator('[data-ui=destination]').first());
    assert(Math.abs(a.x - b.x) <= 1 && Math.abs(a.width - b.width) <= 1, `${name}: row ${JSON.stringify(a)}, entry ${JSON.stringify(b)}`);
    assert.equal(await panel.locator('[data-side-account] > *').count(), 1, name + ': nothing stands beside the row');
    return { row, a };
  };
  // The row is highlighted exactly while its menu is open, also when the pointer is elsewhere.
  const lit = async (row, open, name) => {
    await expect(row, name).toHaveAttribute('aria-expanded', String(open));
    await expect.poll(() => row.evaluate(node => { const probe = document.createElement('i'); probe.style.background = 'var(--secondary)'; node.append(probe);
      const same = getComputedStyle(node).backgroundColor === getComputedStyle(probe).backgroundColor; probe.remove(); return same; }), name + (open ? ': highlighted' : ': plain')).toBe(open);
  };
  const signedOut = async page => {
    await page.waitForURL(origin + '/');
    assert.equal((await page.request.get(origin + '/api/echo/lumen/members?q=&page=1&kind=staff')).status(), 401);
  };
  try {
    for (const [role, email] of [['admin', 'admin@lumen.example'], ['manager', 'maya@lumen.example'], ['contributor', 'sam@lumen.example']]) for (const colorScheme of ['light', 'dark']) {
      const page = await enter(email, { colorScheme }), panel = page.locator('#app-sidebar'), name = role + ' ' + colorScheme;
      const { row, a } = await lined(page, panel, name);
      await row.click();
      const shown = page.locator(menu), b = await box(shown);
      assert(Math.abs(a.width - b.width) <= 1, `${name}: menu ${b.width}, row ${a.width}`);
      assert.equal((await shown.getByRole('menuitem').allTextContents()).at(-1), 'Sign out');
      await expect(shown).toContainText(email);
      await page.mouse.move(700, 300);
      await lit(row, true, name);
      await page.keyboard.press('Escape');
      await expect(shown).toHaveCount(0);
      await expect(row).toBeFocused();
      await lit(row, false, name);
      // Collapsed, the picture stays and opens the same menu to the right.
      await panel.getByRole('button', { name: 'Collapse sidebar' }).click();
      await page.mouse.move(700, 500);
      const small = (await lined(page, panel, name + ' collapsed')).a, picture = await box(row.locator('[data-ui=avatar]'));
      assert(picture.width >= 24 && picture.x >= small.x && picture.x + picture.width <= small.x + small.width, 'The picture is whole');
      await row.hover();
      await expect(page.locator('[data-side-hint]').first()).toBeVisible();
      // By keyboard alone: open, reach the last entry, leave.
      await row.focus();
      await page.keyboard.press('Enter');
      await expect(shown).toBeVisible();
      const right = await box(shown);
      assert(right.x >= small.x + small.width && right.y >= 0 && right.y + right.height <= 900, 'The menu opens to the right');
      await page.mouse.move(700, 300);
      await lit(row, true, name + ' collapsed');
      await page.keyboard.press('ArrowUp'); await page.keyboard.press('End');
      await expect(shown.getByRole('menuitem', { name: 'Sign out' })).toBeFocused();
      await page.keyboard.press('Enter');
      await signedOut(page);
      await page.context().close();
    }
    done('the person’s row fills the panel for every role and signs out from its menu');

    const long = { name: 'Maximiliana Konstantinopoulou-Featherstonehaugh', email: 'maximiliana.konstantinopoulou-featherstonehaugh@customer-experience.example' };
    for (const width of [1440, 390, 320]) {
      const phone = width < 901, page = await enter('admin@lumen.example', { viewport: { width, height: phone ? 780 : 900 }, hasTouch: phone }, long);
      if (phone) await page.getByRole('button', { name: 'Open menu' }).tap();
      const panel = page.locator(phone ? '[data-side-drawer] [data-app-sidebar]' : '#app-sidebar'), { row, a } = await lined(page, panel, 'long ' + width);
      await expect(row).toContainText(long.name);
      if (phone) await row.tap(); else await row.click();
      const shown = page.locator(menu), b = await box(shown);
      assert(b.x >= 0 && b.x + b.width <= width && Math.abs(a.width - b.width) <= 1, `long ${width}: menu ${JSON.stringify(b)}`);
      assert(await shown.evaluate(node => node.scrollWidth <= node.clientWidth), 'A long address is cut, not wider');
      if (phone) for (const item of await shown.getByRole('menuitem').all()) assert((await item.boundingBox()).height >= 44, 'Entries are easy to tap');
      const leave = shown.getByRole('menuitem', { name: 'Sign out' });
      if (phone) await leave.tap(); else await leave.click();
      await signedOut(page);
      await page.context().close();
    }
    done('long names fit and signing out works in the phone drawer');

    // In the phone drawer, the first press beside the open menu closes only the menu, the second one the drawer.
    for (const [kind, press, move] of [['mouse', (page, x, y) => page.mouse.click(x, y), true], ['touch', (page, x, y) => page.touchscreen.tap(x, y), false]]) {
      const page = await enter('admin@lumen.example', { viewport: { width: 390, height: 780 }, hasTouch: !move });
      const open = page.getByRole('button', { name: 'Open menu' }), drawer = page.locator('[data-side-drawer]'), row = drawer.locator('[data-ui=user-menu]'), shown = page.locator(menu);
      const tap = async locator => { const { x, y, width, height } = await box(locator); await press(page, x + width / 2, y + height / 2); };
      const show = async () => { await tap(row); await expect(shown).toBeVisible(); await box(shown); };
      const stays = async what => { await expect(shown, what).toHaveCount(0); await page.waitForTimeout(600); await expect(drawer, what).toHaveAttribute('data-state', 'open'); };
      const url = page.url();
      await tap(open);
      for (let round = 0; round < 2; round++) {
        await show();
        if (move) await page.mouse.move(370, 300);
        await lit(row, true, kind);
        await press(page, 370, 300);
        await stays(kind + ' beside the panel closes the menu alone');
        await press(page, 370, 300);
        await expect(drawer, kind + ' again closes the panel').toHaveCount(0);
        await tap(open);
      }
      await show();
      await page.keyboard.press('Escape');
      await stays('Escape closes the menu alone');
      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      assert.equal(page.url(), url, 'Nothing behind the panel was pressed');
      await page.context().close();
    }
    done('the row stays highlighted with its menu, and each press beside closes one layer, with mouse and touch');

    // In a window of medium width, settings and lists keep their last column and button.
    const wide = await enter('admin@lumen.example');
    await wide.goto(staff + '/settings/password');
    await expect(wide.locator('.settings-nav a[aria-current]')).toBeVisible();
    const sections = await wide.locator('.settings-nav a').evaluateAll(links => links.map(link => link.getAttribute('href')));
    assert(sections.length > 5);
    for (const folded of [false, true]) for (const width of [768, 901, 1000, 1100, 1101]) {
      await wide.setViewportSize({ width: 1440, height: 900 });
      const fold = wide.locator('#app-sidebar').getByRole('button', { name: folded ? 'Collapse sidebar' : 'Expand sidebar' });
      if (await fold.count()) await fold.click();
      await wide.setViewportSize({ width, height: 900 });
      for (const path of [...sections, '/w/lumen/staff/feedback', '/w/lumen/staff/prioritization', '/w/lumen/staff/releases', '/w/lumen/staff/people']) {
        await wide.goto(origin + path);
        await expect(wide.locator('main h1')).toBeVisible(); await wide.waitForLoadState('networkidle');
        if (path.includes('/settings/')) await expect(wide.locator('.settings-nav a[aria-current]')).toBeVisible();
        const cut = await wide.evaluate(() => [...document.querySelectorAll('main :is(button, a, input, th, td)')].filter(node => {
          if (node.closest('.settings-nav, .sr-only') || !node.getClientRects().length) return false;
          const box = node.getBoundingClientRect(); if (box.width < 2) return false;
          for (let up = node.parentElement; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible' && box.right > up.getBoundingClientRect().right + 1) return true;
          return box.right > innerWidth + 1;
        }).map(node => node.getAttribute('aria-label') || node.textContent.trim().slice(0, 40)));
        assert.deepEqual(cut, [], `${path} at ${width}${folded ? ' folded' : ''}`);
        if (!path.includes('/settings/')) continue;
        const menu = await wide.locator('.settings-nav').evaluate(node => { const box = node.getBoundingClientRect(), at = node.querySelector('[aria-current]').getBoundingClientRect(), page = document.querySelector('.settings-page').getBoundingClientRect(); return { above: box.bottom <= page.top + 1, seen: at.left >= box.left - 1 && at.right <= box.right + 1 }; });
        assert.deepEqual(menu, { above: width <= 1100, seen: true }, `sections of ${path} at ${width}`);
      }
    }
    done('settings and lists are whole in windows of medium width');

    // Two panels side by side end at the same line, also when one has less to show. Below each other they are as tall as their content.
    await wide.route(url => url.pathname.endsWith('/lumen/dashboard'), async route => {
      const response = await route.fetch(), data = await response.json();
      data.recent = { posts: data.recent.posts.slice(0, 1), total: 1 };
      await route.fulfill({ response, json: data });
    });
    for (const width of [1440, 1001, 1000, 390]) {
      await wide.setViewportSize({ width, height: 900 });
      await wide.goto(staff);
      const pair = wide.locator('.dashboard-pair > section');
      await expect(pair).toHaveCount(2);
      const read = () => pair.evaluateAll(list => list.map(node => { const box = node.getBoundingClientRect(), row = node.querySelector('li').getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: box.height, row: row.height, start: row.top - box.top }; }));
      const [short, long] = await read(), where = `${width}: ${JSON.stringify([short, long])}`;
      if (width > 1000) assert(Math.abs(short.top - long.top) <= 1 && Math.abs(short.bottom - long.bottom) <= 1, where);
      else assert(long.top >= short.bottom && short.height < long.height, where);
      assert(Math.abs(short.start - long.start) <= 24 && Math.abs(short.row - long.row) <= 24, 'The content stays at the top with its own spacing, ' + where);
    }
    done('dashboard panels side by side end at the same line');
  } finally { await browser.close(); }
}
