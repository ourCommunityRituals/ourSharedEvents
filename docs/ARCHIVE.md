# The old `archive/` folder

The `archive/` folder held code and notes from before the current Cloudflare Worker:
the Google Apps Script backend (`archive/gas/`), the Hostinger proxy, the v2 code,
legacy tests, old analysis reports and Postman collections. Nothing in it ran or deployed.

It was taken out of the working tree on 2026-11-28 to make every clone and CI checkout
smaller (about 9.9 MB, 568 files). Nothing was lost: it stays in git history.

## Where it is

The last `main` commit that still has it is
`afbddf2bbd33c17bba54262ec0ed5c619214ce4d`.

## How to get it back

To look at it without changing your branch:

```bash
git show afbddf2bbd33c17bba54262ec0ed5c619214ce4d:archive/README.md
```

To bring the whole folder back into your working tree:

```bash
git checkout afbddf2bbd33c17bba54262ec0ed5c619214ce4d -- archive/
```

To bring back one part, name its path, for example the Apps Script restoration guide:

```bash
git checkout afbddf2bbd33c17bba54262ec0ed5c619214ce4d -- archive/gas/
```

## What went with it

Three scripts that only read files inside `archive/` were removed with it:
`scripts/check-dead-code.js` (it checked `Code.gs`; gate 7 of `npm run ci:all` is now retired),
`scripts/generate-wiring-diagram.js` (`npm run generate:wiring` / `check:wiring`) and
`playwright.staging.config.js` (`npm run test:staging:stable`). None of them ran in CI.
They are in the same commit above.
