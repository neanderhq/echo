import { sameOrigin } from '../../../../lib/echo/auth';
import { Problem, readBody, transaction } from '../../../../lib/echo/db';
import { unsubscribeFeedbackEmail } from '../../../../lib/echo/feedback-email';

export async function POST(req:Request) {
  const headers={'Cache-Control':'no-store'};
  try {
    sameOrigin(req);
    const payload=await readBody(req,1024);
    return Response.json(await transaction(true,db=>unsubscribeFeedbackEmail(db,payload)),{headers});
  } catch(error) {
    return Response.json({error:error instanceof Problem?error.message:'Your setting could not be updated. Try again.'},
      {status:error instanceof Problem?error.status:503,headers});
  }
}
