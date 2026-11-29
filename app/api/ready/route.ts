import { one, transaction } from '../../../lib/echo/db';
import { mailConfig, mailEnabled } from '../../../lib/echo/mail';

export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    if (mailEnabled()) mailConfig();
    const configured = await transaction(false,db =>
      one(db,"SELECT 1 FROM echo_migrations WHERE name='003-feedback-email.sql' AND to_regclass('feedback_emails') IS NOT NULL"));
    if (!configured) throw new Error('Migration is missing');
    return Response.json({status:'ready'},{headers:{'Cache-Control':'no-store'}});
  } catch {
    return Response.json({status:'unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
  }
}
