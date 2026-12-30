'use client';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Choice, ChoiceItem } from './echo-choice';

import { useState, type FormEvent } from 'react';
import { Mail, X } from 'lucide-react';
import { Cell, ListTable, MainCell, MenuCell, Row } from './echo-table';
import { CancelButton, Loading, Modal, NoticeBox, send, useAction, useData, When } from './echo-ui';
import { DropdownMenuItem } from './ui/dropdown-menu';

type Invitation = {id:string;email:string;role:'admin'|'manager'|'contributor';expires_at:string};

export function InviteTeammate({base,close,sent}:{base:string;close:()=>void;sent:()=>void}) {
  const [email,setEmail]=useState('');
  const [role,setRole]=useState('contributor');
  const action=useAction();
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(await action.run(()=>send(base+'/invitations',{email,role})))sent();
  }
  return <Modal title="Invite teammate" description="We’ll email them a link to join this workspace." close={close}>
    <form className="form-stack" onSubmit={submit}>
      <Label>Email<Input type="email" autoComplete="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></Label>
      <Choice label="Role" value={role} onValueChange={next=>setRole(next)}>
        <ChoiceItem value="contributor">Contributor</ChoiceItem><ChoiceItem value="manager">Manager</ChoiceItem><ChoiceItem value="admin">Admin</ChoiceItem>
      </Choice>
      <p className="field-help">{role==='admin'?'Admins can manage people, permissions, feedback, and boards.':role==='manager'?'Managers can triage feedback and publish releases.':'Contributors can view staff feedback and add internal notes.'}</p>
      <NoticeBox error={action.error}/>
      <div className="form-actions"><CancelButton/>
        <Button disabled={action.pending}>Send invitation</Button></div>
    </form>
  </Modal>;
}

export function PendingInvitations({base,revision,refresh}:{base:string;revision:number;refresh:()=>void}) {
  const {data,error}=useData<Invitation[]>(base+'/invitations',revision)??{};
  const action=useAction();
  // The page shows one loader for everything on it.
  if(!error&&!action.message&&!data?.length)return null;
  return <section className="invitation-list" aria-label="Pending invitations">
    <h2>Pending invitations</h2>
    <NoticeBox error={error||action.error}/><NoticeBox message={action.message}/>
    {!error&&!data?<Loading/>:data&&data.length>0&&<ListTable label="Pending invitations" columns={['Email',{label:'Role',wide:true},{label:'Expires',wide:true},{label:'Actions',hidden:true}]}>{data.map(invite=><Row key={invite.id}>
      <MainCell media={<span data-row-icon=""><Mail/></span>} title={invite.email} note={<span className="phone-only"><span className="capitalize">{invite.role}</span> · Expires <When at={invite.expires_at}/></span>}/>
      <Cell wide><span className="capitalize">{invite.role}</span></Cell><Cell wide><When at={invite.expires_at}/></Cell>
      <MenuCell name={invite.email}><DropdownMenuItem variant="destructive" disabled={action.pending} onSelect={async()=>{
        if(await action.run(()=>send(base+'/invitations/'+invite.id+'/cancel'),'Invitation cancelled.'))refresh();
      }}><X/> Cancel invitation</DropdownMenuItem></MenuCell>
    </Row>)}</ListTable>}
  </section>;
}
