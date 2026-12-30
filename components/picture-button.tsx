'use client';
import { useRef, useState, type ReactNode } from 'react';
import { Camera, ImageUp, LoaderCircle, Trash2 } from 'lucide-react';
import { Hint } from './button-group';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu';

/** A picture that is its own button. Without a picture a press opens the file chooser, with one a small menu. `name` is a word such as "logo". */
export function PictureButton({ name, picture, empty, busy, describedBy, onChoose, onRemove }: {
  name: string; picture: string | null; empty: ReactNode; busy: boolean; describedBy?: string; onChoose: (file: File) => void; onRemove: () => void;
}) {
  const input = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const label = (picture ? 'Change ' : 'Add ') + name;
  const choose = () => { if (busy) return; button.current?.focus(); input.current?.click(); };
  // Always the same button, so it keeps the focus when the first picture arrives or the last one goes.
  const direct = picture ? {} : {
    'aria-haspopup': undefined, 'aria-expanded': undefined, onClick: choose,
    onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); } },
  };
  return <>
    <input ref={input} type="file" accept="image/*" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onChoose(file); }} />
    <DropdownMenu modal={false} open={open} onOpenChange={next => setOpen(next && Boolean(picture) && !busy)}>
      <Hint label={label}><DropdownMenuTrigger asChild>
        <button ref={button} type="button" className="picture-button" aria-label={label} aria-describedby={describedBy} aria-disabled={busy || undefined} data-busy={busy || undefined} {...direct}>
          {picture ? <img src={picture} alt="" /> : empty}
          <span className="picture-layer" aria-hidden="true">{busy ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Camera />}</span>
          <span className="picture-badge" aria-hidden="true"><Camera /></span>
        </button>
      </DropdownMenuTrigger></Hint>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={choose}><ImageUp aria-hidden="true" />Choose another</DropdownMenuItem>
        <DropdownMenuItem onSelect={onRemove}><Trash2 aria-hidden="true" />Remove {name}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
}
