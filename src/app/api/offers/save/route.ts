import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/session'

export async function POST(request: Request) {
    const session = await getSession()
    if (!session?.authenticated || session.role !== 'admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const { id, offerNumber, offerDate, customerName, customerLines, intro, items, discountPct } = await request.json()
        if (!id || !Array.isArray(items)) {
            return NextResponse.json({ error: 'Missing offer id or items' }, { status: 400 })
        }

        const offer = await prisma.offer.update({
            where: { id },
            data: {
                offerNumber: offerNumber || '',
                offerDate: offerDate || '',
                customerName: customerName || '',
                customerLines: customerLines || '',
                intro: intro || '',
                items,
                discountPct: Number(discountPct) || 0,
            }
        })
        return NextResponse.json({ success: true, data: offer })
    } catch (error: any) {
        console.error('[Offer Save] Failed:', error)
        return NextResponse.json({ error: error.message || 'Failed to save offer' }, { status: 500 })
    }
}
