import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export default function Home() {
  const slug=process.env.ECHO_WORKSPACE_SLUG??'lumen';
  redirect('/w/'+encodeURIComponent(slug));
}
