/** What a client's developer adds to their server. The checks run this same text. */
export const signinExample = (page: string, workspace: string) => `import { randomUUID, sign } from 'node:crypto';

// Runs on your server only. Returns a personal link for a signed-in customer.
export function feedbackLink(user) {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = encode({ alg: 'EdDSA', typ: 'JWT' }) + '.' + encode({
    aud: '${workspace}',
    sub: String(user.id),
    email: user.email,
    email_verified: user.emailVerified,
    name: user.name,
    iat: now,
    exp: now + 300,
    jti: randomUUID(),
  });
  const key = { key: Buffer.from(process.env.FEEDBACK_SECRET, 'base64'), format: 'der', type: 'pkcs8' };
  return '${page}#signin=' + token + '.' + sign(null, Buffer.from(token), key).toString('base64url');
}
`;
