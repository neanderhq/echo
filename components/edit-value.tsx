'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLeave } from './echo-ui';
import { InlineText } from './inline-text';

/** The shared text edited in place, which also asks before another page would lose what was typed. */
export function EditValue({ label, value, maxLength, autoComplete, help, save }: {
  label: string; value: string; maxLength: number; autoComplete?: string; help?: string; save: (value: string) => Promise<unknown>;
}) {
  const [saved, setSaved] = useState<{ before: string; now: string }>();
  const [changed, setChanged] = useState(false);
  const [target, setTarget] = useState('');
  const router = useRouter();
  const { leave, question } = useLeave(changed, () => router.push(target));
  const ask = useRef(leave);
  useEffect(() => { ask.current = leave; });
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
  // The new text stands at once, while the page behind it still loads.
  const shown = saved?.before === value ? saved.now : value;
  return <><InlineText id={label.toLowerCase().replaceAll(' ', '-')} label={label} help={help} value={shown} maxLength={maxLength} autoComplete={autoComplete} onDirty={setChanged}
    onSave={async text => { await save(text); setSaved({ before: value, now: text }); }} />{question}</>;
}
