'use client';
import { ImageIcon } from 'lucide-react';
import { smallPicture } from '../lib/picture';
import { PageHeading } from './app-shell';
import { EditValue } from './edit-value';
import { NoticeBox, send, useAction } from './echo-ui';
import { Button } from './ui/button';

function CompanyLogo({base,logo:shown,refresh}:{base:string;logo:string|null;refresh:()=>void}){
  const action=useAction();
  async function save(file:File|null){
    const saved=await action.run(async()=>{
      const logo=file&&await smallPicture(file);
      return send(base+'/logo',{logo});
    },file?'Logo saved.':'Logo removed. Your initials are shown instead.');
    if(saved)refresh();
  }
  return <section className="content-panel"><article className="setting-row">
    {shown?<img className="company-logo" src={shown} alt="Current logo"/>:<div className="setting-icon"><ImageIcon size={20}/></div>}
    <div className="grow"><h2>Company logo</h2><p>Any picture your browser can show. Without one, your initials are shown.</p><NoticeBox error={action.error} message={action.message}/></div>
    <div className="inline"><Button asChild variant="outline"><label className="cursor-pointer">{action.pending?'Saving…':shown?'Replace':'Upload'}
      <input className="sr-only" type="file" accept="image/*" disabled={action.pending} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void save(file);}}/></label></Button>
      {shown&&<Button variant="outline" disabled={action.pending} onClick={()=>void save(null)}>Remove logo</Button>}</div>
  </article></section>;
}

/** What customers see of the company. */
export function CompanySettings({base,workspace,logo,refresh}:{base:string;workspace:string;logo:string|null;refresh:()=>void}){
  return <><PageHeading title="Company" description="How your company appears on the public page, in its pop-up and in emails to customers."/>
    <div className="feedback-list">
      <section className="content-panel"><div className="edit-values">
        <EditValue label="Company name" value={workspace} minLength={2} maxLength={80} autoComplete="organization" help="The address of your public page stays the same."
          save={async name=>{await send(base+'/company',{name});refresh();return true;}}/></div></section>
      <CompanyLogo base={base} logo={logo} refresh={refresh}/>
    </div></>;
}
