import { createContext } from 'react';

// Keep the rail preference when Next remounts the route-specific page.
export const SidebarContext = createContext<readonly [boolean, (collapsed:boolean)=>void]>([false,()=>{}]);
