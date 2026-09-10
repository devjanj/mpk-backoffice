import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/session'
import { updateTransactionByHash } from '@/lib/transactions'
import { updateTransactionInSheet, removeTransactionFromSheet, appendInvoiceToSheet } from '@/lib/google-sheets'
import { parseEuropeanNumberHelper } from '@/lib/xml-parser'
import { revalidatePath } from 'next/cache'

export const maxDuration = 60;

export async function POST(request: Request) {
    try {
        const session = await getSession()
        if (!session?.authenticated || session.role !== 'admin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const body = await request.json()
        const { id, source, date, projectNumber, description, transactionType, amount, notes } = body

        if (!id || !date || !description || amount === undefined) {
            return NextResponse.json({ error: 'Missing required fields (id, date, description, amount)' }, { status: 400 })
        }
        if (!/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(String(date).trim())) {
            return NextResponse.json({ error: 'Date must be in DD.MM.YYYY format' }, { status: 400 })
        }

        const rawAmount = Math.abs(parseEuropeanNumberHelper(String(amount)))
        if (!rawAmount) {
            return NextResponse.json({ error: 'Amount must be a non-zero number' }, { status: 400 })
        }
        const signedAmount = transactionType === 'OUTCOME' ? -rawAmount : rawAmount

        const result = await updateTransactionByHash(id, {
            source: source === 'CF' ? 'CF' : source === 'BANK' ? 'BANK' : undefined,
            dateStr: String(date).trim(),
            projectNumber: projectNumber || '',
            description: String(description),
            amount: signedAmount,
            notes: notes || '',
        })

        if (!result) {
            return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })
        }
        const { previous, updated } = result

        // Best-effort: keep the Invoice file record roughly in sync
        if (previous.fileLink) {
            try {
                await prisma.invoice.updateMany({
                    where: { driveFileLink: previous.fileLink },
                    data: {
                        projectNumber: updated.projectNumber || 'N/A',
                        description: updated.description,
                        amount: signedAmount,
                        type: signedAmount >= 0 ? 'INCOME' : 'OUTCOME',
                        date: updated.date || undefined,
                    }
                })
            } catch (invErr) {
                console.warn('[Invoice Update] Invoice record sync failed:', invErr)
            }
        }

        // Mirror the edit into Merged_finance.xlsx
        let sheetWarning: string | null = null
        try {
            const previousRef = {
                source: previous.source,
                fileLink: previous.fileLink,
                dateStr: previous.dateStr,
                description: previous.description,
                income: previous.income,
                outcome: previous.outcome,
            }
            let found: boolean
            if (updated.source !== previous.source) {
                // Ledger changed: remove the row from the old tab, insert it
                // chronologically into the new one
                found = await removeTransactionFromSheet(previousRef)
                await appendInvoiceToSheet({
                    source: updated.source,
                    date: updated.dateStr,
                    projectNumber: updated.projectNumber,
                    description: updated.description,
                    shortDescription: updated.notes,
                    parsedAmount: signedAmount,
                    driveFileLink: updated.fileLink || null,
                })
            } else {
                found = await updateTransactionInSheet(previousRef, {
                    dateStr: updated.dateStr,
                    monthLabel: updated.monthLabel,
                    projectNumber: updated.projectNumber,
                    description: updated.description,
                    income: updated.income,
                    outcome: updated.outcome,
                    notes: updated.notes,
                })
            }
            if (!found) {
                sheetWarning = 'Updated in the database, but the matching row was not found in Merged_finance.xlsx.'
            }
        } catch (sheetErr: any) {
            console.error('[Invoice Update] Sheet update failed:', sheetErr)
            sheetWarning = 'Updated in the database, but updating Merged_finance.xlsx failed — the row is flagged for re-sync.'
        }
        if (sheetWarning) {
            try {
                await prisma.transaction.update({ where: { id: updated.id }, data: { sheetSynced: false } })
            } catch (flagErr) {
                console.error('[Invoice Update] Could not flag transaction as unsynced:', flagErr)
            }
        }

        revalidatePath('/', 'layout')
        return NextResponse.json({
            success: true,
            warning: sheetWarning,
            data: {
                id: updated.legacyHash,
                source: updated.source,
                date: updated.dateStr,
                month: updated.monthLabel,
                projectNumber: updated.projectNumber,
                description: updated.description,
                income: updated.incomeRaw,
                outcome: updated.outcomeRaw,
                notes: updated.notes,
                fileLink: updated.fileLink,
            }
        })
    } catch (error: any) {
        console.error('[Invoice Update] Fatal Error:', error)
        return NextResponse.json({ error: error.message || 'Failed to update transaction' }, { status: 500 })
    }
}
