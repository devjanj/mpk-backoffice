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

// Chronological position within the source ledger: sortIndex mirrors the
// sheet's row order; a midpoint keeps undated rows stable.
export async function computeSortIndex(source: string, date: Date | null, excludeId?: string): Promise<number> {
    const siblings = (await prisma.transaction.findMany({
        where: { source },
        orderBy: { sortIndex: 'asc' },
        select: { id: true, sortIndex: true, date: true }
    })).filter(s => s.id !== excludeId)

    if (siblings.length === 0) return 1
    if (!date) return siblings[siblings.length - 1].sortIndex + 1

    // Walk from the bottom to find the last row dated on or before the new date
    let anchor = -1
    for (let i = siblings.length - 1; i >= 0; i--) {
        const d = siblings[i].date
        if (d && d.valueOf() <= date.valueOf()) { anchor = i; break }
    }
    if (anchor === -1) return siblings[0].sortIndex - 1
    if (anchor === siblings.length - 1) return siblings[anchor].sortIndex + 1
    return (siblings[anchor].sortIndex + siblings[anchor + 1].sortIndex) / 2
}

// String(number) matches what the old xlsx parser produced for numeric cells,
// keeping hashes consistent between imported and app-created rows
export async function amountToRaws(amount: number) {
    const income = amount >= 0 ? amount : null
    const outcome = amount < 0 ? Math.abs(amount) : null
    return {
        income,
        outcome,
        incomeRaw: income !== null ? String(income) : '',
        outcomeRaw: outcome !== null ? String(outcome) : '',
    }
}

export async function insertTransaction(input: NewTransactionInput) {
    const { income, outcome, incomeRaw, outcomeRaw } = await amountToRaws(input.amount)

    const date = parseDdMmYyyy(input.dateStr)
    const legacyHash = buildLegacyHash(input.dateStr, input.description, incomeRaw, outcomeRaw)
    const sortIndex = await computeSortIndex(input.source, date)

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

export type TransactionEditInput = {
    source?: 'BANK' | 'CF' // omit to keep the row's current ledger
    dateStr: string
    projectNumber: string
    description: string
    amount: number        // signed: positive = income, negative = outcome
    notes: string
}

// Applies an edit to a ledger row addressed by its legacyHash. The hash is a
// function of the row's content, so it is recomputed and any TransactionSplit
// rows are re-keyed to follow. Returns the previous and updated rows.
export async function updateTransactionByHash(legacyHash: string, edit: TransactionEditInput) {
    const existing = await prisma.transaction.findFirst({ where: { legacyHash } })
    if (!existing) return null

    const { income, outcome, incomeRaw, outcomeRaw } = await amountToRaws(edit.amount)
    const date = parseDdMmYyyy(edit.dateStr)
    const newHash = buildLegacyHash(edit.dateStr, edit.description, incomeRaw, outcomeRaw)

    const source = edit.source || existing.source
    const sortIndex = edit.dateStr === existing.dateStr && source === existing.source
        ? existing.sortIndex
        : await computeSortIndex(source, date, existing.id)

    const [updated] = await prisma.$transaction([
        prisma.transaction.update({
            where: { id: existing.id },
            data: {
                source,
                sortIndex,
                dateStr: edit.dateStr,
                date,
                monthLabel: buildMonthLabel(edit.dateStr),
                projectNumber: edit.projectNumber || '',
                description: edit.description,
                income,
                outcome,
                incomeRaw,
                outcomeRaw,
                notes: edit.notes || '',
                legacyHash: newHash,
            }
        }),
        prisma.transactionSplit.updateMany({
            where: { transactionHash: legacyHash },
            data: { transactionHash: newHash }
        }),
    ])

    return { previous: existing, updated }
}

export async function markTransactionSheetSynced(id: string, synced: boolean) {
    await prisma.transaction.update({ where: { id }, data: { sheetSynced: synced } })
}

// Deletes ledger rows tied to a Drive file (invoice document) or a legacy row
// hash, along with their splits. Returns the deleted rows for mirror cleanup.
export async function deleteTransactionByRef(opts: { driveFileId?: string | null, legacyHash?: string | null }) {
    const conditions = []
    if (opts.driveFileId) conditions.push({ fileLink: { contains: opts.driveFileId } })
    if (opts.legacyHash) conditions.push({ legacyHash: opts.legacyHash })
    if (conditions.length === 0) return []

    const rows = await prisma.transaction.findMany({ where: { OR: conditions } })
    if (rows.length === 0) return []

    await prisma.$transaction([
        prisma.transaction.deleteMany({ where: { id: { in: rows.map(r => r.id) } } }),
        prisma.transactionSplit.deleteMany({ where: { transactionHash: { in: rows.map(r => r.legacyHash) } } }),
    ])
    return rows
}
