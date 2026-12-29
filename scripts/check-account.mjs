import assert from 'node:assert/strict';
import { demoPassword as password } from './check-feedback.mjs';
import { call } from './check-portal.mjs';

const team = '/api/echo/lumen', account = team + '/account';
/** A team member's own name and password. */
export async function checkAccount(origin, sql, done = name => console.log('PASS ' + name)) {
  const email = 'sam@lumen.example', next = password + '-changed';
  const login = async (value = password, status = 200) => (await call(origin, '/api/team/login', { value: { email, password: value }, status })).cookie;
  const here = await login(), elsewhere = await login();
  const customer = (await call(origin, '/api/portal/lumen/auth/login', { value: { email: 'alex@customer.example', password } })).cookie;
  const known = sql(`SELECT name FROM accounts WHERE email='${email}'`);

  for (const path of [account, account + '/password']) {
    const value = path === account ? { name: 'Someone' } : { current: password, next };
    await call(origin, path, { value, status: 401 });
    await call(origin, path, { value, cookie: customer, status: 401 });
    await call(origin, path, { value, cookie: here, from: 'https://unrelated.example', status: 403 });
    await call(origin, path.replace('lumen', 'northstar'), { value, cookie: here, status: 401 });
  }
  await call(origin, account, { value: { name: ' ' }, cookie: here, status: 400 });
  await call(origin, account, { value: { name: 'Sam R. Rivera', role: 'admin' }, cookie: here, status: 400 });
  await call(origin, account, { value: { name: 'Sam R. Rivera' }, cookie: here });
  assert.equal((await call(origin, team, { cookie: elsewhere })).result.viewer.name, 'Sam R. Rivera');
  await call(origin, account, { value: { name: known }, cookie: here });
  done('a team member changes only their own name');

  const change = (value, status) => call(origin, account + '/password', { value, cookie: here, status });
  await change({ current: 'not the password', next }, 400);
  await change({ current: password, next: 'short' }, 400);
  await change({ current: password, next: password }, 400);
  assert.equal((await call(origin, team, { cookie: elsewhere })).result.viewer.name, known);
  await change({ current: password, next }, 200);
  assert.equal((await call(origin, team, { cookie: here })).result.viewer.name, known);
  assert.equal((await call(origin, team, { cookie: elsewhere })).result.viewer, null);
  await login(password, 401);
  await login(next);
  done('a new password needs the old one and signs out other devices');

  for (let i = 0; i < 8; i++) await change({ current: 'guess number ' + i, next: 'another-long-password' }, 400);
  await change({ current: next, next: password }, 429);
  sql('DELETE FROM onboarding_attempts');
  await change({ current: next, next: password }, 200);
  const manager = (await call(origin, '/api/team/login', { value: { email: 'maya@lumen.example', password } })).cookie;
  const activity = JSON.stringify((await call(origin, team + '/activity', { cookie: manager })).result);
  assert(activity.includes('Changed their password') && !activity.includes(next));
  done('guessing is limited and the change is recorded');
}
