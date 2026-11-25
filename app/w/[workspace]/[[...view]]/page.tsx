import { notFound } from 'next/navigation';
import { EchoShell } from '../../../../components/echo-shell';

export default async function WorkspacePage({params}:{params:Promise<{workspace:string;view?:string[]}>}){
  const {workspace,view=[]}=await params;
  if(!/^[a-z0-9][a-z0-9-]{1,45}$/.test(workspace)||view.length>3)notFound();
  return <EchoShell key={workspace} slug={workspace} view={view}/>;
}
