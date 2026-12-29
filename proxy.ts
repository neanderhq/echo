import { NextResponse, type NextRequest } from 'next/server';
import { embedPolicy, framePolicy } from './lib/echo/embed';

/** Only the websites an admin listed may show the embedded page. Every other page refuses in next.config.ts. */
export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const policy = await embedPolicy(request.nextUrl.pathname.split('/')[2] ?? '').catch(() => framePolicy([]));
  response.headers.set('Content-Security-Policy', policy);
  return response;
}
export const config = { matcher: '/embed/:path*' };
