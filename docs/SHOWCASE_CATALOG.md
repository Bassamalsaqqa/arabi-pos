# Showcase Catalog

## Purpose

The production showcase catalog demonstrates a realistic Palestinian fast-service workflow without filling the POS with unnecessary demo records. It is scoped to company `test`, store `main`, and is installed by an idempotent Artisan command.

## Included Menu

- Palestinian Favorites / أكلات فلسطينية: Musakhan Roll / مسخن رول
- Sandwiches / سندويشات: Falafel Sandwich / سندويشة فلافل; Jerusalem Kaak with Halloumi / كعك القدس بالحلوم
- Pizza / بيتزا: Jerusalem Vegetable Pizza / بيتزا خضار القدس
- Drinks / مشروبات: Fresh Lemon and Mint / ليمون ونعنع طازج; Arabic Coffee / قهوة عربية; Mineral Water / مياه معدنية
- Modifiers: Size / الحجم and Palestinian Extras / إضافات

Prices and costs are plausible ILS showcase defaults, not accounting guidance. Prepared items do not track finished-goods stock. Mineral water demonstrates tracked retail inventory. Product records include stable SKUs, bilingual descriptions, images, and modifier links.

## Safety And Reruns

```bash
php artisan app:seed-showcase-store test main --force
```

The command refuses production execution without `--force`, fails closed if the exact company/store target is missing, updates showcase records by stable English category/group names and product SKUs, restores matching archived records, and does not delete or overwrite unrelated catalog records. It must be run after migration `2026_08_01_090000_add_bilingual_catalog_content`.

Production installation was verified on 2026-08-01 for `test/main`. The second branch remained isolated with no showcase SKUs.

## Assets And Identity

- Product media uses stable paths under `public/showcase/`.
- `public/favicon.svg`, `public/app-icon.svg`, and `public/site.webmanifest` provide browser and installable-app identity.
- The icon uses a neutral register mark with Palestinian red, green, black, and white. It is app identity, not a replacement for a client store logo.

## Bilingual Contract

Categories and modifier groups/options support optional `nameAr`. Products support optional `nameAr`, `description`, and `descriptionAr`. English `name` remains required for API compatibility. Arabic UI uses Arabic content when present and falls back to English; English UI does the inverse for descriptions.
