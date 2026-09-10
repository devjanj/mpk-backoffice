import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/session'

export async function POST(request: Request) {
    const session = await getSession()
    if (!session?.authenticated || session.role !== 'admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const { id, status } = await request.json()
        if (!id || !['NEW', 'INTERESTING', 'DISMISSED'].includes(status)) {
            return NextResponse.json({ error: 'Invalid id or status' }, { status: 400 })
        }
        const lead = await prisma.lead.update({ where: { id }, data: { status } })
        return NextResponse.json({ success: true, data: lead })
    } catch (error: any) {
        console.error('[Leads Status] Failed:', error)
        return NextResponse.json({ error: error.message || 'Failed to update lead' }, { status: 500 })
    }
}
