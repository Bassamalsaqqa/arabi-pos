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

The producer removes MariaDB 11.8's client-only sandbox preamble before
compression. That directive is not database content and older supported restore
clients such as MariaDB 10.4 reject it before reading the first SQL statement.
Regression coverage emits the real directive, including trailing whitespace,
and proves it is absent from imported SQL.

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

Provision an empty disposable database with a dedicated restore-only user and a
separate application directory. Copy `restore.env.example` to a mode-600 file
outside the application and set both the production identifiers and disposable
targets. The required confirmation phrase is intentional.

Run the guarded restore command from the private recovery-tools directory:

```bash
./restore-encrypted-backup.sh \
  /secure/arabi-pos_TIMESTAMP.tar.gz.enc \
  /secure/backup.key \
  /secure/restore.env
```

The command refuses the production database, production application tree,
non-empty target database, non-empty target directory, weak file permissions,
invalid archive paths, bad checksums, bad encryption, and malformed revision
metadata. It imports through a temporary mode-600 MySQL option file. The backed-
up production `.env` is deliberately renamed to `.env.production-reference` so
Laravel cannot accidentally boot against production. Successful completion
writes `RESTORE_EVIDENCE.txt` with archive hash, timestamps, database and exact
source revision.

After the guarded restore:

1. Check `RESTORE_EVIDENCE.txt`; deploy the exact recorded Git revision.
2. Create a new `.env` with only disposable database, URL and service settings.
   Never rename or execute `.env.production-reference`.
3. Run `composer install --no-dev`, rebuild Laravel caches, call health, and run
   read-only tenant/catalog/report checks plus a disposable acceptance sale.
4. Record restore duration, operator, smoke results and cleanup in the private
   operations log. Destroy the disposable database/files securely afterward.

Never use a production database name/user for a drill. Never run schema
rollback commands against production. For real recovery, place the app in
maintenance mode, restore the verified database and matching source revision,
run smoke tests, then reopen access.

## Remaining Operator Evidence

The scripts, automated encryption round-trip, guarded empty-target import,
production-target refusal and evidence generation are implemented. The
production gate remains blocked until an independent destination is configured,
a daily run is observed, alert delivery is proven, and the isolated restore
drill above is completed with a real off-site archive. Do not commit destination
credentials, private keys, encryption keys, production `.env`, or backup
archives.

### 2026-08-16 Drill Checkpoint

A real encrypted Hostinger archive was created and transferred to the operator
workstation. Its ciphertext checksum, decryption, both inner checksums, SQL gzip
and runtime tar passed verification. The first isolated XAMPP MariaDB 10.4
import correctly exposed the MariaDB 11.8 sandbox-preamble incompatibility
before any table was imported. Source commit `0631235` fixes the producer and
passes 80 frontend tests, 8 operational tests (including all 4 backup/restore
tests), and zero-warning lint. The actual downloaded payload was filtered with
the same expression, re-encrypted, and passed full integrity verification.

The local restore target database remains empty. Execution-tool quota prevented
the final disposable-directory cleanup/restore command and prevented deployment
of `0631235`; therefore this is diagnostic evidence, not a passed real-restore
gate. Resume by deploying the recovery script and revision marker, generating a
fresh archive from that deployed script, then completing the guarded restore and
smoke checks. Do not use the locally repacked archive as scheduled-backup proof.
