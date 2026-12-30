'use client';
import { smallPicture } from '../lib/picture';
import { PageHeading } from './app-shell';
import { EditValue } from './edit-value';
import { send, useAction } from './echo-ui';
import { avatarInitials } from './initials-avatar';
import { PictureButton } from './picture-button';
import { SettingRow, SettingRows } from './setting-row';

function CompanyLogo({base,name,logo:shown,refresh}:{base:string;name:string;logo:string|null;refresh:()=>void}){
  const action=useAction();
  async function save(file:File|null){
    const saved=await action.run(async()=>{
      const logo=file&&await smallPicture(file);
      return send(base+'/logo',{logo});
    },file?'Logo saved.':'Logo removed. Your initials are shown instead.');
    if(saved)refresh();
  }
  return <SettingRow id="logo" label="Logo" help="Any picture your browser can show. Without one, your initials are shown." error={action.error||undefined} status={action.message}>
    <PictureButton name="logo" picture={shown} busy={action.pending} describedBy="logo-help" onChoose={file=>void save(file)} onRemove={()=>void save(null)}
      empty={<span className="company-mark" aria-hidden="true">{avatarInitials(name)}</span>}/></SettingRow>;
}

/** What customers see of the company. */
export function CompanySettings({base,workspace,logo,refresh}:{base:string;workspace:string;logo:string|null;refresh:()=>void}){
  return <><PageHeading title="Company" description="How your company appears on the public page, in its pop-up and in emails to customers."/>
    <SettingRows>
      <EditValue label="Company name" value={workspace} maxLength={80} autoComplete="organization" help="The address of your public page stays the same."
        save={async name=>{await send(base+'/company',{name});refresh();return true;}}/>
      <CompanyLogo base={base} name={workspace} logo={logo} refresh={refresh}/>
    </SettingRows></>;
}
