import { CompanyStart } from '../../components/echo-onboarding';
import { mailEnabled } from '../../lib/echo/mail';

export const dynamic = 'force-dynamic';
export default function StartPage() {
  return <CompanyStart available={mailEnabled()}/>;
}
