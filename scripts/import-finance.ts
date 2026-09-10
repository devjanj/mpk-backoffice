/**
 * One-time (re-runnable) import of Merged_finance.xlsx from Google Drive into
 * the Postgres Transaction table. Parsing and row hashing replicate the old
 * live sheet parser exactly, so existing TransactionSplit rows keep resolving.
 *
 * Usage: npx tsx scripts/import-finance.ts [--dry-run]
 * Wipes and reloads the BANK and CF sources on every run.
 */
import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })
dotenv.config({ path: '.env' })

import crypto from 'crypto'
import * as xlsx from 'xlsx'
import { PrismaClient } from '@prisma/client'

const DRY_RUN = process.argv.includes('--dry-run')
const prisma = new PrismaClient()

function hashRow(dateStr: string, description: string, incomeRaw: string, outcomeRaw: string) {
    return crypto.createHash('sha256').update(`${dateStr}-${description}-${incomeRaw}-${outcomeRaw}`).digest('hex')
}

function parseDdMmYyyy(dateStr: string): Date | null {
    const parts = String(dateStr || '').trim().split('.')
    if (parts.length !== 3) return null
    const d = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]))
    return isNaN(d.valueOf()) ? null : d
}

function parseEuropeanNumber(str: string): number {
    if (!str) return 0
    let cleaned = str.replace(/[^0-9.,-]/g, '')
    const lastComma = cleaned.lastIndexOf(',')
    const lastDot = cleaned.lastIndexOf('.')
    if (lastComma > lastDot) cleaned = cleaned.replace(/\./g, '').replace(',', '.')
    else if (lastDot > lastComma) cleaned = cleaned.replace(/,/g, '')
    else if (lastComma !== -1 && lastDot === -1) cleaned = cleaned.replace(',', '.')
    return parseFloat(cleaned) || 0
}

type ImportRow = {
    source: string
    sortIndex: number
    dateStr: string
    date: Date | null
    monthLabel: string
    projectNumber: string
    description: string
    income: number | null
    outcome: number | null
    incomeRaw: string
    outcomeRaw: string
    fileLink: string
    notes: string
    legacyHash: string
}

function toAmounts(incomeRaw: string, outcomeRaw: string) {
    const inc = parseEuropeanNumber(incomeRaw)
    const out = parseEuropeanNumber(outcomeRaw)
    return {
        income: incomeRaw.trim() !== '' && inc !== 0 ? inc : null,
        outcome: outcomeRaw.trim() !== '' && out !== 0 ? Math.abs(out) : null,
    }
}

// Old parser seeded the running balance from the first row's stored balance cell.
// If that differs from the row's own income-outcome, materialize the difference
// as a visible opening-balance row so derived balances stay identical.
function openingBalanceRow(source: string, firstRow: ImportRow | undefined, storedBalanceRaw: string): ImportRow | null {
    if (!firstRow || !storedBalanceRaw.trim() || storedBalanceRaw.includes('[object')) return null
    const stored = parseEuropeanNumber(storedBalanceRaw)
    if (isNaN(stored)) return null
    const own = (firstRow.income || 0) - Math.abs(firstRow.outcome || 0)
    const diff = stored - own
    if (Math.abs(diff) < 0.005) return null
    const incomeRaw = diff > 0 ? String(diff) : ''
    const outcomeRaw = diff < 0 ? String(Math.abs(diff)) : ''
    console.log(`  [${source}] materializing opening balance adjustment of ${diff.toFixed(2)}`)
    return {
        source,
        sortIndex: 0,
        dateStr: firstRow.dateStr,
        date: firstRow.date,
        monthLabel: firstRow.monthLabel,
        projectNumber: '',
        description: 'Otvoritvena bilanca (opening balance)',
        income: diff > 0 ? diff : null,
        outcome: diff < 0 ? Math.abs(diff) : null,
        incomeRaw,
        outcomeRaw,
        fileLink: '',
        notes: 'Auto-generated during import to match the sheet\'s starting balance',
        legacyHash: hashRow(firstRow.dateStr, 'Otvoritvena bilanca (opening balance)', incomeRaw, outcomeRaw),
    }
}

async function main() {
    const { driveClient } = await import('../src/lib/google')

    let spreadsheetId = process.env.GOOGLE_SHEET_ID || null
    if (!spreadsheetId) {
        const response = await driveClient.files.list({
            q: "name = 'Merged_finance.xlsx' and trashed = false",
            fields: 'files(id, name)',
            supportsAllDrives: true,
            includeItemsFromAllDrives: true,
        })
        spreadsheetId = response.data.files?.[0]?.id || null
    }
    if (!spreadsheetId) throw new Error('Could not find Merged_finance.xlsx in the shared Google Drive')

    console.log(`Downloading spreadsheet ${spreadsheetId}...`)
    const fileResponse = await driveClient.files.get(
        { fileId: spreadsheetId, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' }
    )
    const workbook = xlsx.read(Buffer.from(fileResponse.data as ArrayBuffer), { type: 'buffer' })

    // ── BANK tab (first sheet) ─────────────────────────────────────────────
    const bankSheet = workbook.Sheets[workbook.SheetNames[0]]
    const bankRowsRaw = (xlsx.utils.sheet_to_json(bankSheet, { header: 1 }) as any[]).slice(1)

    let bankFirstStoredBalance = ''
    const bankRows: ImportRow[] = []
    for (const row of bankRowsRaw) {
        const dateStr = String(row[0] || '')
        const description = String(row[2] || '')
        const incomeRaw = String(row[3] || '')
        const outcomeRaw = String(row[4] || '')
        if (dateStr === '' && description === '' && incomeRaw === '' && outcomeRaw === '') continue

        if (bankRows.length === 0) bankFirstStoredBalance = String(row[5] || '')

        let monthLabel = ''
        const parts = dateStr.split('.')
        if (parts.length >= 3) monthLabel = `${parseInt(parts[1])}.${parts[2].slice(-2)}`

        bankRows.push({
            source: 'BANK',
            sortIndex: bankRows.length + 1,
            dateStr,
            date: parseDdMmYyyy(dateStr),
            monthLabel,
            projectNumber: String(row[1] || ''),
            description,
            ...toAmounts(incomeRaw, outcomeRaw),
            incomeRaw,
            outcomeRaw,
            fileLink: String(row[6] || ''),
            notes: String(row[7] || ''),
            legacyHash: hashRow(dateStr, description, incomeRaw, outcomeRaw),
        })
    }
    const bankOpening = openingBalanceRow('BANK', bankRows[0], bankFirstStoredBalance)
    if (bankOpening) bankRows.unshift(bankOpening)

    // ── CF tab ─────────────────────────────────────────────────────────────
    const cfRows: ImportRow[] = []
    const cfSheet = workbook.Sheets['CF']
    let cfFirstStoredBalance = ''
    if (cfSheet) {
        const cfRowsRaw = (xlsx.utils.sheet_to_json(cfSheet, { header: 1 }) as any[]).slice(2)
        for (const row of cfRowsRaw) {
            const dateVal = row[2]
            let dateStr = String(dateVal || '')
            if (typeof dateVal === 'number' && dateVal > 40000) {
                const d = new Date((dateVal - 25569) * 86400 * 1000)
                dateStr = `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`
            }
            const month = String(row[0] || '')
            const description = String(row[3] || '')
            const incomeRaw = String(row[4] || '')
            const outcomeRaw = String(row[5] || '')

            const isEmpty = dateStr === '' && description === '' && incomeRaw === '' && outcomeRaw === ''
            const isHeader = ['date', 'datum'].includes(dateStr.toLowerCase())
                || month.toLowerCase() === 'mesec'
                || description.toLowerCase() === 'description'
            if (isEmpty || isHeader) continue

            if (cfRows.length === 0) cfFirstStoredBalance = String(row[6] || '')

            cfRows.push({
                source: 'CF',
                sortIndex: cfRows.length + 1,
                dateStr,
                date: parseDdMmYyyy(dateStr),
                monthLabel: month,
                projectNumber: String(row[1] || ''),
                description,
                ...toAmounts(incomeRaw, outcomeRaw),
                incomeRaw,
                outcomeRaw,
                fileLink: String(row[7] || ''),
                notes: String(row[8] || ''),
                legacyHash: hashRow(dateStr, description, incomeRaw, outcomeRaw),
            })
        }
        const cfOpening = openingBalanceRow('CF', cfRows[0], cfFirstStoredBalance)
        if (cfOpening) cfRows.unshift(cfOpening)
    } else {
        console.log('CF tab not found — skipping CF import.')
    }

    console.log(`Parsed ${bankRows.length} BANK rows and ${cfRows.length} CF rows.`)

    if (DRY_RUN) {
        console.log('[dry-run] Skipping database writes. Sample rows:')
        console.log(JSON.stringify(bankRows.slice(0, 2), null, 2))
        console.log(JSON.stringify(cfRows.slice(0, 2), null, 2))
    } else {
        await prisma.$transaction([
            prisma.transaction.deleteMany({ where: { source: { in: ['BANK', 'CF'] } } }),
            prisma.transaction.createMany({ data: [...bankRows, ...cfRows] }),
        ])
        console.log('Database reloaded.')
    }

    // Verify that existing splits still resolve against the imported hashes
    const splits = await prisma.transactionSplit.findMany({ select: { transactionHash: true }, distinct: ['transactionHash'] })
    const allHashes = new Set([...bankRows, ...cfRows].map(r => r.legacyHash))
    const orphaned = splits.filter(s => !allHashes.has(s.transactionHash))
    if (orphaned.length > 0) {
        console.warn(`WARNING: ${orphaned.length}/${splits.length} split hash(es) have no matching transaction (likely rows edited in Excel since the split was made):`)
        orphaned.slice(0, 10).forEach(s => console.warn(`  ${s.transactionHash}`))
    } else {
        console.log(`All ${splits.length} transaction split hashes resolve. ✔`)
    }
}

main()
    .catch(err => { console.error(err); process.exit(1) })
    .finally(() => prisma.$disconnect())
