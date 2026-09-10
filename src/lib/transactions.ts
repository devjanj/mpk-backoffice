import crypto from 'crypto'
import prisma from '@/lib/prisma'

// The legacy hash is the row identity the whole system agreed on back when rows
// lived in Merged_finance.xlsx: TransactionSplit rows reference it, and the UI
// uses it as the row id. It must be computed from the exact same strings the
// old sheet parser produced, so existing splits keep resolving.
export function buildLegacyHash(dateStr: string, description: string, incomeRaw: string, outcomeRaw: string): string {
    const rawString = `${dateStr}-${description}-${incomeRaw}-${outcomeRaw}`
    return crypto.createHash('sha256').update(rawString).digest('hex')
}

export function parseDdMmYyyy(dateStr: string): Date | null {
    const parts = String(dateStr || '').trim().split('.')
    if (parts.length !== 3) return null
    const d = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]))
    return isNaN(d.valueOf()) ? null : d
}

export function buildMonthLabel(dateStr: string): string {
    const parts = String(dateStr || '').split('.')
    if (parts.length >= 3) return `${parseInt(parts[1])}.${parts[2].slice(-2)}`
    return ''
}

export type NewTransactionInput = {
    source: 'BANK' | 'CF'
    dateStr: string       // DD.MM.YYYY
    projectNumber: string
    description: string
    amount: number        // signed: positive = income, negative = outcome
    taxAmount?: number
    fileLink?: string
    notes?: string
}

// Inserts a transaction at its chronological position within the source ledger.
// sortIndex mirrors the sheet's row order; a midpoint keeps undated rows stable.
export async function insertTransaction(input: NewTransactionInput) {
    const income = input.amount >= 0 ? input.amount : null
    const outcome = input.amount < 0 ? Math.abs(input.amount) : null
    // String(number) matches what the old xlsx parser produced for numeric cells,
    // keeping hashes consistent between imported and app-created rows
    const incomeRaw = income !== null ? String(income) : ''
    const outcomeRaw = outcome !== null ? String(outcome) : ''

    const date = parseDdMmYyyy(input.dateStr)
    const legacyHash = buildLegacyHash(input.dateStr, input.description, incomeRaw, outcomeRaw)

    const siblings = await prisma.transaction.findMany({
        where: { source: input.source },
        orderBy: { sortIndex: 'asc' },
        select: { sortIndex: true, date: true }
    })

    let sortIndex: number
    if (siblings.length === 0) {
        sortIndex = 1
    } else if (!date) {
        sortIndex = siblings[siblings.length - 1].sortIndex + 1
    } else {
        // Walk from the bottom to find the last row dated on or before the new date
        let anchor = -1
        for (let i = siblings.length - 1; i >= 0; i--) {
            const d = siblings[i].date
            if (d && d.valueOf() <= date.valueOf()) { anchor = i; break }
        }
        if (anchor === -1) {
            sortIndex = siblings[0].sortIndex - 1
        } else if (anchor === siblings.length - 1) {
            sortIndex = siblings[anchor].sortIndex + 1
        } else {
            sortIndex = (siblings[anchor].sortIndex + siblings[anchor + 1].sortIndex) / 2
        }
    }

    return prisma.transaction.create({
        data: {
            source: input.source,
            sortIndex,
            dateStr: input.dateStr,
            date,
            monthLabel: buildMonthLabel(input.dateStr),
            projectNumber: input.projectNumber || '',
            description: input.description,
            income,
            outcome,
            incomeRaw,
            outcomeRaw,
            taxAmount: input.taxAmount ?? null,
            fileLink: input.fileLink || '',
            notes: input.notes || '',
            legacyHash,
        }
    })
}

export async function markTransactionSheetSynced(id: string, synced: boolean) {
    await prisma.transaction.update({ where: { id }, data: { sheetSynced: synced } })
}

// Deletes ledger rows tied to a Drive file (invoice document) or a legacy row hash
export async function deleteTransactionByRef(opts: { driveFileId?: string | null, legacyHash?: string | null }) {
    const conditions = []
    if (opts.driveFileId) conditions.push({ fileLink: { contains: opts.driveFileId } })
    if (opts.legacyHash) conditions.push({ legacyHash: opts.legacyHash })
    if (conditions.length === 0) return 0

    const res = await prisma.transaction.deleteMany({ where: { OR: conditions } })
    return res.count
}
