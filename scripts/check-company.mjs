import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const portal = '/api/portal/lumen', team = '/api/echo/lumen';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** The company's name and logo on the public page and in emails to customers. */
export async function checkCompany(origin, latestMail, done = name => console.log('PASS ' + name)) {
  const login = async email => (await call(origin, '/api/team/login', { value: { email, password } })).cookie;
  const admin = await login('admin@lumen.example'), manager = await login('maya@lumen.example');
  const alex = (await call(origin, portal + '/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  const rename = (name, options = {}) => call(origin, (options.base ?? team) + '/company', { cookie: admin, value: { name }, ...options });
  const before = (await call(origin, team, { cookie: admin })).result.workspace.name, name = 'Lumen <Studio> & Co';
  await rename(name, { cookie: '', status: 401 });
  await rename(name, { cookie: manager, status: 403 });
  await rename(name, { cookie: alex, base: portal, status: 404 });
  await rename(name, { from: 'https://unrelated.example', status: 403 });
  await rename(' ', { status: 400 });
  await rename('x'.repeat(81), { status: 400 });
  await rename(name);
  await call(origin, team + '/logo', { cookie: admin, value: { logo: { mime: 'image/png', data: png } } });
  try {
    assert.equal((await call(origin, portal)).result.workspace.name, name);
    const page = await (await fetch(origin + '/w/lumen')).text();
    assert(page.includes('Lumen &lt;Studio&gt; &amp; Co') && !page.includes('Lumen <Studio>'));
    assert(/<link rel="icon" href="\/api\/portal\/lumen\/logo\?v=\w+"/.test(page) && !page.includes('/icon.svg'), 'Customers see the company logo in the tab');
    const post = (await call(origin, portal + '/posts')).result.posts[0].id, address = 'brand-' + randomUUID().slice(0, 8) + '@example.invalid';
    await call(origin, portal + '/auth/identify', { value: { email: address, action: { kind: 'vote', post } }, status: 202 });
    let mail;
    for (let i = 0; i < 40 && !mail; i++) { mail = await latestMail(address); if (!mail) await new Promise(resolve => setTimeout(resolve, 250)); }
    assert(mail.subject.includes(name));
    const logo = mail.html.match(/<img src="([^"]+)"/)[1];
    assert(!mail.html.includes('<Studio>') && !mail.text.includes('Neander'));
    const image = await fetch(logo.replace(/^https?:\/\/[^/]+/, origin));
    assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);
  } finally {
    await rename(before);
    await call(origin, team + '/logo', { cookie: admin, value: { logo: null } });
  }
  done('admins set the company name and logo, and emails to customers carry them');
}
