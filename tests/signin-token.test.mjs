import assert from 'node:assert/strict';
import { createHmac, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

const echoModules = new URL('../lib/echo/', import.meta.url).href;
const hooks = registerHooks({
  resolve: (specifier, context, next) => next(context.parentURL?.startsWith(echoModules) && specifier.startsWith('./') && !/\.[cm]?js$/.test(specifier) ? specifier + '.ts' : specifier, context),
  load(url, context, next) {
    if (!url.startsWith(echoModules) || !url.endsWith('.ts')) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
const [{ createSigninKey, publicHalf, readSigninToken }, { signinExample }] = await Promise.all(
  [import('../lib/echo/signin-token.ts'), import('../lib/echo/signin-example.ts')]).finally(() => hooks.deregister());

const made = createSigninKey(), other = createSigninKey();
const keys = [{ id: 'one', public_key: made.publicKey }], now = 1_800_000_000;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = { aud: 'lumen', sub: '42', email: 'Ana@Client.example', email_verified: true, name: 'Ana', iat: now, exp: now + 300, jti: randomUUID() };
const der = secret => ({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' });
function token(change = {}, { secret = made.secret, header = { alg: 'EdDSA', typ: 'JWT' } } = {}) {
  const body = encode(header) + '.' + encode({ ...claims, ...change });
  return body + '.' + sign(null, Buffer.from(body), der(secret)).toString('base64url');
}
const read = value => readSigninToken(value, keys, 'lumen', now);
const refuses = (value, reason) => assert.throws(() => read(value), error => error.status === 401 && error.message.includes(`(${reason})`), reason);

test('the stored half cannot sign', () => {
  assert.equal(publicHalf(made.secret), made.publicKey);
  assert.notEqual(made.secret, made.publicKey);
  assert.throws(() => sign(null, Buffer.from('x'), der(made.publicKey)));
});

test('a good token names the customer and the key', () => {
  const result = read(token());
  assert.equal(result.key, 'one');
  assert.equal(result.claims.email, 'ana@client.example');
});

test('only our algorithm and our keys are accepted', () => {
  refuses(token({}, { secret: other.secret }), 'signature');
  refuses(token({}, { header: { alg: 'none' } }), 'signature');
  refuses(token({}, { header: { alg: 'HS256' } }), 'signature');
  refuses(token({}, { header: { alg: 'EdDSA', crit: ['b64'] } }), 'signature');
  // The public half used as a shared secret, the classic mix-up of algorithms.
  const body = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims);
  refuses(body + '.' + createHmac('sha256', Buffer.from(made.publicKey, 'base64')).update(body).digest('base64url'), 'signature');
  const [head, , signature] = token().split('.');
  refuses([head, encode({ ...claims, sub: '1' }), signature].join('.'), 'signature');
  for (const value of ['', 'a', 'a.b', 'a.b.c', 'a.b.c.d', token() + '=', token().replace('.', '..'), '..']) refuses(value, 'signature');
  assert.throws(() => readSigninToken(token(), [], 'lumen', now), /signature/);
});

test('a token is short-lived, for one workspace and complete', () => {
  refuses(token({ exp: now }), 'expired');
  refuses(token({ exp: now - 5 }), 'expired');
  refuses(token({ exp: undefined }), 'exp');
  refuses(token({ exp: now + 3600 }), 'exp');
  refuses(token({ iat: now - 900, exp: now + 60 }), 'exp');
  refuses(token({ iat: now + 120, exp: now + 300 }), 'iat');
  refuses(token({ aud: 'northstar' }), 'aud');
  refuses(token({ aud: ['lumen', 'northstar'] }), 'aud');
  for (const field of ['sub', 'email', 'name', 'jti', 'iat', 'email_verified']) refuses(token({ [field]: undefined }), field);
  refuses(token({ email_verified: false }), 'email_verified');
  refuses(token({ email_verified: 'true' }), 'email_verified');
});

test('the example given to developers makes a token that works', async () => {
  process.env.FEEDBACK_SECRET = made.secret;
  const { feedbackLink } = await import('data:text/javascript,' + encodeURIComponent(signinExample('https://feedback.example/w/lumen', 'lumen')));
  const link = feedbackLink({ id: 7, email: 'ana@client.example', emailVerified: true, name: 'Ana' });
  delete process.env.FEEDBACK_SECRET;
  assert.match(link, /^https:\/\/feedback\.example\/w\/lumen#signin=/);
  assert.equal(readSigninToken(link.split('#signin=')[1], keys, 'lumen').claims.sub, '7');
});
