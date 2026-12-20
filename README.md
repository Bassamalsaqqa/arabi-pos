# عربي · Arabi POS

نقطة بيع وإدارة مخزون بالعربية والإنجليزية. افتح الصندوق، بع نقدًا أو بالبطاقة أو على الحساب، وراجع المبيعات والمخزون قبل إغلاق الوردية.

[دليل الكاشير](docs/PILOT_RUNBOOK.md) · [تجربة المحل](docs/UI_BILINGUAL_ACCEPTANCE.md) · [جاهزية التشغيل](docs/PRODUCTION_CHECKLIST.md)

## Run locally

Use Node 24, Composer and PHP 8.2+ with mbstring and PDO SQLite. [Start the Laravel API and Vite](docs/LOCAL_DEVELOPMENT.md) for the [till](http://localhost:8080/login), [platform](http://localhost:8080/admin/login) and public menu. The root `.env.example` selects the separate mock demo.

## Work on the app

- [Project rules](AGENTS.md) cover React, TypeScript, TanStack Query, Tailwind and shadcn/ui. Access business data through `src/services/api`. Keep contracts in `src/types` and direction in `src/i18n/I18nProvider.tsx`.
- [Verification](docs/NEXT_SESSION.md) covers the local checks. The [hosting guide](docs/HOSTINGER_DEPLOYMENT.md) covers both sites and their shared Laravel API.
- [Operating limits](docs/PRODUCTION_READINESS.md) and the [documentation index](docs/README.md) cover trading, release and pilot decisions.
