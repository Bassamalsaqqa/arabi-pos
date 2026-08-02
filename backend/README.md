# Arabi POS API

Laravel JSON API for the Arabi POS React application.

## Status

The Laravel API implements the current MVP contract for identity, tenant/store
administration, catalog and inventory, POS transactions, cash control,
customers, suppliers, reports, platform billing, and the public online menu.
It is deployed as a same-origin `/api/v1` application on Hostinger shared
hosting. Current release limits and external pilot gates are tracked in
`../docs/PRODUCTION_READINESS.md` and `../docs/PRODUCTION_CHECKLIST.md`.

## Local Setup

Requirements: PHP 8.2+, Composer, and the PHP extensions required by Laravel.

```bash
composer install
copy .env.example .env
php artisan key:generate
php artisan test
php artisan serve
```

The development scaffold uses SQLite by default. Production uses MySQL and
must supply environment values outside Git.

## Production Rules

- All endpoints are under `/api/v1` and return JSON.
- All business data is tenant/store scoped from authenticated context.
- Financial and inventory writes are transactional.
- Production secrets and `.env` files are never committed.
- Supabase is not used.
