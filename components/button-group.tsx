'use client';
import type { ComponentProps, ReactNode } from 'react';
import { Tooltip as Primitive } from 'radix-ui';
import { Button } from './ui/button';
import { Tooltip, TooltipContent, TooltipProvider } from './ui/tooltip';

/** Shows the full name of a short control. It opens on hover and on Tab, not when a closed window gives the focus back: it would take the next Escape. */
export function Hint({ label, children }: { label: string; children: ReactNode }) {
  return <TooltipProvider delayDuration={300}><Tooltip>
    <Primitive.Trigger asChild onFocus={event => { if (!event.relatedTarget || !event.target.matches(':focus-visible')) event.preventDefault(); }}>{children}</Primitive.Trigger>
    <TooltipContent sideOffset={6}>{label}</TooltipContent>
  </Tooltip></TooltipProvider>;
}
export function IconButton({ label, ...props }: { label: string } & ComponentProps<typeof Button>) {
  return <Hint label={label}><Button type="button" variant="outline" size="icon" aria-label={label} {...props} /></Hint>;
}
/** Buttons that belong together, joined into one control. */
export function ButtonGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="button-group">{children}</div>;
}
/** The top of a panel: its title at the left, its actions at the right. */
export function PanelTop({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return <div className="panel-top"><div className="grow"><h2>{title}</h2>{note && <p>{note}</p>}</div>{children}</div>;
}
