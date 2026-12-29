export class RequestProblem extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const lost = 'The connection was interrupted. Check your internet connection and try again.';

/** One request to the app. An answer that cannot be read is an error, never data. */
export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const unreadable = (error: unknown) => {
    if (options?.signal?.aborted) throw error;
    throw new RequestProblem(0, lost);
  };
  const response = await fetch(url, { cache: 'no-store', ...options }).catch(unreadable);
  if (response.ok) return await response.json().catch(unreadable) as T;
  const result = await response.json().catch(() => null) as { error?: unknown } | null;
  throw new RequestProblem(response.status, typeof result?.error === 'string' && result.error
    ? result.error : 'The workspace could not complete this request. Try again.');
}
