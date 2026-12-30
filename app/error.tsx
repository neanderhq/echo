'use client';
import { AuthPage } from '../components/page-title';
import { authTagline } from '../components/echo-ui';

export default function ErrorPage() {
  return <AuthPage title="Something went wrong" description="This page could not be shown. Your saved work is safe." footer={authTagline}>
    <button type="button" data-action="primary" onClick={() => location.reload()}>Try again</button></AuthPage>;
}
