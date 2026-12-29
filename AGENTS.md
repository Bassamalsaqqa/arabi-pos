# AGENTS.md

## Project Shape

This is a Vite React POS app using TypeScript, React Query, Tailwind, shadcn/ui primitives, a Laravel JSON API, and explicit local mock services for demos/tests. Production uses the Laravel API and MySQL; do not add Supabase or another backend architecture unless explicitly requested.

The production topology is documented
in `docs/PRODUCTION_READINESS.md` and `docs/ROADMAP.md`: React at
`https://pos.palsync.net/`, Laravel JSON API at `/api/v1`, and MySQL on a
Hostinger shared Web hosting, with static React assets in `public_html`, Laravel
executed per request for `/api/v1`, and Hostinger MySQL. No persistent Node/PHP
process is required. Mock mode remains demo/test-only and must be explicitly selected.

## Architecture Rules

- UI code must import business data through `src/services/api` only.
- `src/services/api/mockData.ts` is the only mock data source and must not be imported by pages or components.
- Shared domain contracts belong in `src/types`.
- Feature pages should orchestrate state, queries, mutations, and routing. Large rendering sections should live in feature components under that feature folder.
- Keep mock API method names close to eventual REST resources so replacing service bodies with `fetch` calls is straightforward.
- Production mode must fail closed when configuration or API connectivity is
  missing. Never silently fall back from remote API mode to mock data.
- Every backend business query and mutation must be tenant/store scoped from
  authenticated context. Never trust a client-supplied `storeId`.
- Financial/inventory workflows must use database transactions and idempotency
  where retries could duplicate a write.
- Do not commit secrets, tokens, production `.env` files, or customer data.
- For process diagnostics, select only the PID, parent PID, executable name,
  resource counters and elapsed time (for example, `ps -o pid,ppid,comm,nlwp,etime`).
  Never capture full arguments or environments. Filter integration diagnostics
  to known safe fields before output, including errors and tool results.

## Production Workflow

- Read `docs/NEXT_SESSION.md` before continuing production conversion work.
- Follow release gates in `docs/PRODUCTION_CHECKLIST.md` and priorities in `docs/ROADMAP.md`.
- Keep frontend mock mode operational until a domain has passed real-API E2E tests.
- Update `docs/NEXT_SESSION.md` after every production implementation pass.
- Hostinger deployment details belong in `docs/HOSTINGER_DEPLOYMENT.md` and
  `deploy/hostinger-shared/`; do not leave critical deployment steps only in chat.
- Keep Laravel outside `public_html`; only the reviewed API front controller and
  built React files belong in the web root.
- Shared hosting uses `QUEUE_CONNECTION=sync`. Do not introduce a workflow that
  requires a persistent queue worker without changing the hosting architecture.
- Unless the user explicitly says not to deploy, finish verified implementation
  passes by committing the scoped changes, building the Hostinger package,
  deploying the relevant frontend/backend portion, running live health/routing
  checks, documenting the release evidence, and committing that evidence.
- Do not deploy a failing build or test suite. Use maintenance mode only when a
  backend or migration release requires it; static-only frontend releases do not
  require unnecessary Laravel downtime.

## RTL/LTR Rules

- Direction is centralized in `src/i18n/I18nProvider.tsx`.
- Components should rely on inherited `dir` from the provider and use logical Tailwind utilities where possible: `ms`, `me`, `ps`, `pe`, `start`, `end`, `text-start`, `text-end`, `border-s`, `border-e`.
- Avoid new hardcoded `ml`, `mr`, `pl`, `pr`, `left`, `right`, `text-left`, `text-right`, `border-l`, or `border-r` in app-owned components unless the element is intentionally physical.
- Use `rtl:` variants only for icons or animations that truly need mirroring.

## Store Configuration

- Store identity, logo, sidebar text, sidebar colors, and theme colors are part of the `Store` settings contract.
- Settings persist through `api.store.updateStore`; remote mode writes Laravel and explicit mock mode writes the mock service.
- The sidebar should render from store settings with safe fallbacks.

## Verification

- While tests run, continue useful work within the approved scope that does not depend on their results. Keep track of the revision under test and recheck affected workflows after changes.
- Run `npm run build` after architecture or TypeScript changes.
- Run `npm run lint` and `npm test` before declaring a production phase green.
- When `backend/` exists, run `php artisan test` for every backend change.
- When changing RTL-sensitive layout, test Arabic and English locale toggles manually in the running app.
