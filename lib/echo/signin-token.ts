import { createPrivateKey, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { z } from 'zod';
import { emailAddress } from './auth';
import { Problem, word } from './db';

/** The longest a token may live, and how far the two clocks may differ. */
const longest = 10 * 60, drift = 60;
const encoded = /^[\w-]+$/;
const claimsInput = z.object({
  aud: z.string(), sub: word('sub', 200), email: emailAddress, email_verified: z.literal(true),
  name: word('name', 80), iat: z.number().int(), exp: z.number().int(), jti: z.string().min(16).max(200),
});
export type Claims = z.infer<typeof claimsInput>;
export type SigninKey = { id: string; public_key: string };

/** A new key pair. The private half is shown once and never stored, so a copy of the database cannot sign anyone in. */
export function createSigninKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    secret: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
}
export const publicHalf = (secret: string) =>
  createPublicKey(createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' })).export({ format: 'der', type: 'spki' }).toString('base64');

const refused = (reason: string) => new Problem(401, `This sign-in link does not work any more. Go back and open the page again. (${reason})`);
const json = (part: string): unknown => { try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')); } catch { return undefined; } };

/** Reads a token only after its signature is proven. The algorithm is ours to choose, never the token's. */
export function readSigninToken(token: string, keys: SigninKey[], workspace: string, now = Math.floor(Date.now() / 1000)): { claims: Claims; key: string } {
  const parts = token.split('.');
  const [head, body, signature] = parts;
  if (parts.length !== 3 || !parts.every(part => encoded.test(part))) throw refused('signature');
  const header = json(head) as { alg?: unknown; crit?: unknown } | undefined;
  if (header?.alg !== 'EdDSA' || header.crit !== undefined) throw refused('signature');
  const signed = Buffer.from(head + '.' + body), proof = Buffer.from(signature, 'base64url');
  const key = keys.find(item => verify(null, signed, { key: Buffer.from(item.public_key, 'base64'), format: 'der', type: 'spki' }, proof));
  if (!key) throw refused('signature');
  // From here on the token comes from someone who holds the secret, so the reason can help their developers.
  const parsed = claimsInput.safeParse(json(body));
  if (!parsed.success) throw refused(String(parsed.error.issues[0]?.path[0] ?? 'claims'));
  const claims = parsed.data;
  if (claims.aud !== workspace) throw refused('aud');
  if (claims.iat > now + drift) throw refused('iat');
  if (claims.exp <= now) throw refused('expired');
  if (claims.exp - claims.iat > longest || claims.exp > now + longest + drift) throw refused('exp');
  return { claims, key: key.id };
}
