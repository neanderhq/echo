'use client';
import { smallPicture } from '../lib/picture';
import { PageHeading } from './app-shell';
import { FileButton, SettingLine } from './echo-table';
import { EditValue } from './edit-value';
import { NoticeBox, send, useAction } from './echo-ui';
import { avatarInitials } from './initials-avatar';
import { Button } from './ui/button';

function CompanyLogo({base,name,logo:shown,refresh}:{base:string;name:string;logo:string|null;refresh:()=>void}){
  const action=useAction();
  async function save(file:File|null){
    const saved=await action.run(async()=>{
      const logo=file&&await smallPicture(file);
      return send(base+'/logo',{logo});
    },file?'Logo saved.':'Logo removed. Your initials are shown instead.');
    if(saved)refresh();
  }
  return <SettingLine label="Logo" help={<>Any picture your browser can show. Without one, your initials are shown.<NoticeBox error={action.error} message={action.message}/></>}>
    {shown?<img className="company-logo" src={shown} alt="Current logo"/>:<span className="company-mark" aria-hidden="true">{avatarInitials(name)}</span>}
    <FileButton label={shown?'Replace logo':'Upload logo'} accept="image/*" disabled={action.pending} choose={file=>void save(file)}>{action.pending?'Saving…':shown?'Replace':'Upload'}</FileButton>
    {shown&&<Button variant="outline" disabled={action.pending} onClick={()=>void save(null)}>Remove logo</Button>}
  </SettingLine>;
}

/** What customers see of the company. */
export function CompanySettings({base,workspace,logo,refresh}:{base:string;workspace:string;logo:string|null;refresh:()=>void}){
  return <><PageHeading title="Company" description="How your company appears on the public page, in its pop-up and in emails to customers."/>
    <section className="content-panel">
      <EditValue label="Company name" value={workspace} minLength={2} maxLength={80} autoComplete="organization" help="The address of your public page stays the same."
        save={async name=>{await send(base+'/company',{name});refresh();return true;}}/>
      <CompanyLogo base={base} name={workspace} logo={logo} refresh={refresh}/>
    </section></>;
}
