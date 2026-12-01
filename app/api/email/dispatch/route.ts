import { authorizedDispatch } from '../../../../lib/echo/email-schedule';
import { drainFeedbackEmail } from '../../../../lib/echo/feedback-email';

export async function POST(req:Request) {
  const headers={'Cache-Control':'no-store'};
  try {
    if(!await authorizedDispatch(req.headers.get('authorization'))) {
      return Response.json({error:'This action is unavailable.'},{status:404,headers});
    }
    return Response.json(await drainFeedbackEmail(),{headers});
  } catch {
    console.error('Echo could not drain feedback email.');
    return Response.json({error:'Email delivery is temporarily unavailable.'},{status:503,headers});
  }
}
