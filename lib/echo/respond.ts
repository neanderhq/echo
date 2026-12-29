import { after } from 'next/server';
import { Problem } from './db';
import { ensureEmailSchedule, publishedEmailRuntime } from './email-schedule';
import { drainFeedbackEmail } from './feedback-email';
import { mailEnabled } from './mail';

export const resultHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function deliverAfterwards() {
  after(async () => {
    if (publishedEmailRuntime()) {
      if (!await ensureEmailSchedule()) console.error('Echo feedback email is queued while scheduling is unavailable.');
    } else if (mailEnabled()) {
      await drainFeedbackEmail().catch(() => console.error('Echo could not drain preview feedback email.'));
    }
  });
}

export function deliverQueued(result: { emailQueued?: unknown; staffEmailCapped?: unknown }) {
  if (Number(result.emailQueued) > 0 || result.staffEmailCapped === true) deliverAfterwards();
}

/** Sends a result, and starts delivery when it queued feedback email. */
export function answer(result: object | undefined) {
  if (result instanceof Response) return result;
  if (result && 'emailQueued' in result && 'staffEmailCapped' in result) {
    const response = { ...result, staffEmailCapped: undefined };
    deliverQueued(result);
    return Response.json(response, { headers: resultHeaders });
  }
  return Response.json(result, { headers: resultHeaders });
}

export function problem(error: unknown) {
  if (error instanceof Problem) return Response.json({ error: error.message }, { status: error.status, headers: resultHeaders });
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (code === '23505') return Response.json({ error: 'That name or slug is already in use. Choose another.' }, { status: 409, headers: resultHeaders });
  console.error('Echo request failed', code ?? (error instanceof Error ? error.name : 'unknown'));
  return Response.json({ error: 'The workspace could not complete this request. Try again.' }, { status: 503, headers: resultHeaders });
}
