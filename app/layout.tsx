import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import './globals.css';
import './motion.css';
import './actions-and-data.css';
import './loader.css';
import './style.css';
import '../components/auth.css';
import './standard.css';
import { themeScript } from '../components/theme';
import { productIcons } from '../lib/echo/icons';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata:Metadata={
  // No title here: every screen renders its own with PageTitle.
  description:'Share product feedback, follow progress, and explore release notes.',
  icons:productIcons,
  robots:{index:false,follow:false},
};
export default function Layout({children}:{children:ReactNode}){
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{__html:themeScript}}/></head><body>{children}</body></html>;
}
