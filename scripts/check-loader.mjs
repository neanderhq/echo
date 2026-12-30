import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';
import { galleryBrowser } from './gallery-browser.mjs';

/** While the app or a whole page loads, one logo beats quietly in the middle. A failure ends it. */
export async function checkLoader(origin, done = name => console.log('PASS ' + name), pictures) {
  const { cookie } = await call(origin, '/api/team/login', { value: { email: 'admin@lumen.example', password } });
  const [name, value] = cookie.split('='), staff = '/w/lumen/staff', team = '/api/echo/lumen', portal = '/api/portal/lumen';
  const post = (await call(origin, portal + '/posts')).result.posts[0].id;
  const browser = await galleryBrowser();
  const enter = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', ...options });
    await context.addCookies([{ name, value, url: origin }]);
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    return page;
  };
  // Holds the answers whose path matches until they are let go.
  const hold = async (page, match) => {
    let release; const wait = new Promise(resolve => { release = resolve; });
    const rule = url => url.pathname.startsWith('/api/') && match(url.pathname);
    await page.route(rule, async route => { await wait; await route.continue().catch(() => undefined); });
    return async () => { release(); await page.unroute(rule); };
  };
  const look = page => page.evaluate(() => {
    const seen = [...document.querySelectorAll('[data-heart]')].filter(node => node.checkVisibility()), node = seen[0];
    if (!node) return { loaders: 0 };
    const box = node.getBoundingClientRect(), logo = node.querySelector('[data-heart-logo]'), status = node.closest('[role=status]');
    const content = (document.querySelector('[role=dialog] .post-record') ?? document.querySelector('.settings-page') ?? document.querySelector('main'))?.getBoundingClientRect(), wrapper = node.closest('[data-app-loader], [data-page-loader]');
    return { loaders: seen.length, statuses: document.querySelectorAll('[role=status]:has([data-heart])').length, text: status.innerText.trim(), size: box.width, round: getComputedStyle(logo).borderRadius,
      middle: box.left + box.width / 2, center: content ? content.left + content.width / 2 : innerWidth / 2, moving: node.getAnimations({ subtree: true }).length,
      rings: [...node.querySelectorAll('[data-heart-ring]')].map(ring => getComputedStyle(ring).opacity), sideways: document.documentElement.scrollWidth > innerWidth,
      // The widest ring stays inside the part that cuts off.
      room: (() => { const around = wrapper.getBoundingClientRect(), widest = box.width * 1.05 + 1; return Math.min(box.left + box.width / 2 - around.left, around.right - box.left - box.width / 2, box.top + box.height / 2 - around.top, around.bottom - box.top - box.height / 2) >= widest; })(),
      spinning: document.querySelectorAll('[data-app-loader] [data-loader=spin], [data-loader=shimmer]').length };
  });
  const loading = async (page, where, { size = 48, still = false } = {}) => {
    await expect(page.locator('[data-heart]').first()).toBeVisible();
    await page.waitForTimeout(500);
    const now = await look(page), text = where + ' ' + JSON.stringify(now);
    assert(now.loaders === 1 && now.statuses === 1 && now.text && now.size === size && now.round === '50%' && !now.sideways && now.room && !now.spinning, text);
    assert(Math.abs(now.middle - now.center) <= 1.5, text);
    if (still) assert(now.moving === 0 && now.rings.every(opacity => opacity === '0'), text); else assert.equal(now.moving, 3, text);
    if (pictures) await page.screenshot({ path: `${pictures}/loader-${where.replace(/\W+/g, '-')}.png` });
  };
  try {
    const pages = [
      ['the app', staff, path => path === team, 48], ['dashboard', staff, path => path === team + '/dashboard'], ['feedback', staff + '/feedback', path => path === team + '/posts'],
      ['prioritization', staff + '/prioritization', path => path === team + '/prioritization'], ['releases', staff + '/releases', path => path === team + '/releases'],
      ['people', staff + '/people', path => path === team + '/members' || path === team + '/invitations'], ['activity', staff + '/settings/activity', path => path === team + '/activity'],
      ['a post', staff + '/post/' + post, path => path === team + '/posts/' + post], ['a post in the panel', staff + '/feedback?post=' + post, path => path === team + '/posts/' + post, 36],
      ['the public page', '/w/lumen', path => path === portal], ['public posts', '/w/lumen', path => path === portal + '/posts'], ['roadmap', '/w/lumen/roadmap', path => path === portal + '/roadmap'],
      ['changelog', '/w/lumen/changelog', path => path === portal + '/releases'], ['a public post', '/w/lumen/post/' + post, path => path === portal + '/posts/' + post],
      ['an email link', '/join#token=' + 'a'.repeat(43), path => path === '/api/onboarding/inspect'],
    ];
    for (const [kind, options] of [['desktop light', {}], ['desktop dark', { colorScheme: 'dark' }], ['phone light', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
      const page = await enter(options);
      for (const [title, path, match, size] of pages) {
        const go = await hold(page, match);
        await page.goto(origin + path); await loading(page, `${title} ${kind}`, { size });
        await go(); await expect(page.locator('[data-heart]')).toHaveCount(0);
        await page.goto('about:blank');
      }
      await page.context().close();
    }
    done('one beating logo stands in the middle while the app, a page or a record loads');

    const calm = await enter({ reducedMotion: 'reduce' }), go = await hold(calm, path => path === team + '/dashboard');
    await calm.goto(origin + staff); await loading(calm, 'reduced motion', { still: true }); await go();
    await expect(calm.locator('[data-heart]')).toHaveCount(0);
    await calm.context().close();
    done('with less motion the logo stands still, without rings');

    const page = await enter();
    // Two waits in a row are one heartbeat.
    const first = await hold(page, path => path === team), second = await hold(page, path => path === team + '/dashboard');
    const started = () => page.locator('[data-heart-logo]').evaluate(node => node.getAnimations()[0].startTime);
    await page.goto(origin + staff); await expect(page.locator('[data-app-loader] [data-heart]')).toBeVisible();
    const before = await started(); await first();
    await expect(page.locator('[data-page-loader] [data-heart]')).toBeVisible();
    assert.equal(await started(), before, 'The heartbeat started again');
    await second(); await expect(page.locator('[data-heart]')).toHaveCount(0);

    // A search keeps the page. The logo is for whole pages only.
    await page.goto(origin + staff + '/prioritization'); await expect(page.getByRole('table')).toBeVisible();
    for (const [path, field, match] of [['/prioritization', 'Search ideas', '/prioritization'], ['/people', 'Search people', '/members'], ['/feedback', 'Search feedback', '/posts']]) {
      await page.goto(origin + staff + path); await expect(page.locator('[data-heart]')).toHaveCount(0); await expect(page.locator('.list-table, .post-list').first()).toBeVisible();
      const later = await hold(page, item => item === team + match), asked = page.waitForRequest(request => new URL(request.url()).pathname === team + match);
      await page.getByRole('textbox', { name: field }).or(page.getByRole('searchbox', { name: field })).fill('weekly'); await asked; await page.waitForTimeout(400);
      await expect(page.locator('[data-heart]')).toHaveCount(0); await later();
    }

    // A failure says so and offers another try.
    await page.route(url => url.pathname === team + '/dashboard', route => route.fulfill({ status: 503, json: { error: 'Try again shortly.' } }));
    await page.goto(origin + staff); await expect(page.getByText('Try again shortly.')).toBeVisible();
    await expect(page.locator('[data-heart]')).toHaveCount(0); await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    done('waits in a row share one heartbeat, searches keep the page, and a failure ends it');
  } finally { await browser.close(); }
}
