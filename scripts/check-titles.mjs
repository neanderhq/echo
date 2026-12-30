import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';
import { galleryBrowser } from './gallery-browser.mjs';

const app = 'Neander Customer Feedback', company = 'Lumen Labs';
/** Every page names itself in the browser tab: "Page · App", or "Page · Company" for customers. */
export async function checkTitles(origin, done = name => console.log('PASS ' + name)) {
  const mark = randomUUID().slice(0, 8), secret = 'Private request ' + mark, open = 'Open request ' + mark, shipped = 'Shipped ' + mark;
  const admin = (await call(origin, '/api/team/login', { value: { email: 'admin@lumen.example', password } })).cookie;
  const team = '/api/echo/lumen', portal = '/w/lumen', home = portal + '/staff';
  const write = (path, value) => call(origin, team + path, { cookie: admin, value });
  const board = (await write('/boards', { name: 'Hidden ' + mark, slug: 'hidden-' + mark, description: '', audience: 'staff' })).result.id;
  const publicBoard = (await call(origin, team, { cookie: admin })).result.boards.find(item => item.slug === 'features');
  const post = async (title, target) => (await write('/posts', { board: target, title, body: 'Checks the name in the tab.', category: null, key: randomUUID() })).result.id;
  const hidden = await post(secret, board), id = await post(open, publicBoard.id);
  const browser = await galleryBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage();
    page.setDefaultTimeout(15000);
    // One title element, and the name of the app or company once.
    const titled = async (name, of = app) => {
      const title = name === of ? of : `${name} · ${of}`;
      await expect(page).toHaveTitle(title);
      expect(await page.locator('title').evaluateAll(items => items.filter(item => item.namespaceURI.endsWith('xhtml')).map(item => item.textContent))).toEqual([title]);
    };
    const visit = async (path, name, of) => {
      const response = await page.goto(origin + path);
      // The page has a title before any script runs.
      const early = /<title>([^<]*)<\/title>/.exec(await response.text())?.[1] ?? '';
      // Only an unknown company is answered with an empty page that the script fills.
      if (path !== '/w/nobody') expect(early, path).toContain(of ?? app);
      expect(early, path).not.toContain(mark);
      await titled(name, of);
    };

    for (const [path, name] of [['/', 'Sign in'], ['/start', 'Create a workspace'], ['/join', 'This link does not work'], ['/email/unsubscribe', 'Unsubscribe from feedback emails'], ['/no-such-page', 'Page not found'], ['/w/nobody', 'Page not found']]) await visit(path, name);
    for (const path of ['/feedback', '/feedback?post=' + hidden, '/post/' + hidden, '/people']) await visit(home + path, 'Sign in');
    done('signed-out screens say what they are, and never name a record');

    const places = [['', 'Feedback'], ['/board/features', publicBoard.name], ['/roadmap', 'Roadmap'], ['/changelog', 'Changelog'], ['/post/' + id, open], ['/confirm', 'This link does not work'],
      ['/post/' + hidden, 'Post unavailable'], ['/board/hidden-' + mark, 'This board is not public'], ['/changelog/' + randomUUID(), 'Update unavailable'], ['/no-such-page', 'Page unavailable']];
    for (const [path, name] of places) await visit(portal + path, name, company);
    await visit('/embed/lumen/roadmap', 'Roadmap', company);
    await page.goto(origin + portal);
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    for (const name of ['Roadmap', 'Changelog', 'Feedback']) { await nav.getByRole('link', { name }).click(); await titled(name, company); }
    await page.goBack(); await titled('Changelog', company);
    await page.goBack(); await titled('Roadmap', company);
    await page.goForward(); await titled('Changelog', company);
    done('public pages carry the company’s name, also with Back and Forward');

    await page.goto(origin + '/');
    await page.getByLabel('Email address').fill('admin@lumen.example');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await titled('Dashboard');
    const sidebar = page.locator('[data-app-sidebar]').first(), settings = page.getByRole('navigation', { name: 'Settings' });
    const pages = [['Feedback', '/feedback'], ['Prioritization', '/prioritization'], ['Releases', '/releases'], ['People', '/people'], ['Dashboard', '']];
    for (const [name] of pages) { await sidebar.getByRole('link', { name, exact: true }).click(); await titled(name); await expect(page.locator('h1')).toHaveText(name); }
    await page.goBack(); await titled('People');
    await page.goForward(); await titled('Dashboard');
    const sections = ['Password', 'Notifications', 'Company', 'Boards', 'Share', 'Activity', 'Profile'];
    await sidebar.getByRole('link', { name: 'Settings', exact: true }).click(); await titled('Profile');
    for (const name of sections) { await settings.getByRole('link', { name, exact: true }).click(); await titled(name); await expect(page.locator('h1')).toHaveText(name); }
    for (const [name, path] of [...pages, ...sections.map(name => [name, '/settings/' + name.toLowerCase()])]) await visit(home + path, name);
    await visit(home + '/no-such-page', 'Page unavailable');
    await visit(home + '/post/' + randomUUID(), 'Post unavailable');
    done('every team page and settings section uses the word in the side panel');

    await visit(home + '/post/' + hidden, secret);
    await visit(home + '/feedback?sort=newest', 'Feedback');
    await page.getByRole('link', { name: open, exact: true }).click(); await titled(open);
    await page.getByRole('button', { name: 'Close dialog' }).click(); await titled('Feedback');
    await page.getByRole('link', { name: secret, exact: true }).click(); await titled(secret);
    await page.goBack(); await titled('Feedback');
    await page.goForward(); await titled(secret);
    await page.reload(); await titled(secret);
    await page.keyboard.press('Escape'); await titled('Feedback');
    done('an open post names the tab, and closing it brings the old name back');

    const release = (await write('/releases', { title: shipped, body: 'A small improvement.', kind: 'improved', labels: [], posts: [] })).result.id;
    await visit(portal + '/changelog/' + release, 'Update unavailable', company);
    const version = (await call(origin, team + '/releases?staff=1', { cookie: admin })).result.find(item => item.id === release).version;
    await write(`/releases/${release}/publication`, { version, published: true });
    await visit(portal + '/changelog/' + release, shipped, company);
    await page.getByRole('link', { name: 'Back to changelog' }).click(); await titled('Changelog', company);
    done('a release names the tab once customers can read it');
    await context.close();
  } finally { await browser.close(); }
}
