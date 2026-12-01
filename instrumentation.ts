export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.K_SERVICE) {
    const { ensureEmailSchedule } = await import('./lib/echo/email-schedule');
    if (!await ensureEmailSchedule()) console.error('Echo could not confirm its feedback email schedule.');
  }
}
