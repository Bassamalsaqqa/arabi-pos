# Dependency maintenance

Install the committed locks with `npm ci` and `composer install` in `backend/`. Production uses `composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction` and `composer check-platform-reqs --no-dev` on the host.

Keep changes small. Review affected packages, their vendor notices, runtime requirements and lockfile diffs. Avoid forced major upgrades. Document any accepted exception, owner and review date. Repeat the [release checks](NEXT_SESSION.md) and verify both [packaged sites](HOSTINGER_DEPLOYMENT.md) after a refresh.

The August 2026 dependency review and hosted MySQL run `30739467844` apply only to that revision. Current results belong in the [checklist](PRODUCTION_CHECKLIST.md). Hosted workflows remain manual.
