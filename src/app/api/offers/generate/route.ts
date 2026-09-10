import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/session'
import { generateOfferDraft, nextOfferNumber } from '@/lib/offer-generator'

export const maxDuration = 120;

// Creates (or returns the existing) offer draft for a lead
export async function POST(request: Request) {
    const session = await getSession()
    if (!session?.authenticated || session.role !== 'admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const { leadId, regenerate } = await request.json()
        if (!leadId) return NextResponse.json({ error: 'leadId required' }, { status: 400 })

        const lead = await prisma.lead.findUnique({ where: { id: leadId } })
        if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 })

        const existing = await prisma.offer.findUnique({ where: { leadId } })
        if (existing && !regenerate) {
            return NextResponse.json({ success: true, data: existing, existed: true })
        }

        if (!process.env.ANTHROPIC_API_KEY) {
            return NextResponse.json({ error: 'ANTHROPIC_API_KEY is not configured' }, { status: 500 })
        }

        const draft = await generateOfferDraft({
            title: lead.title,
            description: lead.description,
            category: lead.category,
            projectSize: lead.projectSize,
            region: lead.region,
            timeframe: lead.timeframe,
        })

        const today = new Date()
        const offerDate = `${String(today.getDate()).padStart(2, '0')}.${String(today.getMonth() + 1).padStart(2, '0')}.${today.getFullYear()}`

        const data = {
            offerNumber: existing?.offerNumber || await nextOfferNumber(),
            offerDate,
            customerName: lead.customerName,
            customerLines: lead.region && lead.region.includes(lead.location) ? lead.region : [lead.location, lead.region].filter(Boolean).join('\n'),
            intro: draft.intro,
            items: draft.items,
            discountPct: 0,
        }

        const offer = existing
            ? await prisma.offer.update({ where: { leadId }, data })
            : await prisma.offer.create({ data: { leadId, ...data } })

        return NextResponse.json({ success: true, data: offer, existed: false })
    } catch (error: any) {
        console.error('[Offer Generate] Failed:', error)
        return NextResponse.json({ error: error.message || 'Offer generation failed' }, { status: 500 })
    }
}
