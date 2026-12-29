import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthFrame } from '../components/auth';
import { authTagline } from '../components/echo-ui';

export const metadata: Metadata = { title: 'Page not found' };
export default function NotFound() {
  return <AuthFrame title="Page not found" description="Check the address, or ask the company for the link to its feedback page." footer={authTagline}>
    <Link href="/" data-action="primary">Go to team sign-in</Link></AuthFrame>;
}
