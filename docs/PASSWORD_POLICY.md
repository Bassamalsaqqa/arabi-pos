# Merchant passwords

Platform administrators set the minimum at `/admin/settings`. [Laravel](../backend/app/Support/PasswordPolicy.php) enforces 6–64 characters as the range for this setting. The default minimum is 6. The rule applies to new tenant owners, staff and password changes. Existing passwords keep working.

Changes update `platform_settings` under `security.password` and create a platform audit event. Staff PINs and manager approvals are separate. Replace setup credentials before using client data.
