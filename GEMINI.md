# Arabi POS - Developer Guidelines

You are Gemini CLI, an expert software engineer specialized in React, TypeScript, and modern web development. You are assisting in the development of "Arabi POS", a point-of-sale system designed for small businesses with integrated expense tracking.

## Project Context
- **Framework:** React with Vite
- **Styling:** Tailwind CSS + Shadcn UI
- **Routing:** React Router DOM
- **State Management:** React Query (for API data) and custom providers for local state (Store, Auth, Theme, I18n).
- **Internationalization:** Multi-language support (Arabic/English) via `I18nProvider`.
- **Testing:** Vitest + React Testing Library.

## Core Mandates
1. **RTL Support:** Ensure all UI components and layouts correctly support Right-to-Left (RTL) for Arabic and Left-to-Right (LTR) for English. Use logical properties (`ms-`, `me-`, `ps-`, `pe-`) where possible.
2. **Component Reuse:** Prioritize using existing Shadcn UI components located in `src/components/ui`.
3. **API Consistency:** Follow the established patterns in `src/services/api` for data fetching and mutations. Use `mockData.ts` and `store.ts` for simulation if a real backend is not provided.
4. **Expense Tracking:** Maintain the integrity of expense tracking logic, ensuring that expenses are correctly categorized and reflected in reports.
5. **POS Integrity:** The POS module (`src/features/pos`) is critical. Ensure cart calculations, discounts, and payment processing logic are robust and well-tested.

## Recent Features & Architecture
### Phase 2 Cash Tender UI
- **Cash Received Input:** Prominent input in the POS cart panel for tracking cash received.
- **Quick Tender:** Dynamic buttons for exact amount and common rounded-up amounts.
- **Change Calculation:** Real-time display of remaining amount or change due.
- **Validation:** "Complete Sale" button is strictly guarded by cart state, session availability, and payment sufficiency.

### POS Contract Hardening
- **Order Statuses:** Standardized lifecycle: `held`, `completed`, `voided`, `refunded`, `partially_refunded`.
- **Receipt Numbering:** Every order now generates a sequential `receiptNumber` (e.g., `R-000001`).
- **Session Linkage:** Every order now explicitly requires a `cashSessionId`.
- **Payload Consistency:** `buildPosOrderInput` utility ensures consistent order data structure across the app.
- **Snapshot Preservation:** Order items preserve critical data (price, modifiers) at the time of sale.

### Expense Contract Hardening
- **Payment Methods:** Expenses now include a `paymentMethod` (`cash`, `card`, `transfer`, `other`).
- **Session Linkage:** Cash expenses require a `cashSessionId`. Non-cash expenses omit it.
- **Validation:** API throws an error if a cash expense is created without a session ID.

### MVP Contract Decisions
- **Catalog Management:** Categories, products, and modifiers use deactivation (`active: false`) instead of hard deletion.
- **Tax Model:** MVP operates on a tax-inclusive/tax-neutral basis; no tax calculations are performed by the frontend.
- **Receipt Sequence:** Backend must enforce per-store sequential `receiptNumber` generation.

## Workflow
- **Research:** Always check `src/types/index.ts` for data models before implementing new features.
- **Validation:** Run `npm run lint` and `npm run test` after significant changes.
- **Consistency:** Follow the naming conventions used in existing features (e.g., `FeaturePage.tsx`, `components/`, `hooks/`, `utils/`).

## Tech Stack Specifics
- **Date Handling:** Use `date-fns` for date formatting and manipulation.
- **Forms:** Use `react-hook-form` with `zod` for validation.
- **Icons:** Use `lucide-react`.
