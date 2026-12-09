import { Client } from 'pg';
import { hashPassword } from '../lib/echo/password.mjs';

const featured = [
  ['Printable weekly overview', 'Give team leads a single-page overview they can take into the Monday standup.', 'Reporting', 'planned', 27],
  ['A calmer notifications inbox', 'Group several updates about the same project so it is easier to find the important ones.', 'Experience', 'review', 33],
  ['Reusable project briefs', 'Start a new project from a team brief with a checklist and the usual handoff details.', 'Workflow', 'progress', 25],
  ['Show the local time on deadlines', 'People in different offices should see how a deadline maps to their own day.', 'Experience', 'complete', 18],
  ['Keep filters when reopening a view', 'Our operations team reopens the same working view every morning.', 'Workflow', 'open', 17],
  ['Export a weekly activity report', 'We need a tidy file to hand to the people making the weekly report.', 'Reporting', 'review', 16],
  ['Mark an item as awaiting review', 'A handoff state would help the reviewer see when something is ready for them.', 'Workflow', 'open', 12],
  ['Better contrast for status labels', 'A little more contrast would make busy lists much easier to scan.', 'Experience', 'progress', 11],
  ['Saved report presets', 'Let us reuse the metrics and date range for our recurring operations review.', 'Reporting', 'planned', 9],
  ['Find recently viewed items', 'When I return to the workspace I want to pick up where I left off.', 'Experience', 'open', 7],
  ['Show a preview before CSV download', 'A preview would make it clear which rows are included in the export.', 'Reporting', 'open', 5],
  ['Add a custom project checklist', 'A checklist can catch the small tasks that slip through our project kickoff.', 'Workflow', 'closed', 3],
  ['Copy a sharing link from a row', 'Share an item with a teammate without having to open the detail page.', 'Experience', 'complete', 4],
  ['Add notes to saved reports', 'Context around a number is often more important than the number itself.', 'Reporting', 'open', 2],
];
const firstNames = ['Ada','Akira','Amina','Anika','Avery','Camila','Dev','Elena','Elliot','Emery','Hana','Imani','Jules','Kai','Leila','Mina','Noah','Omar','Priya','Ravi'];
const surnames = ['Bennett','Chen','Dawson','Gupta','Haddad','Ito','Khan','Lopez','Okafor','Patel','Reed','Silva'];
const mode = process.argv[2];
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before initialization.');
if (!['--demo', '--template', '--bootstrap'].includes(mode)) throw new Error('Choose --demo, --template or --bootstrap.');
const password = mode === '--demo' ? process.env.ECHO_DEMO_PASSWORD : process.env.ECHO_ADMIN_PASSWORD;
if (mode !== '--template' && (!password || password.length < 12 || password.length > 128)) throw new Error('Supply a 12–128 character password via the documented environment variable.');
// Reusable templates contain representative data, never a shared sample login.
const hash = mode === '--template' ? null : await hashPassword(password);
const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
async function insertId(sql, args) {
  return (await db.query(sql + ' RETURNING id', args)).rows[0].id;
}
async function addAccount(workspace, name, email, role, login = false) {
  const id = await insertId('INSERT INTO accounts(name,email,password_hash) VALUES ($1,$2,$3)', [name,email,login ? hash : null]);
  await db.query('INSERT INTO memberships(workspace_id,account_id,role) VALUES ($1,$2,$3)', [workspace,id,role]);
  return id;
}
try {
  await db.query('BEGIN');
  await db.query('SELECT pg_advisory_xact_lock(72140301)');
  if (mode === '--bootstrap') {
    const slug = process.env.ECHO_WORKSPACE_SLUG;
    const name = process.env.ECHO_WORKSPACE_NAME?.trim();
    const email = process.env.ECHO_ADMIN_EMAIL?.trim().toLowerCase();
    const admin = process.env.ECHO_ADMIN_NAME?.trim();
    if (!slug || !/^[a-z0-9][a-z0-9-]{1,45}$/.test(slug) || !name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !admin) throw new Error('Set the workspace slug, name and initial administrator variables.');
    const workspace = await insertId('INSERT INTO workspaces(slug,name) VALUES ($1,$2)', [slug,name]);
    await addAccount(workspace,admin,email,'admin',true);
    console.log('Initialized the requested workspace.');
  } else {
    const seeded = await db.query("INSERT INTO demo_seeds VALUES ('lumen-v1') ON CONFLICT DO NOTHING");
    if (!seeded.rowCount) {
      console.log('Demo already initialized. Existing records preserved.');
    } else {
      const lumen = await insertId("INSERT INTO workspaces(slug,name) VALUES ('lumen','Lumen Labs')", []);
      const northstar = await insertId("INSERT INTO workspaces(slug,name) VALUES ('northstar','Northstar Studio')", []);
      const admin = await addAccount(lumen,'Aria Mercer','admin@lumen.example','admin',true);
      const maya = await addAccount(lumen,'Maya Brooks','maya@lumen.example','manager',true);
      const sam = await addAccount(lumen,'Sam Rivera','sam@lumen.example','contributor',true);
      const alex = await addAccount(lumen,'Alex Monroe','alex@customer.example','customer',true);
      const outsider = await addAccount(northstar,'Francis Moss','outsider@northstar.example','admin',true);
      for (let index=0; index<197; index++) {
        const name = `${firstNames[index % firstNames.length]} ${surnames[Math.floor(index / firstNames.length)]}`;
        await addAccount(lumen,name,`employee-${index+1}@lumen.example`,'contributor');
      }
      const customers = [alex];
      for (let index=0; index<39; index++) {
        const name = `${firstNames[index % firstNames.length]} ${surnames[10+Math.floor(index / firstNames.length)]}`;
        customers.push(await addAccount(lumen,name,`customer-${index+1}@lumen-demo.example`,'customer'));
      }
      const addBoard = (workspace, slug, name, desc, audience) => insertId(
        'INSERT INTO boards(workspace_id,slug,name,description,audience) VALUES ($1,$2,$3,$4,$5)', [workspace,slug,name,desc,audience]);
      const features = await addBoard(lumen,'features','Feature requests','Tell us what would make Lumen better for your team.','public');
      const integrations = await addBoard(lumen,'integrations','Integrations','Suggest tools you want to connect to Lumen.','public');
      const team = await addBoard(lumen,'team','Team ideas','Ideas and notes for the Lumen product team.','staff');
      const partners = await addBoard(lumen,'partners','Design partners','Early feedback from our design partners.','custom');
      const isolation = await addBoard(northstar,'team','Northstar team','Private project feedback.','staff');
      await db.query('INSERT INTO board_grants VALUES ($1,$2,$3)', [lumen,partners,alex]);
      const categories = new Map();
      for (const name of ['Reporting','Experience','Workflow']) categories.set(name, await insertId('INSERT INTO categories(board_id,name) VALUES ($1,$2)', [features,name]));
      const addPost = (workspace,board,author,title,body,status,category=null,owner=null,age=0) => insertId(
        "INSERT INTO posts(workspace_id,board_id,author_id,title,body,status,category_id,owner_id,created_at,status_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()-$9::int*interval '1 day',now()-$9::int*interval '1 day')",
        [workspace,board,author,title,body,status,category,owner,age]);
      const ids = [];
      for (const [index, [title,body,category,status,count]] of featured.entries()) {
        const id=await addPost(lumen,features,customers[index],title,body,status,categories.get(category),index%3===0?maya:null,index+1);
        ids.push(id);
        await db.query('INSERT INTO votes SELECT $1, unnest($2::uuid[])',[id,customers.slice(0,count)]);
      }
      await addPost(lumen,integrations,alex,'Link our calendar availability','Make team availability visible without opening another tab.','review');
      await addPost(lumen,integrations,customers[8],'Share updates in our chat tool','Send a short update when an important milestone changes.','planned');
      await addPost(lumen,team,sam,'Internal launch readiness review','Compare the proposed rollout with the pilot milestones.','review');
      await addPost(lumen,partners,alex,'Partner onboarding checklist','We need a checklist for the steps that happen after kickoff.','planned');
      await addPost(northstar,isolation,outsider,'Northstar confidential feedback','An isolation control in a separate fictional company.','planned');
      const comment=await insertId('INSERT INTO comments(post_id,author_id,body) VALUES ($1,$2,$3)',[ids[0],alex,'A compact layout with owners and due dates would be ideal.']);
      await db.query('INSERT INTO comments(post_id,author_id,parent_id,body) VALUES ($1,$2,$3,$4)',[ids[0],maya,comment,'We are exploring a one-page summary with both fields.']);
      await db.query('INSERT INTO comments(post_id,author_id,body,internal) VALUES ($1,$2,$3,true)',[ids[0],sam,'Check the reporting team’s fictional print fixture.']);
      await db.query('INSERT INTO follows VALUES ($1,$2)',[ids[0],alex]);
      await db.query("INSERT INTO releases(workspace_id,title,body,kind,labels,post_ids,published_at) VALUES ($1,$2,$3,'improved',ARRAY['Workspace'],ARRAY[$4::uuid],now()-interval '2 days')",
        [lumen,'Deadlines in your local time','Deadlines now show the time in your own time zone. The stored due time stays the same for everyone.\n\nThanks to everyone who shared how they plan across offices.',ids[3]]);
      await db.query("INSERT INTO releases(workspace_id,title,body,kind,labels,post_ids,published_at) VALUES ($1,$2,$3,'new',ARRAY['Sharing'],ARRAY[$4::uuid],now()-interval '14 days')",
        [lumen,'Copy links from the project list','Open the row actions and choose **Copy link** to share the item with your team.',ids[12]]);
      await db.query("INSERT INTO releases(workspace_id,title,body,kind) VALUES ($1,'Workspace updates','A fictional draft for the release team.','fixed')",[lumen]);
      await db.query("INSERT INTO activity(workspace_id,actor_id,action,subject_id) VALUES ($1,$2,'Initialized workspace',$1)",[lumen,admin]);
      console.log('Created Lumen Labs with 200 fictional staff, 40 fictional customers, and a separate isolation workspace.');
    }
  }
  await db.query('COMMIT');
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  await db.end();
}
