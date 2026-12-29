'use client';
import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, MoreHorizontal, Search } from 'lucide-react';
import { Button } from './ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';

type Column = string | { label: string; wide?: boolean; end?: boolean; hidden?: boolean };
/** Every list of records. A `wide` column leaves on a phone, where the first cell repeats what matters. */
export function ListTable({ label, columns, children }: { label: string; columns: Column[]; children: ReactNode }) {
  return <div data-table-frame="" className="list-table" role="region" aria-label={label} tabIndex={0}><Table>
    <TableHeader><TableRow>{columns.map(column => {
      const { label: name, wide, end, hidden } = typeof column === 'string' ? { label: column } as Exclude<Column, string> : column;
      return <TableHead key={name} className={cellClass(wide, end)}>{hidden ? <span className="sr-only">{name}</span> : name}</TableHead>;
    })}</TableRow></TableHeader>
    <TableBody>{children}</TableBody>
  </Table></div>;
}
const cellClass = (wide?: boolean, end?: boolean) => [wide && 'wide-only', end && 'text-right tabular-nums'].filter(Boolean).join(' ') || undefined;
export const Row = TableRow;
export function Cell({ wide, end, children }: { wide?: boolean; end?: boolean; children?: ReactNode }) {
  return <TableCell className={cellClass(wide, end)}>{children ?? '—'}</TableCell>;
}
/** The name of the record with its picture or icon, and a quiet second line. */
export function MainCell({ media, title, open, note, children }: { media?: ReactNode; title: ReactNode; open?: () => void; note?: ReactNode; children?: ReactNode }) {
  return <TableCell className="main-cell"><div className="row-main">{media}<div>
    {open ? <button type="button" className="row-open" onClick={open}>{title}</button> : <span className="row-name">{title}</span>}
    {note && <p>{note}</p>}{children}
  </div></div></TableCell>;
}
export function RowMenu({ name, children }: { name: string; children: ReactNode }) {
  return <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={'More actions for ' + name}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">{children}</DropdownMenuContent></DropdownMenu>;
}
export function MenuCell(props: { name: string; children: ReactNode }) {
  return <TableCell className="menu-cell" data-compact-actions=""><RowMenu {...props} /></TableCell>;
}
/** How many records the list holds, under it. */
export function ListCount({ total, one, many, q }: { total: number; one: string; many: string; q?: string }) {
  return <p className="list-count" aria-live="polite">{total.toLocaleString('en')} {total === 1 ? one : many}{q && <> for “{q}”</>}</p>;
}

export function SearchBox({ label, placeholder = label, value, onChange, maxLength = 120 }: { label: string; placeholder?: string; value: string; onChange: (value: string) => void; maxLength?: number }) {
  return <Label className="searchbox"><Search size={16} aria-hidden="true" /><span className="sr-only">{label}</span>
    <Input type="search" value={value} maxLength={maxLength} placeholder={placeholder} onChange={event => onChange(event.target.value)} /></Label>;
}
/** A filter that takes several choices and stays open while someone picks them. */
export function MultiChoice({ label, all, many, options, value, onChange }: {
  label: string; all: string; many: string; options: { value: string; label: string }[]; value: string[]; onChange: (value: string[]) => void;
}) {
  const shown = value.length > 1 ? `${value.length} ${many}` : options.find(option => option.value === value[0])?.label ?? all;
  return <DropdownMenu><DropdownMenuTrigger asChild>
    <button type="button" className="multi-choice" aria-label={`${label}: ${shown}`}><span>{shown}</span><ChevronDown size={16} aria-hidden="true" /></button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="min-w-48">
      {options.map(option => <DropdownMenuCheckboxItem key={option.value} className="multi-item" checked={value.includes(option.value)} onSelect={event => event.preventDefault()}
        onCheckedChange={on => onChange(options.map(item => item.value).filter(item => item === option.value ? on : value.includes(item)))}>{option.label}</DropdownMenuCheckboxItem>)}
      <DropdownMenuSeparator /><DropdownMenuItem disabled={!value.length} onSelect={event => { event.preventDefault(); onChange([]); }}>Clear</DropdownMenuItem>
    </DropdownMenuContent></DropdownMenu>;
}

/** One setting: its name and help on the left, its control on the right. */
export function SettingLine({ label, labelId, help, helpId, media, toggle, children }: {
  label: ReactNode; labelId?: string; help?: ReactNode; helpId?: string; media?: ReactNode; toggle?: boolean; children?: ReactNode;
}) {
  return <div className="setting-line" data-toggle={toggle || undefined}>{media}
    <div className="setting-text"><span id={labelId} className="setting-label">{label}</span>{help && <div id={helpId} className="setting-help">{help}</div>}</div>
    {children && <div className="setting-control">{children}</div>}</div>;
}
/** Something most people skip, opened with one click. */
export function More({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className="panel-more"><button type="button" className="more-button" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={16} aria-hidden="true" />{label}</button>{open && children}</div>;
}
/** Picks a file with the app's own button instead of the browser's. */
export function FileButton({ label, name, accept, disabled, choose, children }: { label: string; name?: string; accept: string; disabled?: boolean; choose: (file: File) => void; children: ReactNode }) {
  return <span className="file-button"><Button asChild variant="outline"><label data-disabled={disabled || undefined}>{children}
    <input className="sr-only" type="file" aria-label={label} accept={accept} disabled={disabled} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) choose(file); }} /></label></Button>
    {name && <span className="file-name">{name}</span>}</span>;
}
