import { sameOrigin } from '../../../../lib/echo/auth';
import { absent, Problem, readBody } from '../../../../lib/echo/db';
import { completeLink, inspectLink, requestLink } from '../../../../lib/echo/onboarding';

const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

export async function POST(req: Request, {params}: {params: Promise<{operation:string}>}) {
  try {
    sameOrigin(req);
    const {operation} = await params;
    const body = await readBody(req,8192);
    switch (operation) {
      case 'company': case 'customer': case 'reset':
        return Response.json(await requestLink(operation,body,req),{headers,status:202});
      case 'inspect':
        return Response.json(await inspectLink(body),{headers});
      case 'complete': {
        const result = await completeLink(req,body);
        return result instanceof Response ? result : Response.json(result,{headers});
      }
      default: throw absent();
    }
  } catch (error) {
    if (error instanceof Problem) return Response.json({error:error.message},{status:error.status,headers});
    console.error('Echo onboarding request failed.');
    return Response.json({error:'Echo could not complete this request. Try again.'},{status:503,headers});
  }
}
