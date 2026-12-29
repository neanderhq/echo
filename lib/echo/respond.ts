import { after } from 'next/server';
import { Problem } from './db';
import { ensureEmailSchedule, publishedEmailRuntime } from './email-schedule';
import { drainFeedbackEmail, feedbackEmailWaiting } from './feedback-email';
import { mailEnabled } from './mail';

export const resultHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

// Without the published schedule, whatever the sending speed held back goes out a minute later.
let nextRun: ReturnType<typeof setTimeout> | undefined;
export async function sendPreviewEmail() {
  try {
    await drainFeedbackEmail();
    if (nextRun || !await feedbackEmailWaiting()) return;
    nextRun = setTimeout(() => { nextRun = undefined; void sendPreviewEmail(); }, 60_000);
    nextRun.unref();
  } catch {
    console.error('Echo could not drain preview feedback email.');
  }
}

function deliverAfterwards() {
  after(async () => {
    if (publishedEmailRuntime()) {
      if (!await ensureEmailSchedule()) console.error('Echo feedback email is queued while scheduling is unavailable.');
    } else if (mailEnabled()) {
      await sendPreviewEmail();
    }
  });
}

export function deliverQueued(result: { emailQueued?: unknown; alertsQueued?: unknown }) {
  if (Number(result.emailQueued) > 0 || Number(result.alertsQueued) > 0) deliverAfterwards();
}

/** Sends a result, and starts delivery when it queued feedback email. */
export function answer(result: object | undefined) {
  if (result instanceof Response) return result;
  if (!result) return Response.json(result, { headers: resultHeaders });
  // How many of the team are told stays with the team.
  const { alertsQueued, ...shown } = result as { alertsQueued?: unknown; emailQueued?: unknown };
  deliverQueued({ alertsQueued, emailQueued: shown.emailQueued });
  return Response.json(Array.isArray(result) ? result : shown, { headers: resultHeaders });
}

export function problem(error: unknown) {
  if (error instanceof Problem) return Response.json({ error: error.message }, { status: error.status, headers: resultHeaders });
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (code === '23505') return Response.json({ error: 'That name or slug is already in use. Choose another.' }, { status: 409, headers: resultHeaders });
  console.error('Echo request failed', code ?? (error instanceof Error ? error.name : 'unknown'));
  return Response.json({ error: 'The workspace could not complete this request. Try again.' }, { status: 503, headers: resultHeaders });
}
