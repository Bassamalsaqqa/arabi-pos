# Disaster recovery

See [current gates and evidence](PRODUCTION_CHECKLIST.md). **Name an independent operator** to check daily arrivals, handle missed or failed jobs and prove recovery without Hostinger access. Cron cannot verify access to the key and matching release.

## Back up daily and before each release

Install the complete package at `~/domains/palsync.net/arabi-pos/recovery-tools` including `backup-checks.sh`. From there, initialize once with a fresh key (at least 32 random bytes). Never overwrite an existing key.

```bash
(
  set -eC
  umask 077
  install -d -m 700 ~/.config/arabi-pos
  cat backup.env.example > ~/.config/arabi-pos/backup.env
  openssl rand -base64 48 > ~/.config/arabi-pos/backup.key
)
```

- Set database and destination in `backup.env`. Shell-quote credentials. Keep configs and keys mode 600 outside web roots and Git. Escrow keys separately from archives. The scripts use temporary mode-600 MySQL option files. Never put passwords in arguments or logs.
- Keep `BACKUP_ALLOW_LOCAL_ONLY=false`. Use independent credentials and storage, dedicated SSH key, verified host key pinned in `known_hosts`, SCP and remote shell access. Review both dedicated paths first. After remote SHA-256 verification the script **prunes matching archives and sidecars locally and remotely** using `-mtime +14` by default. Preserve rollback copies separately.
- Run `~/domains/palsync.net/arabi-pos/recovery-tools/backup-encrypted.sh` manually. After off-site verification schedule it daily in hPanel, log privately and prove failure alert delivery. Also confirm provider backup schedule and retention.

Track growth privately at each release. With backups idle, run `php -n storage-report.php /absolute/backend/storage/app /absolute/private-backups`. Compare bytes, filesystem space, private archive pairs and separate hosting quotas. Pair counts do not prove recoverability. Run `storage-report.sql` against the restored copy for database size and current, archived and historical image references. Keep referenced assets, including older logos. External images remain with their hosts.

Before migration, pause writes and back up the active database under the **old** backend `REVISION`. Record its full SHA and archive hash independently.

The job prevents overlap and encrypts a transactional dump (routines, triggers, binary data), `.env`, `storage/app`, checksums, UTC time and revision with AES-256-CBC/PBKDF2. It strips MariaDB 11.8’s sandbox preamble for 10.4 clients. Use a fresh original archive for proof, never a repack.

## Prove recovery in isolation

Fetch the archive and adjacent `.sha256` from independent storage. Use a scheduled run for automation evidence. Copy `restore.env.example` to `/secure/restore.env` outside the app (600). Set actual production identifiers, an empty separate directory tree, an existing empty disposable database and restore-only user without production access. Keep `RESTORE_CONFIRMATION=REPLACE_EMPTY_DISPOSABLE_TARGET`.

```bash
archive=/secure/arabi-pos_TIMESTAMP.tar.gz.enc
./verify-encrypted-backup.sh "$archive" /secure/backup.key &&
  ./restore-encrypted-backup.sh "$archive" /secure/backup.key /secure/restore.env
```

1. Verification checks ciphertext, decryption, inner hashes, archive paths and required tables without database access. Restore checks source metadata, target isolation and imported table count. Compare `RESTORE_EVIDENCE.txt` against the independent archive hash, timestamps and pinned 40-character revision.
2. Install that exact source. Never activate `.env.production-reference`. Create a fresh disposable `.env` for database, URL and services. Run `composer install --no-dev`, rebuild caches, check migrations, health, tenant isolation, catalog and reports, then make a disposable sale.
3. Save evidence privately with operator, schedule and alert receipts, duration and smoke results. Securely remove drill data and log cleanup. Record only sanitized references in the checklist.

## Emergency

Stop writers, enter maintenance and preserve incident state. Follow [coordinated recovery](HOSTINGER_DEPLOYMENT.md#recovery). Reconcile intervening writes before replacing data. Restore the verified pre-change database and matching release together after schema changes. Never use the drill script or schema rollback on production. Verify balances and smoke tests before reopening. Rehearse rollback separately.
