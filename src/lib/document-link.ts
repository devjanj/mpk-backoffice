// The ledger's link field came from a hand-edited sheet: besides Drive links it
// can hold reminders ("MANJKA RAČUN") or payment notes ("plačano na roke").
export function isDocumentLink(value: string | null | undefined): boolean {
    return /^https?:\/\//i.test((value || '').trim())
}

// Handles both ".../file/d/<id>/view" and the older ".../open?id=<id>" links
export function driveFileId(link: string | null | undefined): string | null {
    if (!link || !link.includes('drive.google.com')) return null
    return link.match(/\/file\/d\/([\w-]+)/)?.[1] || link.match(/\/open\?(?:.*&)?id=([\w-]+)/)?.[1] || null
}

export function drivePreviewUrl(link: string | null | undefined): string | null {
    const id = driveFileId(link)
    return id ? `https://drive.google.com/file/d/${id}/preview` : null
}

// Text that shared the link field is moved into the note when a document takes
// its place, except reminders about the invoice that was missing until now.
export function notesAfterAttach(notes: string, previousLinkText: string): string {
    const text = previousLinkText.trim()
    if (!text || /ra[čc]un/i.test(text) || notes.includes(text)) return notes
    return notes ? `${notes} · ${text}` : text
}
