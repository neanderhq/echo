# Echo

Echo is a customer feedback workspace. Customers can submit requests, vote,
follow and discuss them. Product staff can assign and organize ideas, merge
duplicates, share a roadmap and publish release notes.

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

For a fresh non-demo workspace, run `pnpm db:bootstrap` once after migrations,
with `ECHO_WORKSPACE_SLUG`, `ECHO_WORKSPACE_NAME`, `ECHO_ADMIN_EMAIL`,
`ECHO_ADMIN_NAME` and a unique `ECHO_ADMIN_PASSWORD` in the operator environment.
The configured workspace slug determines the root redirect. Reassign roles from
People. Customer signup is offered on public boards and creates a customer
membership, without any authority based on a name or email domain. Private and
custom boards require active staff membership or an explicit custom board grant.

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
- Notifications are delivered in Echo. External email, SSO and integration
  providers are outside this release.

## Verification and operation

Run `mise exec -- pnpm verify` for type, lint, policy and build checks. The
production check creates an isolated database and runs the built application
container. It covers real database changes, multiple roles, API errors, browser
journeys, phone and keyboard use, seed replay and container restart.

```sh
mise exec -- pnpm exec playwright install chromium
docker build -f .neander/Dockerfile -t echo:local .
mise exec -- pnpm test:production
```

The runtime uses `.neander/compose.yaml`. A configured PostgreSQL database must
be migrated and initialized explicitly before first use. The same image can run
`node scripts/migrate.mjs` and `node scripts/seed.mjs --bootstrap` as operator
jobs with the appropriate database authority. The website process does not
migrate, seed or request credentials at startup. Keep database and bootstrap
credentials in the appropriate secret environment. Use a restricted runtime role
and a separate migration role when operating the app. GitHub settings and
required checks follow [technical kickoff](docs/kickoff.md).
