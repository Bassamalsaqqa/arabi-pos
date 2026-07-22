# Optional Hostinger VPS Deployment

The active MVP target is Hostinger shared Web hosting. Follow
`docs/HOSTINGER_DEPLOYMENT.md` unless the hosting plan is deliberately upgraded
to a VPS.

The existing optional VPS assets remain under `deploy/hostinger/` and provide
Nginx same-origin routing, immutable release directories, systemd queue and
scheduler services, backups, restore, rollback, and smoke tests. They require a
provisioned Linux VPS and are not compatible with shared hosting.

Before adopting this path, re-audit the scripts against the selected Ubuntu,
PHP, MySQL, and Hostinger VPS environment and restore the VPS deployment
workflow intentionally. The current GitHub deployment workflow builds a shared
hosting artifact and does not execute these scripts.
