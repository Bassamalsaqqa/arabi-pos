-- Private operator only, on an authorized isolated copy of the selected MySQL/MariaDB schema.
-- Aggregate reference counts overlap. Include inactive and soft-deleted rows throughout.
SELECT UTC_TIMESTAMP() AS measured_utc, SUM(data_length + index_length) AS estimated_database_bytes
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE';

SELECT COUNT(*) AS product_photos,
       COUNT(CASE WHEN active = 0 OR deleted_at IS NOT NULL THEN 1 END) AS archived_photos,
       COUNT(CASE WHEN menu_visible = 1 THEN 1 END) AS menu_flagged_photos,
       COUNT(CASE WHEN image_url LIKE '/showcase/%' THEN 1 END) AS bundled_photo_paths
FROM products WHERE NULLIF(TRIM(image_url), '') IS NOT NULL;

SELECT COUNT(NULLIF(TRIM(s.logo_url), '')) AS store_logos,
       COUNT(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(s.settings, '$.sidebar.logoUrl')), 'null'), '')) AS sidebar_logos,
       COUNT(CASE WHEN m.enabled = 1 THEN NULLIF(TRIM(s.logo_url), '') END) AS enabled_menu_logos
FROM stores s LEFT JOIN store_online_menus m ON m.store_id = s.id;

-- Retain historical references even when the corresponding store now has a different or empty logo.
SELECT COUNT(r.logo) AS receipt_logos,
       COUNT(CASE WHEN HEX(r.logo) <> HEX(COALESCE(s.logo_url, '')) THEN r.logo END) AS receipts_with_previous_logo,
       COUNT(CASE WHEN r.legacy = 1 THEN 1 END) AS receipts_without_snapshot
FROM (
    SELECT store_id, seller_snapshot IS NULL AS legacy,
           NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(seller_snapshot, '$.logoUrl')), 'null'), '') AS logo
    FROM orders
) r LEFT JOIN stores s ON s.id = r.store_id;
