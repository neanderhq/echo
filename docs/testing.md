# Verification coverage

| Check | What it establishes |
| --- | --- |
| TypeScript and ESLint | Framework code/type/style checks |
| Health unit test | Public JSON health contract without credentials |
| Repository operator tests | Private creation payload; required checks/reviews; publication rejection for changed SHA, absent acceptance or a newer failed CI attempt |
| Production image test | Real built app/PostgreSQL, upgrades, workspace/board/role boundaries, feedback and release workflows, 375px/keyboard interaction, seed preservation and edit persistence after restart |
| Template initialization | Fresh sample accounts have no password; running the seed again preserves a changed sample post |
| Native service protocol fixtures | Signed SES/Scheduler requests, isolated SMTP inbox, account-link flows, recipient/privacy checks, queue recovery and authenticated dispatch |

`pnpm test:production` creates and cleans up its own isolated databases, app
containers and provider fixtures. It checks the exact image named by
`NEANDER_TEMPLATE_IMAGE`. Its test accounts and messages are fictional. Passing
these checks establishes the listed app behavior, not a general backup/recovery
guarantee or production provider acceptance.

CI uses Linux/amd64 GitHub-hosted runners and read-only repository permissions.
No private publisher, cloud credentials or real email/service accounts are used.
Local container tests prove local behavior; CI validates native Linux/amd64.
Neither proves managed Neon, Cloud Run or the desktop Neander Publish workflow.

The template manifest reuses these entry points. `pnpm db:seed:template` runs the
normal migrations and credential-free fictional seed. Run the canonical
`neander-template check` and `verify` with a pinned shared SDK and an explicitly
disposable PostgreSQL URL before catalog onboarding. The private publisher also
scans the actual runtime image; a contract-valid manifest alone is insufficient.
