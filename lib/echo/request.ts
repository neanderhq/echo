export class RequestProblem extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const lost = 'The connection was interrupted. Check your internet connection and try again.';

// Inside another website cookies may be blocked, so the page holds its own visit for as long as the tab is open.
const embedHeader = 'X-Echo-Embed';
let embedded: string | undefined, visit = '';
export function startEmbed(name: string) {
  embedded = 'feedback-visit:' + name;
  try { visit = sessionStorage.getItem(embedded) ?? ''; } catch { /* Kept in memory only. */ }
}
function keepVisit(value: unknown) {
  if (!embedded || typeof value !== 'object' || value === null || !('visit' in value)) return;
  visit = typeof value.visit === 'string' ? value.visit : '';
  try { if (visit) sessionStorage.setItem(embedded, visit); else sessionStorage.removeItem(embedded); } catch { /* Kept in memory only. */ }
}

/** One request to the app. An answer that cannot be read is an error, never data. */
export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const unreadable = (error: unknown) => {
    if (options?.signal?.aborted) throw error;
    throw new RequestProblem(0, lost);
  };
  const own: RequestInit = embedded ? { credentials: 'omit', headers: { ...options?.headers, [embedHeader]: visit || 'none' } } : {};
  const response = await fetch(url, { cache: 'no-store', ...options, ...own }).catch(unreadable);
  if (response.ok) {
    const result = await response.json().catch(unreadable) as T;
    keepVisit(result);
    return result;
  }
  const result = await response.json().catch(() => null) as { error?: unknown } | null;
  throw new RequestProblem(response.status, typeof result?.error === 'string' && result.error
    ? result.error : 'The workspace could not complete this request. Try again.');
}
