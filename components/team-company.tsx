'use client';
import { useState, type FormEvent } from 'react';
import { ImageIcon } from 'lucide-react';
import { PageHeading, PanelHeading } from './app-shell';
import { NoticeBox, send, useAction } from './echo-ui';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

function CompanyLogo({base,logo:shown,refresh}:{base:string;logo:string|null;refresh:()=>void}){
  const action=useAction();
  async function save(file:File|null){
    const saved=await action.run(async()=>{
      let logo=null;
      if(file){
        if(file.size>200*1024)throw new Error('Choose a PNG or JPEG image up to 200 KB.');
        const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=()=>reject(new Error('The image could not be read.'));reader.readAsDataURL(file);});
        logo={mime:file.type,data};
      }
      return send(base+'/logo',{logo});
    },file?'Logo saved.':'Logo removed. Your initials are shown instead.');
    if(saved)refresh();
  }
  return <section className="content-panel"><article className="setting-row">
    {shown?<img className="company-logo" src={shown} alt="Current logo"/>:<div className="setting-icon"><ImageIcon size={20}/></div>}
    <div className="grow"><h2>Company logo</h2><p>PNG or JPEG, up to 200 KB. Without one, your initials are shown.</p><NoticeBox error={action.error} message={action.message}/></div>
    <div className="inline"><Button asChild variant="outline"><label className="cursor-pointer">{action.pending?'Saving…':shown?'Replace':'Upload'}
      <input className="sr-only" type="file" accept="image/png,image/jpeg" disabled={action.pending} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void save(file);}}/></label></Button>
      {shown&&<Button variant="outline" disabled={action.pending} onClick={()=>void save(null)}>Remove logo</Button>}</div>
  </article></section>;
}

/** What customers see of the company. */
export function CompanySettings({base,workspace,logo,refresh}:{base:string;workspace:string;logo:string|null;refresh:()=>void}){
  const [name,setName]=useState(workspace);
  const action=useAction();
  return <><PageHeading title="Company" description="How your company appears on the public page, in its pop-up and in emails to customers."/>
    <div className="feedback-list">
      <section className="content-panel"><PanelHeading title="Name" description="The address of your public page stays the same."/>
        <form className="panel-form form-stack" onSubmit={async (event:FormEvent)=>{
          event.preventDefault();
          if(await action.run(()=>send(base+'/company',{name}),'Company name saved.'))refresh();
        }}>
          <Label>Company name<Input value={name} onChange={event=>setName(event.target.value)} minLength={2} maxLength={80} autoComplete="organization" required/></Label>
          <NoticeBox error={action.error} message={action.message}/>
          <div className="form-actions"><Button disabled={action.pending||name.trim().length<2||name.trim()===workspace} aria-busy={action.pending}>Save name</Button></div>
        </form></section>
      <CompanyLogo base={base} logo={logo} refresh={refresh}/>
    </div></>;
}
