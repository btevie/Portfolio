# Vendor directory

The addresses behind "Look up their dispute address". The list is yours: keep it in `.data/vendor-directory.json` (git ignores `.data/`), or point `OVERBILL_VENDOR_DIRECTORY` at a file elsewhere. Never commit it, this repository is public. Back it up yourself.

It is a JSON array. `name`, `sourceUrl` (https) and `lastChecked` are required. An entry that does not fit is skipped. The example is fictional.

```json
[
  {
    "name": "Example Energy",
    "aliases": ["Example Energie"],
    "disputeEmail": "billing@example.com",
    "cancelUrl": "https://example.com/cancel",
    "note": "Quote your customer number.",
    "sourceUrl": "https://example.com/contact",
    "lastChecked": "2026-12-22"
  }
]
```

Add only what you read on the vendor's own site. Recheck an entry when its date is old: a wrong address sends someone's dispute to the wrong place.
