'use client';

import { useState, type ReactNode } from 'react';
import { SidebarContext } from '../../../components/echo-sidebar-state';

export default function WorkspaceLayout({children}:{children:ReactNode}) {
  const sidebar = useState(false);
  return <SidebarContext.Provider value={sidebar}>{children}</SidebarContext.Provider>;
}
