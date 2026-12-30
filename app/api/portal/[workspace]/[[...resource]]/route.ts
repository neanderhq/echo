import { authenticate, embedVisit, portalContext, portalSurface, protectedWriteContext, sameOrigin } from '../../../../../lib/echo/auth';
import { exchangeSigninToken } from '../../../../../lib/echo/customer-signin';
import { absent, readBody, slug, transaction, validate } from '../../../../../lib/echo/db';
import { authorizeUpload, upload } from '../../../../../lib/echo/feedback-write';
import { logoFile } from '../../../../../lib/echo/logo';
import { readPortal, writePortal } from '../../../../../lib/echo/portal';
import { answer, deliverQueued, problem, resultHeaders } from '../../../../../lib/echo/respond';
import { confirmVisitor, inspectVisitorLink, requestVisitorLink } from '../../../../../lib/echo/visitor';

type Params = { params: Promise<{ workspace: string; resource?: string[] }> };

export async function GET(req: Request, { params }: Params) {
  try {
    const { workspace, resource = [] } = await params;
    validate(slug, workspace);
    if (resource.length === 1 && resource[0] === 'logo') return await logoFile(workspace);
    return answer(await transaction(false, async db =>
      readPortal(await portalContext(db, workspace, req, false), resource, new URL(req.url).searchParams)));
  } catch (error) {
    return problem(error);
  }
}

async function write(req: Request, { params }: Params) {
  try {
    const { workspace, resource: parts = [] } = await params;
    validate(slug, workspace);
    sameOrigin(req);
    const [resource, id, action] = parts;
    if (req.method === 'POST' && resource === 'posts' && id && action === 'files' && parts.length === 3) {
      await transaction(false, async db => authorizeUpload(await portalContext(db, workspace, req, false), id));
      const body = await readBody(req, 2_820_000);
      return answer(await transaction(true, async db => upload(await portalContext(db, workspace, req, true), id, body)));
    }
    const body = req.method === 'DELETE' ? undefined : await readBody(req);
    if (resource === 'auth') {
      if (req.method !== 'POST' || parts.length !== 2) throw absent();
      if (id === 'identify') return Response.json(await requestVisitorLink(workspace, body, req.headers.has(embedVisit)), { status: 202, headers: resultHeaders });
      if (id === 'inspect') return answer(await inspectVisitorLink(workspace, body));
      if (id === 'token') return await exchangeSigninToken(req, workspace, body);
      if (id === 'confirm') {
        const { response, saved } = await confirmVisitor(req, workspace, body);
        deliverQueued(saved);
        return response;
      }
      if (!['login', 'signup', 'logout'].includes(id)) throw absent();
      return await transaction(true, async db =>
        authenticate(await portalContext(db, workspace, req, true), req, id, body, portalSurface(req)));
    }
    // These can make a queued recipient ineligible while delivery is using it.
    const changesFeedbackEligibility = resource === 'email-preference' || action === 'archive' ||
      (action === 'vote' && typeof body === 'object' && body !== null && 'active' in body && body.active === false);
    return answer(await transaction(true, async db =>
      writePortal(await protectedWriteContext(db, workspace, req, { load: portalContext, changesFeedbackEligibility }), req.method, parts, body)));
  } catch (error) {
    return problem(error);
  }
}
export { write as POST, write as DELETE };
