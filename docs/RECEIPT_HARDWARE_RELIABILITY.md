# Receipt And Hardware Reliability

## Supported C3 Browser Contract

The POS uses standards-based browser printing and keyboard-wedge barcode input.
It does not send raw ESC/POS commands or claim direct USB, serial, Bluetooth, or
cash-drawer control.

Implemented receipt controls:

- enable or suppress the post-sale receipt preview;
- optionally open the browser print dialog after a completed sale;
- choose 80 mm or 58 mm preview width;
- include or hide logo, address, phone, tax number, and cashier name;
- configure the footer note;
- require a structured reason before every historical receipt reprint;
- write `receipt.reprinted` to the store-scoped business audit log before print;
- reject an `other` reason without a note and limit a request to three copies.

Browser auto-print still opens the browser/OS print dialog. Silent printing is
not available in ordinary browsers and must not be represented as available.

## Cashier Shortcuts

| Key | Action |
| --- | --- |
| `F2` | Focus product/barcode search |
| `F4` | Open held tickets |
| `F8` | Complete a valid sale |
| `Escape` | Clear search when focus is outside an editor |

Global shortcuts never run from inputs, text areas, selects, or editable
content. Checkout remains subject to cash-session, tender, customer, discount,
and permission guards.

## Scanner Diagnostics

The scanner dialog accepts alphanumeric SKU/barcode values, normalizes pasted
Arabic-Indic and Persian digits, and measures keystroke cadence. A sustained
rapid burst is labeled scanner-like input. This is a diagnostic hint, not device
identity or certification. Normal manual entry remains valid.

Recommended scanner configuration:

- keyboard/HID wedge mode;
- same keyboard layout used during provisioning;
- `Enter` suffix enabled;
- no prefix unless explicitly included in catalog barcodes;
- Code 128 and the retail symbologies required by the client catalog.

## Supported Hardware Matrix

| Device class | Software contract | Current release state |
| --- | --- | --- |
| 80 mm thermal printer | Browser/OS printer driver | Software ready; physical model pending |
| 58 mm thermal printer | Browser/OS printer driver | Software ready; physical model pending |
| USB keyboard-wedge scanner | HID keystrokes plus Enter suffix | Software ready; physical model pending |
| Network printer | Installed OS/browser print destination | Software ready; physical model pending |
| Cash drawer via printer | Printer-driver cash-drawer pulse | Not controlled by the web app; physical validation required |
| Camera scanner | None | Not supported in C3 |
| Raw ESC/POS/WebUSB/WebSerial | None | Not supported on shared-hosting browser MVP |

## Physical Acceptance Procedure

For every intended printer/scanner/tablet combination:

1. Record model, firmware, driver, browser, OS, connection, paper width, DPI,
   scale, margins, and date.
2. Print Arabic RTL and English LTR sale, split-payment, refund, and debt/store
   credit receipts. Confirm Western digits, totals, wrapping, logo, and cuts.
3. Trigger auto-print and confirm it never skips the completed-sale receipt.
4. Reprint from Orders, select a reason, and verify the audit write precedes the
   print dialog.
5. Scan at least 100 known labels across short/long and numeric/alphanumeric
   codes. Record misses, substitutions, duplicate adds, and average scan time.
6. Confirm manual typing still works and pasted Arabic/Persian digits normalize.
7. Validate the cash drawer through the selected printer driver. The app does
   not directly pulse the drawer.
8. Repeat after any printer driver, browser, OS, or firmware update.

A combination is supported only after 100% financial receipt accuracy, no
wrong-product scans, and a documented operator sign-off. Hardware that has not
passed this procedure remains unverified even when the browser reports printing
available.
