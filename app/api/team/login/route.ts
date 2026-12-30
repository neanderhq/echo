import { sameOrigin } from '../../../../lib/echo/auth';
import { readBody } from '../../../../lib/echo/db';
import { problem } from '../../../../lib/echo/respond';
import { teamLogin } from '../../../../lib/echo/team';

export async function POST(req: Request) {
  try {
    sameOrigin(req);
    return await teamLogin(req, await readBody(req, 8192));
  } catch (error) {
    return problem(error);
  }
}
