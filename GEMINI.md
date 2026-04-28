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

## Workflow
- **Research:** Always check `src/types/index.ts` for data models before implementing new features.
- **Validation:** Run `npm run lint` and `npm run test` after significant changes.
- **Consistency:** Follow the naming conventions used in existing features (e.g., `FeaturePage.tsx`, `components/`, `hooks/`, `utils/`).

## Tech Stack Specifics
- **Date Handling:** Use `date-fns` for date formatting and manipulation.
- **Forms:** Use `react-hook-form` with `zod` for validation.
- **Icons:** Use `lucide-react`.
