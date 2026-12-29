'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Pencil, X } from 'lucide-react';
import { NoticeBox, useAction, useLeave } from './echo-ui';
import { Button } from './ui/button';

/** One value among others. The pencil makes the same text editable where it stands. */
export function EditValue({ label, value, minLength = 1, maxLength, autoComplete, help, save }: {
  label: string; value: string; minLength?: number; maxLength: number; autoComplete?: string; help?: ReactNode; save: (value: string) => Promise<unknown>;
}) {
  const [text, setText] = useState<string>();
  const [saved, setSaved] = useState<{ before: string; now: string }>();
  const [target, setTarget] = useState('');
  const pencil = useRef<HTMLButtonElement>(null), back = useRef(false);
  const router = useRouter(), action = useAction();
  const shown = saved?.before === value ? saved.now : value;
  const editing = text !== undefined, changed = editing && text.trim() !== shown;
  const { leave, question } = useLeave(changed, () => { setText(undefined); if (target) router.push(target); });
  const ask = useRef(leave);
  useEffect(() => { ask.current = leave; });
  function stop() { back.current = true; action.setError(''); setText(undefined); }
  useEffect(() => { if (!editing && back.current) { back.current = false; pencil.current?.focus(); } }, [editing]);
  // Going to another page would lose the text, so ask first.
  useEffect(() => {
    if (!changed) return;
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target || link.origin !== location.origin || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault(); event.stopPropagation();
      setTarget(link.pathname + link.search); ask.current();
    };
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('click', click, true); addEventListener('beforeunload', unload);
    return () => { removeEventListener('click', click, true); removeEventListener('beforeunload', unload); };
  }, [changed]);
  const name = label.toLowerCase();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = (text ?? '').trim();
    if (next === shown) return stop();
    if (await action.run(() => save(next))) { setSaved({ before: value, now: next }); stop(); }
  }
  return <div className="edit-value">
    <span className="edit-value-label">{label}</span>
    {editing ? <form className="edit-value-line" onSubmit={submit}>
      <input aria-label={label} value={text} onChange={event => setText(event.target.value)} autoFocus autoComplete={autoComplete} minLength={minLength} maxLength={maxLength} required
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); stop(); } }} />
      <Button size="icon-sm" variant="ghost" aria-label={'Save ' + name} disabled={action.pending || text.trim().length < minLength} aria-busy={action.pending}><Check size={16} /></Button>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Cancel" disabled={action.pending} onClick={stop}><X size={16} /></Button>
    </form> : <div className="edit-value-line"><span className="edit-value-text">{shown}</span>
      <Button ref={pencil} type="button" size="icon-sm" variant="ghost" aria-label={'Edit ' + name} onClick={() => { setTarget(''); setText(shown); }}><Pencil size={16} /></Button></div>}
    {help && <p className="field-help">{help}</p>}
    <NoticeBox error={action.error} />
    {question}
  </div>;
}
