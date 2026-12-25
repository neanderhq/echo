export async function handler(event) {
  if (typeof event?.key !== 'string' || !process.env.ECHO_DISPATCH_URL) {
    throw new Error('Feedback dispatch bindings are missing.');
  }
  const response = await fetch(process.env.ECHO_DISPATCH_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + event.key },
    redirect: 'error',
    signal: AbortSignal.timeout(16500),
  });
  if (!response.ok) throw new Error('Neander Customer Feedback did not complete the scheduled email drain.');
  return { status: response.status };
}
