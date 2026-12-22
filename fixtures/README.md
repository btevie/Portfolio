# Messy-bill corpus

| Folder | In git | Holds |
|---|---|---|
| `golden/` | yes | Synthetic or anonymized cases only. The gate reads these. |
| `external-raw/` | no (ignored) | Downloaded or your own bills and annotations. Never leaves this machine. |

```
npm run fixtures:ingest   # rewrite golden/ from the generator; convert external-raw/ annotations
npm run test:golden       # the gate, with the scorecard
EXTERNAL=1 npm run test:golden   # also score external-raw/normalized/ (printed, never gating)
```

`external-raw/` layout: `cord/*.json`, `sroie/box/<id>.txt` with `sroie/entities/<id>.txt`. Nothing is downloaded. Images and PDFs without
annotations are listed and skipped: the script does no OCR. Check each dataset's licence yourself before using your copy.

## Case format

See `src/lib/fixtures/schema.ts`. Money is signed integer cents, so a credit memo's lines and total are negative. A case is `verified`
(must be read to the cent) or `needs-review` (known not to be; the gate fails if it starts passing, so it gets promoted). Do not hand-edit
synthetic files: change `src/lib/fixtures/generate.ts` and re-run ingest.

The privacy screen catches IBANs, long account or card numbers, e-mail, phone, postcode and street patterns. It does not recognise names,
so read an anonymized case before adding it.

## What the run assumes

- Text cases go through `extractInvoice`, as a paste does, with SEK as the default currency (no case is billed in it). A field the document
  does not state is not asserted. `ocr` cases start from recognised text: no image is read, so word positions,
  rotation and the OCR engine itself are **not** tested.
- The review step is simulated as confirming every figure as read (blank date: day of entry; blank due date: 30 days later).
  False positives are counted after that step. Before it, the app asks the person to check unsure fields.
- False positive: any non-informational audit finding on a clean control. Quant engines are checked for faults and flags.

A passing checksum does not prove the lines: `ocr-row-drift` reads one wrong line that equals the total, passes as tax-inclusive, and only
the review screen can catch it.

## Parser changes made from the failure report

| Failure | Cause | Change |
|---|---|---|
| `carry-de-uebertrag`: "Übertrag" added as two charges | `\b` never matches before "Ü", so the page-carry rule missed it | `extraction/carry-forward.ts` |
| `ocr-table-bars`: nothing read from a table with borders | `pdfLinesToText` kept the outer bars and the rows were lost | `extraction/pdf-layout.ts` |

No threshold was changed.

Third change: `monthly-nl-*` read in the default currency because `\b` after "B.V." never matches, so the Dutch-bill inference in
`extraction/parsers.ts` missed company names. (Vendor, date and currency checks were added after the first run.)

## Scorecard (2026-12-22, 35 synthetic cases)

| Measure | Before | After |
|---|---|---|
| Exact total | 91.4% | 94.3% |
| Exact total and checksum passes | 88.6% | 94.3% |
| Signed line accuracy | 88.8% | 93.6% |
| Vendor, date and currency | 85.7% | 96.9% |
| False positives, 22 clean controls | 0% | 0% |

These are synthetic cases written by the same project that wrote the reader. They guard against regressions; they do not measure accuracy on real bills.
