<?php

// Check the server's default on a fresh connection before Laravel establishes
// its own REPEATABLE READ session for each test group.
$socket = getenv('DB_SOCKET');
$hosted = getenv('GITHUB_ACTIONS') === 'true';
if (!$hosted && (!$socket || $socket !== dirname(getcwd(), 2).'/mysql.sock')) {
    throw new RuntimeException('Expected a private MySQL socket.');
}
$connection = $hosted ? 'host=127.0.0.1;port=3306' : "unix_socket=$socket";
$db = new PDO("mysql:$connection;dbname=arabi_pos_test", 'root', getenv('DB_PASSWORD'));
[$version, $global, $session, $path, $data, $offline, $port] = $db->query(
    'SELECT VERSION(), @@global.transaction_isolation, @@session.transaction_isolation,
            @@socket, @@datadir, @@skip_networking, @@port'
)->fetch(PDO::FETCH_NUM);
if (!str_starts_with($version, '8.4.') || $global !== 'READ-COMMITTED' || $session !== $global) {
    throw new RuntimeException('Expected MySQL 8.4 with READ-COMMITTED isolation.');
}
if (!$hosted && ($path !== $socket || $data !== dirname($socket).'/data/' || !$offline || $port != 0 ||
    $db->query("SELECT COUNT(*) FROM information_schema.plugins WHERE plugin_name='mysqlx' AND plugin_status='ACTIVE'")->fetchColumn())) {
    throw new RuntimeException('Unexpected local MySQL server or network listener.');
}
echo "MySQL $version default $global verified.\n";
