'use client';
import { useState, type FormEvent } from 'react';
import { ArrowUpRight, Check, Copy, Globe, KeyRound, Plus } from 'lucide-react';
import { embedExample, signinExample } from '../lib/echo/signin-example';
import { PageHeading, PanelHeading } from './app-shell';
import { More } from './echo-table';
import { SettingRow, SettingRows } from './setting-row';
import { Closing, day, Loading, Modal, NoticeBox, send, useAction, useData, When } from './echo-ui';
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
function CustomerSignin({ base, page, embed, slug, revision }: { base: string; page: string; embed: string; slug: string; revision: number }) {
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
      {keys && keys.length < data.most && <Button variant="outline" disabled={action.pending} onClick={create}>
        <Plus size={16} /> {keys.length ? 'Create a replacement' : 'Create secret'}</Button>}
    </PanelHeading>
    <NoticeBox error={error ?? action.error} retry={error ? retry : undefined} />
    {!data ? !error && <Loading /> : !keys?.length ? <p className="panel-note">Not set up yet. Create a secret, then give it to your developers with the example below.</p> :
      <div className="settings-list">{keys.map(key => <article className="setting-row" key={key.id}>
        <div className="setting-icon"><KeyRound size={20} /></div>
        <div className="grow"><h3>Created <When at={key.created_at} />{key.creator && ' by ' + key.creator}</h3><p>{key.last_used_at ? <>Last used <When at={key.last_used_at} /></> : 'Not used yet'}</p></div>
        <Button variant="outline" aria-label={'Revoke the secret created ' + day(key.created_at)} onClick={() => setEnding(key)}>Revoke</Button>
      </article>)}</div>}
    <More label="Example for your developers">
      <p>Save the secret on your server as <code>FEEDBACK_SECRET</code>. Never put it in a web page or an app. Create the link when the customer clicks, because it works once and ends after 5 minutes. Set <code>email_verified</code> to true only for addresses your product has confirmed. For the page on your website, use <code>feedbackLink(user, &apos;{embed}&apos;)</code> as the address of the frame.</p>
      <CodeSample name="Node.js 20 or later" code={signinExample(page, slug)} />
    </More>
    <Closing>{secret && <Modal question title="Copy your secret" description="It is shown only now. Anyone who has it can take part as any of your customers." close={() => setSecret(undefined)}>
      <Label>Secret<Input value={secret} readOnly spellCheck={false} onFocus={event => event.target.select()} /></Label>
      <div className="form-actions"><Button variant="outline" onClick={() => setSecret(undefined)}>Done</Button><CopyButton primary text={secret} label="Copy secret" /></div>
    </Modal>}</Closing>
    <Closing>{ending && <Modal question title="Revoke this secret?" description="Links made with it stop working at once, and customers who used them are asked for their email again." close={() => setEnding(undefined)}>
      <NoticeBox error={removal.error} />
      <div className="form-actions"><Button variant="outline" onClick={() => setEnding(undefined)}>Keep it</Button>
        <Button variant="destructive" disabled={removal.pending} aria-busy={removal.pending} onClick={async () => {
          if (await removal.run(() => send(`${base}/customer-signin/${ending.id}/revoke`))) { setEnding(undefined); setChanges(n => n + 1); }
        }}>Revoke secret</Button></div>
    </Modal>}</Closing>
  </section>;
}

function EmbedSites({ base, page, company, revision }: { base: string; page: string; company: string; revision: number }) {
  const [changes, setChanges] = useState(0);
  const { data, error, retry } = useData<{ sites: string[] }>(base + '/embed-sites', revision + changes) ?? {};
  const [site, setSite] = useState('');
  const action = useAction();
  const save = async (address: string, allowed: boolean) => {
    const saved = await action.run(() => send(base + '/embed-sites', { site: address, allowed }));
    if (saved) setChanges(n => n + 1);
    return saved;
  };
  return <section className="content-panel">
    <PanelHeading title="Let visitors take part on your website" description="Your public page can be shown inside any website. With the code below, visitors can also vote, post and comment there. Add the website that uses this code." />
    <form className="copy-line" onSubmit={async (event: FormEvent) => { event.preventDefault(); if (await save(site, true)) setSite(''); }}>
      <Input aria-label="Website address" value={site} onChange={event => setSite(event.target.value)} placeholder="https://www.example.com" autoCapitalize="none" spellCheck={false} maxLength={253} required />
      <Button disabled={action.pending} aria-busy={action.pending}><Plus size={16} /> Add website</Button></form>
    <NoticeBox error={error ?? action.error} retry={error ? retry : undefined} />
    {!data ? !error && <Loading /> : data.sites.length ? <div className="settings-list">{data.sites.map(address => <article className="setting-row" key={address}>
      <div className="setting-icon"><Globe size={20} /></div><div className="grow"><h3>{address}</h3></div>
      <Button variant="outline" disabled={action.pending} aria-label={'Remove ' + address} onClick={() => void save(address, false)}>Remove</Button>
    </article>)}</div> : <p className="panel-note">No websites added for this code yet.</p>}
    <div className="panel-more"><CodeSample name="Code for taking part" code={embedExample(page, company)} /></div>
  </section>;
}

export function SharePage({ base, href, workspace, revision }: { base: string; href: string; workspace: string; revision: number }) {
  const page = location.origin + href, embed = page.replace('/w/', '/embed/'), slug = href.split('/').pop()!;
  return <><PageHeading title="Share" description="Bring your customers to your feedback page." />
    <div className="feedback-list">
      <SettingRows><SettingRow id="public-page" label="Public page" help={<>Link to it from your product, website or emails.<br /><span className="setting-link">{page}</span></>}><div className="setting-buttons">
          <CopyButton text={page} label="Copy link" /><Button asChild variant="outline"><a href={href} target="_blank" rel="noreferrer">Open<ArrowUpRight size={16} /><span className="sr-only">(opens in a new tab)</span></a></Button></div></SettingRow></SettingRows>
      <EmbedSites base={base} page={embed} company={workspace} revision={revision} />
      <CustomerSignin base={base} page={page} embed={embed} slug={slug} revision={revision} />
    </div></>;
}
