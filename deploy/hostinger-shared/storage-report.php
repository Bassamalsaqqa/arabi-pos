<?php

declare(strict_types=1);

// Private CLI inventory only. Never bootstrap the app, read file contents or follow a URL.
if (PHP_SAPI !== 'cli') {
    exit(1);
}
if ($argc !== 3) {
    fwrite(STDERR, "Usage: php storage-report.php /absolute/backend/storage/app /absolute/private-backups\n");
    exit(1);
}

set_error_handler(static function (): never {
    throw new RuntimeException;
});

try {
    [, $storage, $backups] = $argv;
    foreach ([$storage, $backups] as $root) {
        if (!str_starts_with($root, '/') || $root === '/' || realpath($root) !== $root || !is_dir($root)) {
            throw new RuntimeException;
        }
    }
    if ((fileperms($backups) & 0077) || file_exists($backups.'/.backup.lock')) {
        throw new RuntimeException;
    }

    $files = $bytes = $skipped = 0;
    $entries = new RecursiveDirectoryIterator($storage, FilesystemIterator::SKIP_DOTS);
    foreach (new RecursiveIteratorIterator($entries) as $entry) {
        if ($entry->isLink() || !$entry->isFile()) {
            $skipped++;
            continue;
        }
        $files++;
        $bytes += $entry->getSize();
    }

    // Count completed-looking pairs only. The existing verifier checks their contents.
    $archives = $archiveBytes = $pairs = $unsafe = 0;
    $latest = null;
    foreach (new FilesystemIterator($backups) as $entry) {
        if (!preg_match('/^arabi-pos_(\d{8}T\d{6}Z)\.tar\.gz\.enc$/D', $entry->getFilename(), $match)) {
            continue;
        }
        if ($entry->isLink() || !$entry->isFile()) {
            $unsafe++;
            continue;
        }
        $archives++;
        $archiveBytes += $entry->getSize();
        $date = DateTimeImmutable::createFromFormat('!Ymd\THis\Z', $match[1], new DateTimeZone('UTC'));
        if (!$date || $date->format('Ymd\THis\Z') !== $match[1]) {
            continue;
        }
        $sidecar = new SplFileInfo($entry->getPathname().'.sha256');
        if (!$entry->getSize() || $sidecar->isLink() || !$sidecar->isFile() || !$sidecar->getSize()
            || (($entry->getPerms() | $sidecar->getPerms()) & 0077)) {
            continue;
        }
        $pairs++;
        $latest = max($latest, $match[1]);
    }

    echo json_encode([
        'measured_utc' => gmdate('Ymd\THis\Z'),
        'storage_app_files' => $files, 'storage_app_bytes' => $bytes, 'storage_skipped' => $skipped,
        'storage_fs_free_bytes' => disk_free_space($storage), 'backup_fs_free_bytes' => disk_free_space($backups),
        'archive_files' => $archives, 'archive_bytes' => $archiveBytes, 'archive_nonregular' => $unsafe,
        'private_pairs' => $pairs, 'latest_pair_utc' => $latest,
    ], JSON_THROW_ON_ERROR)."\n";
} catch (Throwable) {
    fwrite(STDERR, "Inventory unavailable. Check canonical paths, access, private backup permissions and backup activity.\n");
    exit(1);
}
