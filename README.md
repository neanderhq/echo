# Echo

Echo is a customer feedback workspace. Customers can submit requests, vote,
follow and discuss them. Product staff can assign and organize ideas, merge
duplicates, share a roadmap and publish release notes.

## Interface foundation

Echo uses Neander’s shadcn foundation 1.0.0. The shared components live in
`components/ui` and are wired through `app/globals.css` and `components.json`.
The theme uses Neander’s green support preset and self-hosted Inter. Echo
composes those controls for its board, roadmap, onboarding, and staff layouts.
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

## Deploy Echo

Echo runs as one web container with PostgreSQL and an SMTP relay. Set these
values in the web service's secret environment.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Runtime connection to the migrated PostgreSQL database |
| `ECHO_APP_ORIGIN` | Exact public HTTPS origin, with no path |
| `ECHO_SMTP_URL` | SMTP relay connection URI, for example `smtps://user:password@smtp.example.com:465`. Percent-encode reserved credential characters. |
| `ECHO_MAIL_FROM` | A sender address verified by your SMTP provider |
| `ECHO_WORKSPACE_SLUG` | Optional fixed homepage for a managed workspace. Leave it unset for self-service onboarding at `/`. |

1. Build from this commit with `docker build -f .neander/Dockerfile -t echo:local .`.
2. Run `node scripts/migrate.mjs` as a one-off job from that image with a
   migration-role `DATABASE_URL`. For example, with the migration connection
   already set in your shell, use `docker run --rm -e DATABASE_URL echo:local node scripts/migrate.mjs`.
   The migrations are checksummed and preserve existing workspaces.
3. Run the normal container on port 8080 behind HTTPS with the runtime environment
   above. The Neander service configuration is in `.neander/compose.yaml`.
   Use `/api/health` for liveness and `/api/ready` for database and configuration
   readiness. Readiness checks SMTP configuration syntax. Verify delivery by
   completing a signup with a mailbox you control. For a single Docker host,
   start Echo with these variables already exported. Point your HTTPS reverse
   proxy to `127.0.0.1:8080`.

   ```
   docker run -d --restart unless-stopped --name echo -p 127.0.0.1:8080:8080 \
     -e DATABASE_URL -e ECHO_APP_ORIGIN -e ECHO_SMTP_URL -e ECHO_MAIL_FROM echo:local
   ```
4. Open the public homepage, verify a work email and create a workspace in the
   browser. Echo creates the initial admin. In **Boards**, create a public board
   and use **Share** to copy its link into your product or help center. In
   **People**, use **Invite teammate** to grant staff access. Customers follow the
   board link, verify their email and return to the same board to submit feedback.

For a disposable self-service environment, use an empty database, a localhost
`ECHO_APP_ORIGIN` and a local SMTP inbox, then open `/start`. Production HTTPS
requires implicit SMTP TLS with `smtps://` or STARTTLS with `smtp://`. Keep
the database, SMTP credentials, and mailbox outside the public network.

Email is required for self-service. An operator-managed installation can leave
email unconfigured and run `pnpm db:bootstrap` once after migrations with
`ECHO_WORKSPACE_SLUG`, `ECHO_WORKSPACE_NAME`, `ECHO_ADMIN_EMAIL`,
`ECHO_ADMIN_NAME` and a unique `ECHO_ADMIN_PASSWORD`. Existing usernames,
passwords and memberships remain valid after upgrading. Expanded membership uses
verified email and the account's existing password. Password recovery is available
for verified accounts.

## Feedback workflow

- The portal lists readable boards and allows searching, filters, pagination,
  votes, follows, comments, and uploads. Attachments support PNG, JPEG, PDF or
  UTF-8 text up to 2 MiB, with up to eight attachments per post.
- Contributors can read staff boards and post internal notes. Managers and
  administrators can triage, archive, merge and publish releases. Administrators
  manage boards, categories, individual grants and team access.
- A duplicate merge keeps original comments and votes. The destination shows
  each voter once, and unmerge returns original contributions. Votes changed
  during a merge apply to the combined discussion while it exists. Archive
  preserves feedback and removes it from public surfaces.
- The roadmap shows permitted ideas in four status columns. Release drafts
  stay in the staff workspace until publication. The public changelog includes
  public linked feedback and removes an entry when it is unpublished.
- Feedback notifications are delivered in Echo. Transactional email handles
  verification, staff invitations and password recovery.

## Verification and operation

Run `mise exec -- pnpm verify` for type, lint, policy and build checks. The
production check creates an isolated database and runs the built application
container. It covers real database changes, multiple roles, API errors, browser
journeys, phone and keyboard use, seed replay and container restart. The
self-service gate runs against a second empty database and delivers real SMTP
messages into a disposable mailbox.

```sh
mise exec -- pnpm exec playwright install chromium
docker build -f .neander/Dockerfile -t echo:local .
mise exec -- pnpm test:production
```

The web process serves requests. Migrations and optional demonstration seed run
as separate operator jobs. Use a restricted runtime role with read and write
access to Echo’s application tables and read access to `echo_migrations`. Run
migrations with a separate role that owns the schema. GitHub settings and required checks follow [technical kickoff](docs/kickoff.md).
