# Password Policy

Updated: 2026-07-26.

- Merchant passwords default to a minimum of 6 characters.
- Platform administrators may set the minimum from 6 through 64 at
  `/admin/settings`.
- The policy applies to new tenant owners, new store users, and password
  changes. It does not invalidate or rewrite existing password hashes.
- Laravel is authoritative; frontend `minLength` is only immediate feedback.
- Policy changes are stored in `platform_settings` under `security.password`
  and appended to the platform audit log.
- Login throttling, account suspension, hashed passwords, token revocation,
  staff PIN isolation, and manager approvals remain unchanged.

Deploy migration `2026_07_26_110000_create_platform_settings.php` before using
the control.
