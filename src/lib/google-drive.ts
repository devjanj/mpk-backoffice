import { Readable } from 'stream'
import { driveClient } from '@/lib/google'

// Archives an invoice document in the shared Drive as YYYY_MM_DD_name_SOURCE.ext,
// readable by anyone with the link so ledger links open without a Google login.
export async function uploadInvoiceDocument(file: File, dateStr: string, source: string): Promise<{ fileId: string, link: string }> {
    const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID
    if (!folderId) throw new Error('Google Drive folder ID not configured in .env')

    let year = 'YYYY', month = 'MM', day = 'DD'
    const parts = (dateStr || '').split('.')
    if (parts.length === 3) {
        day = parts[0].padStart(2, '0')
        month = parts[1].padStart(2, '0')
        year = parts[2]
    }
    const extension = file.name.match(/\.[^/.]+$/)?.[0] || ''
    const safeBaseName = file.name.replace(/\.[^/.]+$/, '').replace(/[/\\?%*:|"<>]/g, '-')

    const uploaded = await driveClient.files.create({
        requestBody: {
            name: `${year}_${month}_${day}_${safeBaseName}_${source}${extension}`,
            parents: [folderId],
        },
        media: {
            mimeType: file.type || 'application/octet-stream',
            body: Readable.from(Buffer.from(await file.arrayBuffer())),
        },
        fields: 'id, webViewLink',
        supportsAllDrives: true,
    })

    const fileId = uploaded.data.id
    const link = uploaded.data.webViewLink
    if (!fileId || !link) throw new Error('Google Drive did not return a link for the uploaded file')

    try {
        await driveClient.permissions.create({
            fileId,
            requestBody: { role: 'reader', type: 'anyone' },
            supportsAllDrives: true,
        })
    } catch (error) {
        await deleteDriveFile(fileId)
        throw error
    }
    return { fileId, link }
}

export async function deleteDriveFile(fileId: string) {
    try {
        await driveClient.files.delete({ fileId, supportsAllDrives: true })
    } catch (error: any) {
        console.warn(`[Drive] Could not delete ${fileId}:`, error.message)
    }
}
