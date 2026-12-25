import { sameOrigin } from '../../../../lib/echo/auth';
import { absent, Problem, readBody } from '../../../../lib/echo/db';
import { completeLink, completeSignIn, inspectLink, requestLink } from '../../../../lib/echo/onboarding';

const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

export async function POST(req: Request, {params}: {params: Promise<{operation:string}>}) {
  try {
    sameOrigin(req);
    const {operation} = await params;
    const body = await readBody(req,8192);
    switch (operation) {
      case 'company': case 'customer': case 'reset': case 'sign-in':
        return Response.json(await requestLink(operation,body),{headers,status:202});
      case 'sign-in-complete':
        return await completeSignIn(req,body);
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
    return Response.json({error:'Neander Customer Feedback could not complete this request. Try again.'},{status:503,headers});
  }
}
