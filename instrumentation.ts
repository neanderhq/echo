export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.K_SERVICE) {
    const { ensureEmailSchedule } = await import('./lib/echo/email-schedule');
    if (!await ensureEmailSchedule()) console.error('Echo could not confirm its feedback email schedule.');
  }
  const { startReadiness } = await import('./lib/echo/readiness');
  startReadiness();
}
