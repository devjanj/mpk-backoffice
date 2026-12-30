import type { Transaction } from '@prisma/client'
import prisma from '@/lib/prisma'
import { isInUploadFolder, trashDriveFile, uploadInvoiceDocument } from '@/lib/google-drive'
import { setTransactionLinkInSheet } from '@/lib/google-sheets'
import { driveFileId, isDocumentLink, notesAfterAttach } from '@/lib/document-link'

export type AttachResult =
    | { status: 'attached', transaction: Transaction, warning: string | null }
    | { status: 'not-found' }
    | { status: 'document-changed' }

// Uploads a document for a ledger row and links it in the database and in
// Merged_finance.xlsx. `replaces` is the link the user saw and chose to replace;
// without it, only a row that has no document is accepted.
export async function attachDocument(legacyHash: string, file: File, replaces?: string): Promise<AttachResult> {
    // Identical rows share a hash, so the current document tells them apart
    const matches = await prisma.transaction.findMany({ where: { legacyHash }, orderBy: { sortIndex: 'asc' } })
    if (matches.length === 0) return { status: 'not-found' }
    const row = matches.find(r => replaces ? r.fileLink === replaces : !isDocumentLink(r.fileLink))
    if (!row) return { status: 'document-changed' }

    const { fileId, link } = await uploadInvoiceDocument(file, row.dateStr, row.source)
    const notes = replaces ? row.notes : notesAfterAttach(row.notes, row.fileLink)

    let claimed = 0
    try {
        const res = await prisma.transaction.updateMany({
            where: { id: row.id, fileLink: row.fileLink },
            data: { fileLink: link, notes },
        })
        claimed = res.count
    } catch (error) {
        await trashDriveFile(fileId)
        throw error
    }
    if (claimed === 0) {
        await trashDriveFile(fileId)
        return { status: 'document-changed' }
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

    if (replaces) await trashReplacedDocument(replaces)

    return { status: 'attached', transaction: { ...row, fileLink: link, notes }, warning }
}

// One document can cover several transactions, so it stays while any still use it
async function trashReplacedDocument(link: string) {
    const fileId = driveFileId(link)
    if (!fileId) return
    try {
        const stillUsed = await prisma.transaction.count({ where: { fileLink: { contains: fileId } } })
        if (stillUsed === 0 && await isInUploadFolder(fileId)) await trashDriveFile(fileId)
    } catch (error) {
        console.warn('[Attach Document] Replaced file was left in Drive:', error)
    }
}
