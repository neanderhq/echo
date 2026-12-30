'use client';
import { useCallback, useEffect, useState } from 'react';
import type { Viewer } from '../lib/echo/model';
import { api, Closing, Modal, NoticeBox, send, useAction } from './echo-ui';
import { Button } from './ui/button';

type Result = { viewer?: Viewer; switchTo?: string; current?: string };
/** Takes the personal token out of the address at once, so it is not kept in the history or copied with the link. */
function takeToken() {
  const token = new URLSearchParams(location.hash.slice(1)).get('signin');
  if (token) history.replaceState(history.state, '', location.pathname + location.search);
  return token;
}

/** Someone who arrives from the client's own product is recognised without a form. */
export function useCustomerLink(base: string, company: string, signedIn: () => void, embedded: boolean) {
  const [working, setWorking] = useState(true);
  const [asking, setAsking] = useState<{ token: string; name: string; current: string }>();
  const [error, setError] = useState<string>();
  const action = useAction();
  const exchange = useCallback(async (token: string) => {
    setWorking(true); setError(undefined);
    try {
      const result = await send<Result>(base + '/auth/token', { token });
      if (result.switchTo) setAsking({ token, name: result.switchTo, current: result.current ?? '' });
      else signedIn();
    } catch (reason) {
      // A reload of the client's page brings the same used link. The visit it began is still here.
      if (embedded && (await api<{ viewer: Viewer | null }>(base).catch(() => null))?.viewer) signedIn();
      else setError(reason instanceof Error ? reason.message : 'We could not sign you in. Go back and open the page again.');
    }
    setWorking(false);
  }, [base, signedIn, embedded]);
  useEffect(() => {
    const arrive = () => { const token = takeToken(); if (token) void exchange(token); else setWorking(false); };
    const start = setTimeout(arrive);
    addEventListener('hashchange', arrive);
    return () => { clearTimeout(start); removeEventListener('hashchange', arrive); };
  }, [exchange]);
  const close = () => setAsking(undefined);
  const question = <Closing>{asking && <Modal question title={'Continue as ' + asking.name + '?'} description={`You are using this page as ${asking.current}. The link you opened from ${company} is for ${asking.name}.`} close={close}>
    <NoticeBox error={action.error} />
    <div className="form-actions">
      <Button variant="outline" disabled={action.pending} onClick={close}>Stay as {asking.current}</Button>
      <Button disabled={action.pending} aria-busy={action.pending} onClick={async () => {
        if (await action.run(() => send(base + '/auth/token', { token: asking.token, switch: true }))) { close(); signedIn(); }
      }}>Continue</Button></div>
  </Modal>}</Closing>;
  return { working, error, question };
}
