# MPK Backoffice

Internal backoffice for Mizarstvo Pravi Kot: project finances, invoices with AI extraction, and employee work tracking.

## Architecture

- **Next.js 16** (App Router) — UI and all API routes, self-hosted on the VPS behind nginx at `backoffice.mizarstvo-pravikot.si`
- **PostgreSQL 16** (local on the VPS) via **Prisma** — primary data store. The `Transaction` table is the finance ledger (sources `BANK` and `CF`); running balances are always derived, never stored
- **Google Drive** — file archive. Invoice documents are uploaded to the shared Drive; `Merged_finance.xlsx` remains a mirror the app appends new invoice rows to (`sheetSynced` flags rows where that append failed)
- **Claude API** (`claude-opus-5`) — invoice OCR/extraction with structured outputs (`/api/invoice/upload`)
- `/api/export/accountant` generates a clean spreadsheet (Banka / CF / Zaposleni tabs) straight from the database

## Development

```bash
npm install
docker compose up -d   # local Postgres on port 5433
npx prisma db push
npm run import-finance # load the ledger from Merged_finance.xlsx
npm run dev
```

Environment lives in `.env.local` (never committed): `DATABASE_URL`, `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_SHEET_ID`, `GOOGLE_DRIVE_FOLDER_ID`, `ANTHROPIC_API_KEY`, `SESSION_SECRET`.

## Deployment

```bash
npm run deploy
```

Syncs the tree to the VPS (`/opt/mpk-backoffice`), installs, applies the Prisma schema, builds, and restarts the `mpk-backoffice` systemd service (port 3002, proxied by nginx). Unit and nginx config templates are in `deploy/`.

## Data import / re-sync

```bash
npm run import-finance         # reload the Transaction table from Merged_finance.xlsx
npx tsx scripts/import-finance.ts --dry-run
```

Import wipes and reloads the `BANK`/`CF` sources. Row identity (`legacyHash`) replicates the historical sheet-row hash so `TransactionSplit` references keep resolving.
