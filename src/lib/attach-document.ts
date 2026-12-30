import type { Transaction } from '@prisma/client'
import prisma from '@/lib/prisma'
import { deleteDriveFile, uploadInvoiceDocument } from '@/lib/google-drive'
import { setTransactionLinkInSheet } from '@/lib/google-sheets'
import { isDocumentLink, notesAfterAttach } from '@/lib/document-link'

export type AttachResult =
    | { status: 'attached', transaction: Transaction, warning: string | null }
    | { status: 'not-found' }
    | { status: 'already-attached' }

// Uploads a document for a ledger row that has none and links it in the
// database and in Merged_finance.xlsx.
export async function attachDocument(legacyHash: string, file: File): Promise<AttachResult> {
    // Identical rows share a hash, so take the one that still lacks a document
    const matches = await prisma.transaction.findMany({ where: { legacyHash }, orderBy: { sortIndex: 'asc' } })
    if (matches.length === 0) return { status: 'not-found' }
    const row = matches.find(r => !isDocumentLink(r.fileLink))
    if (!row) return { status: 'already-attached' }

    const { fileId, link } = await uploadInvoiceDocument(file, row.dateStr, row.source)
    const notes = notesAfterAttach(row.notes, row.fileLink)

    let claimed = 0
    try {
        const res = await prisma.transaction.updateMany({
            where: { id: row.id, fileLink: row.fileLink },
            data: { fileLink: link, notes },
        })
        claimed = res.count
    } catch (error) {
        await deleteDriveFile(fileId)
        throw error
    }
    if (claimed === 0) {
        await deleteDriveFile(fileId)
        return { status: 'already-attached' }
    }

    let warning: string | null = null
    try {
        const found = await setTransactionLinkInSheet(row, link, notes)
        if (!found) warning = 'The document is attached, but the matching row was not found in Merged_finance.xlsx, so the link is missing there.'
    } catch (error) {
        console.error('[Attach Document] Sheet update failed:', error)
        warning = 'The document is attached, but adding the link to Merged_finance.xlsx failed.'
    }
    if (warning) {
        await prisma.transaction.update({ where: { id: row.id }, data: { sheetSynced: false } })
            .catch(error => console.error('[Attach Document] Could not flag row as unsynced:', error))
    }

    return { status: 'attached', transaction: { ...row, fileLink: link, notes }, warning }
}
