# Neander Customer Feedback

Neander Customer Feedback is a customer feedback workspace. Customers can submit requests, vote,
follow and discuss them. Product staff can assign and organize ideas, merge
duplicates, share a roadmap and publish release notes.

It has two separate places:

- **The public page**, `/w/<workspace>`: feedback, roadmap, changelog and posts under
  the company's own name and logo. Anyone can read it. It shows public boards only
  and has no team sign-in or team controls, even for a signed-in team member.
- **The team app**: the homepage is the team's sign-in, then a dashboard and the
  staff areas under `/w/<workspace>/staff`. It links to the public page.

## Interface foundation

Neander Customer Feedback uses Neander’s shadcn foundation 1.0.0. The shared components live in
`components/ui` and are wired through `app/globals.css` and `components.json`.
Neander Customer Feedback’s main job is collecting and triaging customer feedback. No catalog
framework covers it (Linear is for engineering issues and Attio for customer
records), so Neander Customer Feedback uses the stock shadcn/ui fallback: the
official neutral theme (new-york-v4, upstream `4aaea19d`), the system font at
16px and Lucide icons. `app/globals.css` is foundation-owned and unchanged; the
stock tokens override it at the top of the app-owned `app/style.css`. The theme
is monochrome: statuses are text in a stock Badge, and only `destructive` keeps
its color. Neander Customer Feedback composes those controls for its board, roadmap, onboarding, and
staff layouts.
See the [pinned Neander release](https://github.com/neanderhq/neander_backend/tree/50f71d04329ec8fc9fd54b641e606c233f1c603d/agent-runtime/neander_agent_runtime/foundations/shadcn/1.0.0)
and the [third-party notices](public/neander-foundation-LICENSE.txt).

## Run locally

Use Node **24.22.3** and pnpm **11.18.0** from `mise.toml`. Set `DATABASE_URL`
to a disposable PostgreSQL database. `ECHO_APP_ORIGIN` is the exact browser origin
and defaults to the request origin for direct local access.

```sh
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm db:migrate
mise exec -- pnpm db:seed
mise exec -- pnpm dev
```

Set `ECHO_DEMO_PASSWORD` in the environment before seeding. The seed creates Lumen
Labs with 200 fictional staff and 40 fictional customers. Sign in with
`admin@lumen.example`, `maya@lumen.example`, `sam@lumen.example` or
`alex@customer.example` and the password you supplied. Directory-only sample
members have no login credentials. Running the seed again preserves subsequent
edits. Use sample data only in a disposable instance.

### Email on your own computer

Confirming a visitor's email needs a mail service. `node scripts/local-mailbox.mjs`
starts a pretend one on this computer (`MAILBOX_PORT`, default 3799). It keeps
messages in memory, shows them at `http://127.0.0.1:3799` and never sends any.
Start the app with these values, none of which are real credentials:

```sh
NEANDER_EMAIL_FROM=echo@sender.example
AWS_SES_CONFIGURATION_SET=local
AWS_REGION=us-east-1
AWS_ENDPOINT_URL=http://127.0.0.1:3799
AWS_ACCESS_KEY_ID=local
AWS_SECRET_ACCESS_KEY=local
```

Without a mail service the public page falls back to accounts with a password.

## Preview and publish on Neander

The Compose contract provisions PostgreSQL, an SES sender and configuration set,
an EventBridge schedule group, and the feedback dispatch function. The web
container starts only the server. Publish applies the locked Drizzle migrations
before rollout through the `nextjs-drizzle` profile; the normal preview command,
`pnpm dev`, applies the same journal before serving. Existing checksummed SQL
history is adopted without replacing user data. Leave `ECHO_WORKSPACE_SLUG` unset for company
self-service at the homepage.

1. Start a normal Neander preview or publish the approved source with its managed
   services enabled. Use `/api/health` for liveness and `/api/ready` for database
   schema and email configuration. These probes do not establish provider access
   or inbox delivery.
2. On the homepage, choose **Create a company workspace** and verify a work email.
   Neander Customer Feedback creates the initial admin. In **Boards**, create a public board and copy
   its link using **Share**. In **People**, use **Invite teammate** for staff.
3. A visitor follows the board link and reads it straight away. Their first vote,
   post, comment or follow asks for their email. Existing users keep their accounts, passwords,
   memberships and board grants after an upgrade. Neander Customer Feedback sends transactional account
   mail through the same managed sender.

## Visitors on the public page

- Voting, posting, commenting and following ask once for an email address. The
  visitor opens the emailed link, and the action they started is completed.
  Pop-ups and emails carry the company's name.
- Links are single-use, last 30 minutes, belong to one workspace and are stored
  as a hash. The answer never says whether an address has an account.
- The browser remembers a visitor for 90 days. Team sessions last 7 days. The two
  are separate: confirming an email never opens the team app, whoever owns the
  address, and gives access to public boards only. Restricted boards need the
  password or sign-in link of the invited account.
- One person can add 20 posts a day and 30 comments an hour.
- Managers and administrators can remove a comment. Its text is deleted, replies
  stay, and the activity record says who removed it.
- Administrators set the company name and logo under **Settings, Company**, by pressing
  the logo itself. Without one the public page shows the company's initials.

## Customers already signed in to your product

An admin creates a secret under Share. Your server signs a short-lived token with it for a signed-in customer and
sends them to the public page, which recognises them without an email. Share shows a complete example.

- The secret is an Ed25519 private key. It is shown once; the database keeps only the public key, which cannot sign.
- A token needs `aud`, `sub`, `email`, `email_verified`, `name`, `iat`, `exp` and `jti`. It works once and may live 10 minutes at most.
- `sub`, your own user ID, decides who the customer is. An email finds an existing visitor only the first time, when
  `email_verified` is true and no other customer of yours is linked to that visitor.
- A token never signs in a team member, and never reaches a person of another workspace.
- These customers take part in public boards. They receive email only after they confirm their address on the page.
- Two secrets can overlap while you change them. Revoking one also ends every visit that began with it.

## Showing the page on your website

Any website can show the public pages under `/w/<workspace>` inside its own. `next.config.ts` names those pages and
refuses framing for everything else, such as the team app and sign-in.

Share also gives code for a page where visitors can vote, post and comment inside your website. It lives under
`/embed/<workspace>`, and `proxy.ts` tells browsers to show it only on the websites an admin added there.

Browsers may block cookies there, so the embedded page neither reads nor sets one. It keeps its own visit for as long as
the tab is open, for one day at most, and sends it in the `X-Echo-Embed` header. Visitors confirm their email with an
8-digit code instead of a link. Customers you already know arrive with the same token as on the public page.

## Feedback workflow

- The portal lists readable boards and allows searching, filters, pagination,
  votes, follows, comments, and uploads. Attachments support PNG, JPEG, PDF or
  UTF-8 text up to 2 MB, with up to eight attachments per post.
- Contributors can read staff boards and post internal notes. Managers and
  administrators can triage, archive, merge and publish releases. Administrators
  manage boards, categories, individual grants and team access.
- A duplicate merge keeps original comments and votes. The destination shows
  each voter once, and unmerge returns original contributions. Votes changed
  during a merge apply to the combined discussion while it exists. Archive
  preserves feedback and removes it from public surfaces.
- The roadmap shows permitted ideas in four status columns. Release drafts
  stay in the staff workspace until publication. The public changelog includes
  public linked feedback and removes an entry when it is unpublished. Managers
  and administrators can delete a draft or an unpublished release. A published
  one must be unpublished first. Linked feedback is kept.
- In-app follows and assignments stay available alongside customer email.
  Public staff announcements email the verified customer author and voters.
  A public reply emails its parent comment author when eligible. When staff
  change a request’s status, **Email eligible voters** selects whether to email
  verified voters. Customers can save their preference under **Notifications**
  or confirm an opt-out from the message. Restricted board details, internal notes
  and comment text stay inside Neander Customer Feedback.

### Votes the team adds

From a post, a team member adds a vote for a customer by email, with an optional note. It counts once per person, is
recorded in Activity and can be removed by the person who added it or by a manager. The customer hears nothing, now or
later, unless the team member chooses to email them. When the customer votes or takes the vote back themselves, it is
theirs from then on. The list of voters, and its CSV file for managers, is only in the team app.

## Feedback email operation

Neander Customer Feedback writes one database queue entry per recipient and event in the same
transaction as the feedback change. It rechecks the contribution, account
verification, role, preference and board access before sending. Published Neander Customer Feedback
uses one recurring managed schedule. Its function calls the web app with an origin-bound key generated
from that database. The web app owns all recipient and queue logic. Restarting
the web container preserves queue entries and rechecks the schedule.
Preview origins require a viewer session. In preview the same queue drains
after feedback changes or when staff use **Process email queue**.

In **Notifications → Feedback email delivery**, managers and admins can see
queued, accepted, failed, skipped and unconfirmed counts. A rate-limited request
gets up to five attempts with backoff. After correcting a definite rejection,
staff can retry failed items. A lost response or an interrupted send remains
unconfirmed for review. SES tags each send with its Neander Customer Feedback queue ID for correlation
with provider records. Neander Customer Feedback does not retry an unconfirmed send. An acceptance
receipt only establishes that the provider accepted the request.

## Verification

Run `mise exec -- pnpm verify` for type, lint, policy and build checks. Production
verification uses the built application container, disposable PostgreSQL, a
local fixture for the signed AWS API requests and a real isolated SMTP inbox.
It exercises database upgrades, account emails, recipient routing, access
revocation, preference changes, scheduled drains, restart and recovery. The
fixture establishes the application contract. Managed provider access and
external inbox delivery require a Neander environment acceptance run.

```sh
mise exec -- pnpm exec playwright install chromium
docker build -f .neander/Dockerfile -t echo:local .
mise exec -- pnpm test:production
```

GitHub settings and checks follow [technical kickoff](docs/kickoff.md).

## Reusable template

`.neander/template.yaml` owns Neander Customer Feedback's catalog description, gallery and verification
commands. `pnpm db:seed:template` runs the normal Drizzle migrations and adds
the fictional Lumen Labs feedback workspace. Sample accounts have no password
and cannot sign in. Users create their own verified workspace from the homepage;
the public sample portal is available at `/w/lumen`. Repeating initialization
preserves later sample edits. The separate `pnpm db:seed` command remains a local
test fixture and requires an explicitly supplied demo password.

The private Clone Lab publisher verifies an exact source revision before scanning
and registering its images and gallery. Preparing this repository does not publish
it or change GitHub visibility. Managed preview, published provider delivery and
production/rollback compatibility require their own release evidence.

Staging certification runs `.neander/certify.mjs` against a fresh, disposable
published project. It uses the separate customer and administrator inboxes that the
runner makes for the run. Through normal Neander Customer Feedback
requests it verifies both accounts, saves and reads customer feedback, and waits
for a status email delivered by the scheduled function. It never manually drains
the queue. The report contains only non-secret record and message references;
the runner owns removing the disposable project. Local protocol tests do not
replace that live certification.
