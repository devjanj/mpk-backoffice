import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { driveClient } from '@/lib/google'
import { getSession } from '@/lib/session'
import { removeTransactionFromSheet } from '@/lib/google-sheets'
import { deleteTransactionByRef } from '@/lib/transactions'
import { revalidatePath } from 'next/cache'

export const maxDuration = 60;

export async function POST(request: Request) {
    try {
        const session = await getSession()
        if (!session?.authenticated || session.role !== 'admin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const body = await request.json()
        const { id, transactionUrl } = body

        if (!id && !transactionUrl) {
            return NextResponse.json({ error: 'Invoice ID or URL is required' }, { status: 400 })
        }

        // Resolve the Drive file id from the row's link, if there is one
        let targetDriveId: string | null = null
        if (transactionUrl && transactionUrl.includes('drive.google.com')) {
            const match = transactionUrl.match(/\/d\/([a-zA-Z0-9_-]+)/)
            if (match && match[1]) targetDriveId = match[1]
        }

        // 1. Delete the ledger row(s) + their splits from Postgres
        const deletedRows = await deleteTransactionByRef({
            driveFileId: targetDriveId,
            legacyHash: id && String(id).length === 64 ? id : null
        })

        // 2. Delete the legacy Invoice file record
        let invoiceDeleted = 0
        if (targetDriveId) {
            const res = await prisma.invoice.deleteMany({ where: { driveFileId: targetDriveId } })
            invoiceDeleted = res.count
        } else if (id && String(id).length < 64) {
            const res = await prisma.invoice.deleteMany({ where: { id } })
            invoiceDeleted = res.count
        }

        if (deletedRows.length === 0 && invoiceDeleted === 0 && !targetDriveId) {
            return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })
        }

        // 3. Delete the document from Google Drive
        if (targetDriveId) {
            try {
                await driveClient.files.delete({ fileId: targetDriveId, supportsAllDrives: true })
                console.log(`[Invoice Delete] Deleted Drive file ${targetDriveId}`)
            } catch (driveErr: any) {
                console.warn(`[Invoice Delete] Drive delete failed (may already be gone):`, driveErr.message)
            }
        }

        // 4. Remove the row from the Merged_finance.xlsx mirror
        let sheetWarning: string | null = null
        try {
            let removedAny = false
            for (const row of deletedRows) {
                const removed = await removeTransactionFromSheet({
                    source: row.source,
                    fileLink: row.fileLink,
                    dateStr: row.dateStr,
                    description: row.description,
                    income: row.income,
                    outcome: row.outcome,
                })
                removedAny = removedAny || removed
            }
            if (deletedRows.length > 0 && !removedAny) {
                sheetWarning = 'Deleted from the database, but no matching row was found in Merged_finance.xlsx.'
            }
        } catch (sheetErr: any) {
            console.error('[Invoice Delete] Sheet removal failed:', sheetErr)
            sheetWarning = 'Deleted from the database, but removing the row from Merged_finance.xlsx failed — remove it there manually.'
        }

        revalidatePath('/', 'layout')
        return NextResponse.json({ success: true, warning: sheetWarning })

    } catch (error: any) {
        console.error('[Invoice Delete] Fatal Error:', error)
        return NextResponse.json({ error: 'Failed to delete invoice' }, { status: 500 })
    }
}
