import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { demoPassword as password } from './check-feedback.mjs';
import { galleryBrowser } from './gallery-browser.mjs';
import { still } from './still.mjs';

/** The company logo is its own button: mouse, keyboard and touch, in light and dark. */
export async function checkPicture(origin, done = name => console.log('PASS ' + name)) {
  const browser = await galleryBrowser(), path = origin + '/w/lumen/staff/settings/company', api = '/api/echo/lumen/logo';
  const enter = async (email, options = {}) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })).newPage();
    page.setDefaultTimeout(15000);
    await page.goto(origin + '/');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/staff**');
    await page.goto(path);
    return page;
  };
  // A real picture of any size, drawn by the browser.
  const drawn = async (page, color, size) => ({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(await page.evaluate(([fill, side]) => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = side;
    const ink = canvas.getContext('2d'); ink.fillStyle = fill; ink.fillRect(0, 0, side, side);
    return canvas.toDataURL('image/png').split(',')[1];
  }, [color, size]), 'base64') });
  const place = page => page.locator('[data-app-shell] > [data-app-sidebar] [data-side-home] [data-ui=home-mark]');
  try {
    for (const [kind, options] of [['mouse', { colorScheme: 'light' }], ['mouse', { colorScheme: 'dark' }], ['keyboard', { colorScheme: 'light' }], ['touch', { colorScheme: 'light', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['touch', { colorScheme: 'dark', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
      const page = await enter('admin@lumen.example', options), name = kind + ' ' + options.colorScheme;
      const add = page.getByRole('button', { name: 'Add logo', exact: true }), change = page.getByRole('button', { name: 'Change logo', exact: true });
      const button = page.locator('.picture-button'), layer = button.locator('.picture-layer'), badge = button.locator('.picture-badge');
      const press = async target => { if (kind === 'mouse') await target.click(); else if (kind === 'touch') await target.tap(); else { await target.focus(); await page.keyboard.press('Enter'); } };
      const pick = async (open, file) => { const [chooser] = await Promise.all([page.waitForEvent('filechooser'), open()]); await chooser.setFiles(file); };
      await expect(add).toBeVisible();
      await expect(page.getByRole('button', { name: /^(Upload|Replace|Remove)/ })).toHaveCount(0);
      await still(page);
      const { width, height } = await button.boundingBox();
      assert(width >= 40 && height >= 40, name);
      // The press area is larger than the picture: 44 px in each direction.
      assert(await button.evaluate(node => { const box = node.getBoundingClientRect(); return [[-1.5, 20], [41.5, 20], [20, -1.5], [20, 41.5]].every(([x, y]) => node.contains(document.elementFromPoint(box.x + x, box.y + y))); }), name + ': 44 px to press');
      if (kind === 'touch') { await expect(badge).toBeVisible(); await expect(layer).toHaveCSS('opacity', '0'); assert.equal((await badge.boundingBox()).width, 20); }
      else {
        await expect(badge).toBeHidden();
        await page.mouse.move(5, 5); await expect(layer).toHaveCSS('opacity', '0');
        if (kind === 'mouse') await button.hover(); else { await page.locator('.settings-page button').first().focus(); for (let i = 0; i < 8 && !await button.evaluate(node => node === document.activeElement); i++) await page.keyboard.press('Tab'); }
        await expect(layer).toHaveCSS('opacity', '1');
        assert.deepEqual(await button.boundingBox().then(box => [box.width, box.height]), [width, height], 'Nothing moves');
        await expect(page.getByRole('tooltip', { name: 'Add logo' })).toBeAttached();
      }
      // Leaving the chooser without a file changes nothing.
      await pick(() => press(add), []);
      await expect(add).toBeEnabled();
      await pick(() => press(add), { name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
      await expect(page.getByRole('alert').filter({ hasText: 'could not be opened as a picture' })).toBeVisible();
      await expect(add).toBeVisible();
      // While it is saved the button waits, and a second press does nothing.
      let release; const held = new Promise(resolve => { release = resolve; });
      await page.route('**' + api, async route => { await held; await route.continue(); }, { times: 1 });
      await pick(() => press(add), await drawn(page, '#2563eb', 300));
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await expect(layer).toHaveCSS('opacity', '1');
      let second = false; page.on('filechooser', () => { second = true; });
      await button.dispatchEvent('click'); await page.waitForTimeout(200);
      assert(!second, 'A second press does nothing while saving');
      page.removeAllListeners('filechooser');
      release();
      await expect(change).toBeVisible();
      await expect(change).toBeFocused();
      await expect(page.getByRole('status').filter({ hasText: 'Logo saved.' })).toBeAttached();
      if (kind !== 'touch') await expect(place(page).locator('img')).toBeVisible();
      const first = await change.locator('img').getAttribute('src');
      // A picture opens a menu. Escape leaves it and returns to the picture.
      await press(change);
      const menu = page.getByRole('menu');
      assert.deepEqual((await menu.getByRole('menuitem').allTextContents()), ['Choose another', 'Remove logo']);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0); await expect(change).toBeFocused();
      // Another picture, larger than any we keep. It is made smaller, not refused.
      await press(change);
      await expect(menu).toBeVisible();
      await pick(() => press(page.getByRole('menuitem', { name: 'Choose another' })), await drawn(page, '#16a34a', 4000));
      await expect.poll(() => change.locator('img').getAttribute('src')).not.toBe(first);
      await expect(menu).toHaveCount(0);
      // When saving fails, the reason stands in the row and the old picture stays.
      const kept = await change.locator('img').getAttribute('src');
      await page.route('**' + api, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Try again in a moment."}' }), { times: 1 });
      await press(change); await press(page.getByRole('menuitem', { name: 'Remove logo' }));
      await expect(page.getByRole('alert').filter({ hasText: 'Try again in a moment.' })).toBeVisible();
      assert.equal(await change.locator('img').getAttribute('src'), kept);
      await expect(menu).toHaveCount(0);
      await press(change); await press(page.getByRole('menuitem', { name: 'Remove logo' }));
      await expect(add).toBeVisible(); await expect(add).toBeFocused();
      if (kind !== 'touch') await expect(place(page).locator('img')).toHaveCount(0);
      await page.goto(origin + '/w/lumen');
      await expect(page.locator('.company .company-mark')).toBeVisible();
      await page.context().close();
    }
    done('the logo is its own button with mouse, keyboard and touch, in light and dark');
    for (const email of ['maya@lumen.example', 'sam@lumen.example']) {
      const page = await enter(email);
      await expect(page.locator('[data-app-shell]')).toBeVisible();
      await expect(page.locator('.picture-button')).toHaveCount(0);
      await page.context().close();
    }
    done('only an admin can change the logo');
  } finally { await browser.close(); }
}
