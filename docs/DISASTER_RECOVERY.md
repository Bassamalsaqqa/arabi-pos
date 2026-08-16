# Disaster Recovery

Updated: 2026-08-16.

This runbook covers the Hostinger shared-host topology. A backup is not accepted
until it is encrypted, copied to an independent account/provider, checksum-
verified there, and successfully decrypted during an isolated restore drill.

## Backup Contents

`deploy/hostinger-shared/backup-encrypted.sh` creates one AES-256-CBC/PBKDF2
archive containing:

- a transactional MySQL dump with routines, triggers and binary-safe values;
- Laravel `.env` and private `storage/app` files;
- inner SHA-256 checksums and creation metadata;
- the exact 40-character source revision from deployed `REVISION`.

The encrypted archive has an outer SHA-256 checksum. Database credentials are
written only to a mode-600 temporary MySQL option file and are not passed in
process arguments. A lock prevents overlapping runs. Local and remote retention
run only after successful creation and, when configured, verified upload.

## One-Time Setup

Install package `recovery-tools/` at:

```text
~/domains/palsync.net/arabi-pos/recovery-tools
```

Create `~/.config/arabi-pos/backup.env` from `backup.env.example`, then create a
random encryption secret of at least 32 bytes:

```bash
mkdir -p ~/.config/arabi-pos
chmod 700 ~/.config/arabi-pos
openssl rand -base64 48 > ~/.config/arabi-pos/backup.key
chmod 600 ~/.config/arabi-pos/backup.key ~/.config/arabi-pos/backup.env
```

Configure an independent SSH/SFTP account and key. The off-site account must
not share Hostinger credentials or filesystem. Pre-approve its host key in
`~/.ssh/known_hosts`; the script deliberately uses strict host-key checking.
Keep `BACKUP_ALLOW_LOCAL_ONLY=false` in production.

Test manually:

```bash
ARABI_POS_BACKUP_ENV="$HOME/.config/arabi-pos/backup.env" \
  "$HOME/domains/palsync.net/arabi-pos/recovery-tools/backup-encrypted.sh"
```

Configure one daily hPanel cron entry after the manual run and off-site checksum
both pass. Redirect output to a private log and alert on nonzero exit; never
discard failures silently.

## Integrity Check

Download one `.tar.gz.enc` file and its `.sha256` sidecar from the off-site
provider to an isolated machine. Keep the encryption key in a separate secret
store, then run:

```bash
./verify-encrypted-backup.sh arabi-pos_TIMESTAMP.tar.gz.enc /secure/backup.key
```

This verifies the downloaded ciphertext, decrypts it to a temporary directory,
verifies both payload checksums, and tests the SQL gzip/runtime tar structures.
It does not modify a database.

## Isolated Restore Drill

1. Provision a disposable database and application directory outside production.
2. Verify and decrypt the selected archive. Extract `payload.tar.gz`, then
   verify `payload.sha256` again.
3. Check `backup-info.txt`; deploy the exact recorded Git revision.
4. Restore `runtime.tar.gz` into the disposable backend. Replace database host,
   database name, credentials and URL in the restored `.env`; never point the
   drill at production.
5. Import `database.sql.gz` using a temporary mode-600 MySQL option file.
6. Run `composer install --no-dev`, rebuild Laravel caches, call health, and run
   read-only tenant/catalog/report checks plus a disposable acceptance sale.
7. Record archive timestamp, revision, restore duration, operator and result in
   the private operations log. Destroy the disposable data securely afterward.

Never use a production database name/user for a drill. Never run schema
rollback commands against production. For real recovery, place the app in
maintenance mode, restore the verified database and matching source revision,
run smoke tests, then reopen access.

## Remaining Operator Evidence

The scripts and automated encryption round-trip are implemented. The production
gate remains blocked until an independent destination is configured, a daily
run is observed, alert delivery is proven, and the isolated restore drill above
is completed. Do not commit destination credentials, private keys, encryption
keys, production `.env`, or backup archives.
