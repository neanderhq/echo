import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64, options);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  const valid = typeof encoded === 'string' && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(encoded);
  const [salt, hash] = valid ? encoded.split(':') : ['0'.repeat(32), '0'.repeat(128)];
  const actual = await derive(password, Buffer.from(salt, 'hex'), 64, options);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex')) && valid;
}
