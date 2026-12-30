import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { TeamSignIn } from '../components/team-sign-in';
import { cookieName, hashedToken } from '../lib/echo/auth';
import { mailEnabled } from '../lib/echo/mail';
import { teamHome } from '../lib/echo/team';

export const dynamic = 'force-dynamic';
export default async function Home() {
  const token = hashedToken((await cookies()).get(cookieName)?.value);
  // The sign-in form still shows, and explains the problem on use, while the database is away.
  const home = await teamHome(token).catch(() => null);
  if (home) redirect(home);
  return <TeamSignIn workspace={process.env.ECHO_WORKSPACE_SLUG || undefined} email={mailEnabled()} />;
}
