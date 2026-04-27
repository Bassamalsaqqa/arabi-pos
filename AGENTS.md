# AGENTS.md

## Project Shape

This is a Vite React POS app using TypeScript, React Query, Tailwind, shadcn/ui primitives, and local mock API services. The app currently stays frontend-only: do not add Supabase and do not connect to a real backend until explicitly requested.

## Architecture Rules

- UI code must import business data through `src/services/api` only.
- `src/services/api/mockData.ts` is the only mock data source and must not be imported by pages or components.
- Shared domain contracts belong in `src/types`.
- Feature pages should orchestrate state, queries, mutations, and routing. Large rendering sections should live in feature components under that feature folder.
- Keep mock API method names close to eventual REST resources so replacing service bodies with `fetch` calls is straightforward.

## RTL/LTR Rules

- Direction is centralized in `src/i18n/I18nProvider.tsx`.
- Components should rely on inherited `dir` from the provider and use logical Tailwind utilities where possible: `ms`, `me`, `ps`, `pe`, `start`, `end`, `text-start`, `text-end`, `border-s`, `border-e`.
- Avoid new hardcoded `ml`, `mr`, `pl`, `pr`, `left`, `right`, `text-left`, `text-right`, `border-l`, or `border-r` in app-owned components unless the element is intentionally physical.
- Use `rtl:` variants only for icons or animations that truly need mirroring.

## Store Configuration

- Store identity, logo, sidebar text, sidebar colors, and theme colors are part of the `Store` settings contract.
- Settings should persist through `api.store.updateStore` while the app remains mock-backed.
- The sidebar should render from store settings with safe fallbacks.

## Verification

- Run `npm run build` after architecture or TypeScript changes.
- When changing RTL-sensitive layout, test Arabic and English locale toggles manually in the running app.
