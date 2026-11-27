import { redirect } from 'next/navigation';
import { CompanyStart } from '../components/echo-onboarding';
import { mailEnabled } from '../lib/echo/mail';

export const dynamic = 'force-dynamic';
export default function Home() {
  const slug=process.env.ECHO_WORKSPACE_SLUG;
  if(slug||!mailEnabled()) redirect('/w/'+encodeURIComponent(slug||'lumen'));
  return <CompanyStart available/>;
}
