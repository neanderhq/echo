import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './globals.css';
import './style.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata:Metadata={
  title:'Echo · Feedback workspace',
  description:'Share product feedback, follow progress, and explore release notes.',
  robots:{index:false,follow:false},
};
export default function Layout({children}:{children:ReactNode}){
  return <html lang="en"><body>{children}</body></html>;
}
