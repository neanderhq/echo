'use client';
import { createContext, useContext, useEffect, type ComponentProps } from 'react';
import { usePathname } from 'next/navigation';
import { AuthFrame } from './auth';
import { productName } from './shell';

/** The browser tab: "Page · App", or "Page · Company" on a customer's page. Each screen renders it once, and nothing else sets a title. */
export function PageTitle({ page, of = productName }: { page?: string; of?: string }) {
  return <title>{page && page !== of ? `${page} · ${of}` : of}</title>;
}
/** A signed-out screen. Its heading is also its title, unless `page` says it shorter. */
export function AuthPage({ page, ...frame }: ComponentProps<typeof AuthFrame> & { page?: string }) {
  return <><PageTitle page={page ?? frame.title} /><AuthFrame {...frame} /></>;
}

export type RecordTitle = { key: string; title: string };
export const RecordTitleContext = createContext<(record: RecordTitle) => void>(() => {});
/** Tells the frame around the page what the open record is called. `key` is its id or address, so an old name never shows on a new page. */
export function useRecordTitle(key: string, title?: string) {
  const name = useContext(RecordTitleContext);
  useEffect(() => {
    if (!title) return;
    name({ key, title });
    return () => name({ key: '', title: '' });
  }, [name, key, title]);
}
/** The same for a page whose name is known when it renders. */
export function AddressTitle({ title }: { title: string }) {
  useRecordTitle(usePathname(), title);
  return null;
}
