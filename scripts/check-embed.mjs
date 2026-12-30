import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium, expect } from '@playwright/test';
import { embedExample, signinExample } from '../lib/echo/signin-example.ts';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
/** The public page inside a client's website: who may show it, and visits that need no cookie. */
export async function checkEmbed(origin, latest, sql, done = name => console.log('PASS ' + name), pictures) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const admin = await login('admin@lumen.example'), manager = await login('maya@lumen.example');
  const allow = (site, options = {}, allowed = true) => call(origin, team + '/embed-sites', { value: { site, allowed }, cookie: admin, ...options });
  const policy = async path => { const answer = await fetch(origin + path, { redirect: 'manual' }); return [answer.headers.get('content-security-policy'), answer.headers.get('x-frame-options')]; };

  const anyPost = (await call(origin, portal + '/posts?sort=newest')).result.posts[0].id, { releases } = (await call(origin, portal + '/releases')).result;
  const open = ['/w/lumen', '/w/lumen/', '/w/lumen/roadmap', '/w/lumen/changelog', '/w/lumen/changelog/' + releases[0].id, '/w/lumen/post/' + anyPost, '/w/lumen/board/feature-requests', '/w/northstar', '/w/lumen?sort=newest'];
  for (const path of open) assert.deepEqual(await policy(path), [null, null], path);
  for (const path of ['/', '/join', '/start', '/email/unsubscribe', '/w/lumen/confirm', '/w/lumen/staff', '/w/lumen/staff/', '/w/lumen/staff/people', '/w/lumen/staff/settings/share', '/w/lumen/staff/post/' + anyPost, '/w/lumen/%73taff', '/w/lumen/%73taff/people', '/w/roadmap/staff', '/w/lumen/post/x/../../staff', '/w/lumen/unknown']) {
    assert.deepEqual(await policy(path), ["frame-ancestors 'none'", 'DENY'], path);
  }
  for (const path of ['/embed/lumen', '/embed/lumen/roadmap', '/embed/unknown', '/embed/%22;x', '/embed/northstar']) assert.deepEqual(await policy(path), ["frame-ancestors 'none'", null], path);
  await allow('https://www.client.example', { cookie: manager, status: 403 });
  await allow('https://www.client.example', { cookie: '', status: 401 });
  await allow('https://www.client.example', { from: 'https://unrelated.example', status: 403 });
  for (const bad of ['*', 'https://*.client.example', '*.client.example', 'http://client.example', 'https://a.example https://b.example', "'self'", 'https://a.example; script-src *', 'https://a.example,https://b.example', 'javascript:alert(1)', 'data:text/html,x', 'https://user:pass@a.example', 'com', '', 'https:']) await allow(bad, { status: 400 });
  assert.deepEqual((await allow('www.client.example/some/page?x=1')).result.sites, ['https://www.client.example']);
  await allow('HTTPS://WWW.Client.example:443');
  assert.deepEqual(await policy('/embed/lumen/roadmap'), ['frame-ancestors https://www.client.example', null]);
  assert.deepEqual((await policy('/embed/northstar'))[0], "frame-ancestors 'none'");
  assert.deepEqual(await policy('/w/lumen'), [null, null], 'The list does not decide about the public page');
  await allow('https://www.client.example', {}, false);
  assert.deepEqual((await policy('/embed/lumen'))[0], "frame-ancestors 'none'");
  done('any website may show the public page, listed ones the page to take part, and none the team pages');

  // The visit held by the page, as the server sees it.
  const inside = (path, value, visit = 'none', options = {}) => fetch(origin + path, { method: value === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Echo-Embed': visit, ...options }, body: value === undefined ? undefined : JSON.stringify(value) });
  const idea = (await call(origin, portal + '/posts?sort=newest')).result.posts[0];
  const votes = async () => (await call(origin, portal + '/posts/' + idea.id)).result.post.votes;
  const start = async email => {
    sql('DELETE FROM onboarding_attempts');
    const answer = await inside(portal + '/auth/identify', { email, action: { kind: 'vote', post: idea.id } });
    assert.equal(answer.status, 202);
    const { request } = await answer.json(), mail = await latest(email);
    return { request, code: mail.text.match(/\b(\d{8})\b/)?.[1], mail };
  };
  const before = await votes(), { request, code, mail } = await start('ivy@visitor.example');
  assert(code && mail.subject.startsWith(code) && !/https?:|#token/.test(mail.text), 'A code email carries no link');
  assert.equal(sql(`SELECT count(*) FROM onboarding_links WHERE token_hash IN ('${request}','${code}')`), '0');
  const wrong = String((Number(code) + 1) % 1e8).padStart(8, '0');
  assert.equal((await inside(portal + '/auth/confirm', { request, code: wrong, name: 'Ivy' })).status, 410);
  assert.equal((await inside(portal + '/auth/confirm', { request: request.slice(1) + 'A', code, name: 'Ivy' })).status, 410);
  assert.equal((await inside(portal + '/auth/confirm', { token: request, name: 'Ivy' })).status, 410);
  assert.equal((await inside('/api/portal/northstar/auth/confirm', { request, code, name: 'Ivy' })).status, 410);
  assert.equal(await votes(), before);
  const entered = await inside(portal + '/auth/confirm', { request, code, name: 'Ivy' });
  assert.equal(entered.status, 200);
  assert.equal(entered.headers.getSetCookie().length, 0, 'An embedded visit sets no cookie');
  const { visit, viewer } = await entered.json();
  assert.equal(await votes(), before + 1);
  assert.equal((await inside(portal + '/auth/confirm', { request, code, name: 'Ivy' })).status, 410);
  const second = await start('ivy2@visitor.example');
  for (let i = 0; i < 10; i++) await inside(portal + '/auth/confirm', { request: second.request, code: wrong });
  assert.equal((await inside(portal + '/auth/confirm', { request: second.request, code: second.code, name: 'Ivy' })).status, 429);
  done('a code from the email works once, with few guesses');

  const who = async (visitToken, extra) => (await (await inside(portal, undefined, visitToken, extra)).json()).viewer;
  assert.equal((await who(visit)).id, viewer.id);
  assert.equal(sql(`SELECT count(*) FROM sessions WHERE token_hash='${visit}'`), '0');
  assert.equal(sql(`SELECT expires_at<=now()+interval '1 day' FROM sessions WHERE account_id='${viewer.id}'`), 't');
  assert.equal((await call(origin, portal, { cookie: 'echo_visitor=' + visit })).result.viewer, null);
  assert.equal((await call(origin, team, { cookie: 'echo_session=' + visit })).result.viewer, null);
  assert.equal((await (await inside(team, undefined, visit)).json()).viewer, null);
  const normal = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  assert.equal(await who('none', { Cookie: normal }), null, 'The embedded page never uses the cookie');
  assert.equal(await who(normal.split('=')[1]), null);
  assert.equal(await who(admin.split('=')[1]), null);
  assert.equal((await inside(portal + `/posts/${idea.id}/vote`, { active: false }, visit, { Origin: 'https://www.client.example' })).status, 403);
  await inside(portal + '/auth/logout', {}, visit, { Cookie: normal });
  assert.equal(await who(visit), null);
  assert.equal((await call(origin, portal, { cookie: normal })).result.viewer.role, 'customer', 'Leaving the embed keeps the normal visit');
  done('embedded and normal visits never mix');

  // A client's own website, on another site, in a real browser.
  const { id: secretId, secret } = (await call(origin, team + '/customer-signin', { value: {}, cookie: admin })).result;
  const { feedbackLink } = await import('data:text/javascript,' + encodeURIComponent(signinExample(origin + '/w/lumen', 'lumen')));
  const page = path => `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;font-family:sans-serif"><h1 style="margin:16px">Client website</h1>${embedExample(path, 'Lumen Labs')}`;
  const personal = () => { process.env.FEEDBACK_SECRET = secret; try { return feedbackLink({ id: 'embed-1', email: 'embed@client.example', emailVerified: true, name: 'Embedded Customer' }, origin + '/embed/lumen'); } finally { delete process.env.FEEDBACK_SECRET; } };
  let fixed;
  const site = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(page({ '/public': origin + '/w/lumen', '/team': origin + '/w/lumen/staff', '/signin': origin + '/', '/known': fixed ??= personal() }[req.url] ?? origin + '/embed/lumen')); });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const home = 'http://localhost:' + site.address().port;
  const browser = await chromium.launch();
  try {
    for (const [name, options] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { viewport: { width: 375, height: 812 } }], ['dark', { viewport: { width: 1280, height: 860 }, colorScheme: 'dark' }]]) {
      const context = await browser.newContext(options), tab = await context.newPage();
      const frame = tab.frameLocator('iframe');
      const picture = async label => { if (pictures) await tab.waitForTimeout(600).then(() => tab.screenshot({ path: `${pictures}/embed-${name}-${label}.png` })); };
      await allow(home, {}, false);
      await tab.goto(home);
      await expect(frame.getByRole('main')).toHaveCount(0);
      // The public page itself, in a plain frame, with no website listed.
      await tab.goto(home + '/public');
      await expect(frame.getByRole('link', { name: 'Lumen Labs feedback' })).toBeVisible();
      await expect(frame.getByRole('link', { name: 'Printable weekly overview' })).toBeVisible();
      await picture('public');
      await frame.getByRole('link', { name: 'Printable weekly overview' }).click();
      await expect(frame.getByRole('heading', { name: 'Printable weekly overview' })).toBeVisible();
      await frame.getByRole('link', { name: 'Roadmap' }).click();
      await expect(frame.getByRole('heading', { name: 'From idea to shipped.' })).toBeVisible();
      await frame.getByRole('link', { name: 'Changelog' }).click();
      await expect(frame.getByRole('heading', { name: 'Good things shipped.' })).toBeVisible();
      await allow(home);
      for (const path of ['/team', '/signin']) { await tab.goto(home + path); await expect(frame.getByRole('main')).toHaveCount(0); await expect(frame.getByRole('heading')).toHaveCount(0); }
      await tab.goto(home);
      await expect(frame.getByRole('link', { name: 'Printable weekly overview' })).toBeVisible();
      await expect(frame.getByRole('link', { name: 'Lumen Labs feedback' })).toHaveCount(0);
      const inner = tab.frames().find(item => item.url().includes('/embed/'));
      assert(await inner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' does not fit');
      await picture('list');

      // Someone new, by code, without leaving the client's website.
      sql('DELETE FROM onboarding_attempts');
      const email = `${name}@embedded.example`;
      await frame.getByRole('button', { name: /^Vote for / }).first().click();
      const dialog = frame.getByRole('dialog');
      await dialog.getByLabel('Email address').fill(email);
      await dialog.getByRole('button', { name: 'Email me a code' }).click();
      await expect(dialog.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
      await picture('code');
      const [, digits] = (await latest(email)).text.match(/\b(\d{8})\b/);
      await dialog.getByLabel('Code').fill(digits.slice(0, 4) + ' ' + digits.slice(4));
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await dialog.getByLabel('Your name').fill('Code Visitor');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(frame.getByRole('button', { name: 'Your menu, Code Visitor' })).toBeVisible();
      await frame.getByRole('link', { name: 'Roadmap' }).click();
      await expect(frame.getByRole('heading', { name: 'From idea to shipped.' })).toBeVisible();
      await tab.reload();
      await expect(frame.getByRole('button', { name: 'Your menu, Code Visitor' })).toBeVisible();
      assert.deepEqual((await context.cookies()).filter(cookie => cookie.name.startsWith('echo_')), [], 'The embed left a cookie');

      // Someone the client already knows.
      fixed = undefined;
      const known = await context.newPage(), knownFrame = known.frameLocator('iframe');
      await known.goto(home + '/known');
      await expect(knownFrame.getByRole('button', { name: 'Your menu, Embedded Customer' })).toBeVisible();
      assert(!known.frames().some(item => item.url().includes('signin=')), 'The token stayed in the address');
      await known.reload();
      await expect(knownFrame.getByRole('button', { name: 'Your menu, Embedded Customer' })).toBeVisible();
      await expect(knownFrame.getByRole('alert').filter({ hasText: 'link' })).toHaveCount(0);
      await context.close();
      done(`embedded page on ${name}: code and known customer, no cookie`);
    }
  } finally { await browser.close(); site.close(); }
  await call(origin, `${team}/customer-signin/${secretId}/revoke`, { value: {}, cookie: admin });
  await allow(home, {}, false);
}
