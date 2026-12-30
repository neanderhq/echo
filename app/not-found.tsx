import Link from 'next/link';
import { AuthPage } from '../components/page-title';
import { authTagline } from '../components/echo-ui';

export default function NotFound() {
  return <AuthPage title="Page not found" description="Check the address, or ask the company for the link to its feedback page." footer={authTagline}>
    <Link href="/" data-action="primary">Go to team sign-in</Link></AuthPage>;
}
