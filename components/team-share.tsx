'use client';
import { useState } from 'react';
import { ArrowUpRight, Check, Copy, KeyRound, Plus } from 'lucide-react';
import { signinExample } from '../lib/echo/signin-example';
import { PageHeading, PanelHeading } from './app-shell';
import { Closing, day, Loading, Modal, NoticeBox, send, useAction, useData } from './echo-ui';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

export function CopyButton({ text, label = 'Copy', primary = false }: { text: string; label?: string; primary?: boolean }) {
  const [state, setState] = useState<'copied' | 'failed'>();
  return <Button type="button" variant={primary ? 'default' : 'outline'} onClick={async () => {
    try { await navigator.clipboard.writeText(text); setState('copied'); } catch { setState('failed'); }
    setTimeout(() => setState(undefined), 2500);
  }}>{state === 'copied' ? <Check size={16} /> : <Copy size={16} />}<span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy it' : label}</span></Button>;
}
export function CodeSample({ name, code }: { name: string; code: string }) {
  return <div className="code-sample"><div className="code-head"><span>{name}</span><CopyButton text={code} label="Copy code" /></div>
    <pre tabIndex={0} aria-label={name}><code>{code}</code></pre></div>;
}

type Key = { id: string; created_at: string; last_used_at: string | null; creator: string | null };
function CustomerSignin({ base, page, slug, revision }: { base: string; page: string; slug: string; revision: number }) {
  const [changes, setChanges] = useState(0);
  const { data, error, retry } = useData<{ keys: Key[]; most: number }>(base + '/customer-signin', revision + changes) ?? {};
  const [secret, setSecret] = useState<string>();
  const [ending, setEnding] = useState<Key>();
  const action = useAction(), removal = useAction();
  const keys = data?.keys;
  const create = async () => {
    const made = await action.run(() => send<{ secret: string }>(base + '/customer-signin'));
    if (made) { setSecret(made.secret); setChanges(n => n + 1); }
  };
  return <section className="content-panel">
    <PanelHeading title="Recognise your customers" description="People already signed in to your product take part here without confirming their email." >
      {keys && keys.length < data.most && <Button variant={keys.length ? 'outline' : 'default'} disabled={action.pending} onClick={create}>
        <Plus size={16} /> {keys.length ? 'Create a replacement' : 'Create secret'}</Button>}
    </PanelHeading>
    <NoticeBox error={error ?? action.error} retry={error ? retry : undefined} />
    {!data ? !error && <Loading /> : !keys?.length ? <p className="panel-note">Not set up yet. Create a secret, then give it to your developers with the example below.</p> :
      <div className="settings-list">{keys.map(key => <article className="setting-row" key={key.id}>
        <div className="setting-icon"><KeyRound size={20} /></div>
        <div className="grow"><h3>Created {day(key.created_at)}{key.creator && ' by ' + key.creator}</h3><p>{key.last_used_at ? 'Last used ' + day(key.last_used_at) : 'Not used yet'}</p></div>
        <Button variant="outline" aria-label={'Revoke the secret created ' + day(key.created_at)} onClick={() => setEnding(key)}>Revoke</Button>
      </article>)}</div>}
    <details className="panel-more"><summary>Example for your developers</summary>
      <p>Save the secret on your server as <code>FEEDBACK_SECRET</code>. Never put it in a web page or an app. Create the link when the customer clicks, because it works once and ends after 5 minutes. Set <code>email_verified</code> to true only for addresses your product has confirmed.</p>
      <CodeSample name="Node.js 20 or later" code={signinExample(page, slug)} />
    </details>
    <Closing>{secret && <Modal title="Copy your secret" description="It is shown only now. Anyone who has it can take part as any of your customers." close={() => setSecret(undefined)}>
      <Label>Secret<Input value={secret} readOnly spellCheck={false} onFocus={event => event.target.select()} /></Label>
      <div className="form-actions"><Button variant="outline" onClick={() => setSecret(undefined)}>Done</Button><CopyButton primary text={secret} label="Copy secret" /></div>
    </Modal>}</Closing>
    <Closing>{ending && <Modal title="Revoke this secret?" description="Links made with it stop working at once, and customers who used them are asked for their email again." close={() => setEnding(undefined)}>
      <NoticeBox error={removal.error} />
      <div className="form-actions"><Button variant="outline" onClick={() => setEnding(undefined)}>Keep it</Button>
        <Button variant="destructive" disabled={removal.pending} aria-busy={removal.pending} onClick={async () => {
          if (await removal.run(() => send(`${base}/customer-signin/${ending.id}/revoke`))) { setEnding(undefined); setChanges(n => n + 1); }
        }}>Revoke secret</Button></div>
    </Modal>}</Closing>
  </section>;
}

export function SharePage({ base, href, revision }: { base: string; href: string; revision: number }) {
  const page = location.origin + href, slug = href.split('/').pop()!;
  return <><PageHeading title="Share" description="Bring your customers to your feedback page." />
    <div className="feedback-list">
      <section className="content-panel"><PanelHeading title="Public page" description="Link to it from your product, website or emails." />
        <div className="copy-line"><Input aria-label="Public page link" value={page} readOnly onFocus={event => event.target.select()} />
          <CopyButton text={page} label="Copy link" /><Button asChild variant="outline"><a href={href} target="_blank" rel="noreferrer">Open<ArrowUpRight size={16} /><span className="sr-only">(opens in a new tab)</span></a></Button></div>
      </section>
      <CustomerSignin base={base} page={page} slug={slug} revision={revision} />
    </div></>;
}
