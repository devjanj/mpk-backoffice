import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { getSession } from '@/lib/session'
import { attachDocument } from '@/lib/attach-document'

export const maxDuration = 60;

const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

export async function POST(request: Request) {
    const session = await getSession()
    if (!session?.authenticated || session.role !== 'admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const formData = await request.formData()
        const id = formData.get('id')
        const file = formData.get('file')
        const replaces = formData.get('replaces')

        if (typeof id !== 'string' || !id || !(file instanceof File) || file.size === 0) {
            return NextResponse.json({ error: 'A transaction id and a file are required' }, { status: 400 })
        }
        if (!ALLOWED_TYPES.includes(file.type)) {
            return NextResponse.json({ error: 'Only PDF, JPEG, PNG or WebP files can be attached' }, { status: 400 })
        }

        const result = await attachDocument(id, file, typeof replaces === 'string' && replaces ? replaces : undefined)
        if (result.status === 'not-found') {
            return NextResponse.json({ error: 'Transaction not found. Refresh the page and try again.' }, { status: 404 })
        }
        if (result.status === 'document-changed') {
            return NextResponse.json({ error: 'The document on this transaction has changed in the meantime. Refresh the page and try again.' }, { status: 409 })
        }

        revalidatePath('/', 'layout')
        return NextResponse.json({
            success: true,
            warning: result.warning,
            data: { fileLink: result.transaction.fileLink, notes: result.transaction.notes },
        })
    } catch (error: any) {
        console.error('[Attach Document] Failed:', error)
        return NextResponse.json({ error: error.message || 'Failed to attach the document' }, { status: 500 })
    }
}
