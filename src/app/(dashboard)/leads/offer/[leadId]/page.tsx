import prisma from '@/lib/prisma'
import { notFound } from 'next/navigation'
import { OfferEditor } from '@/components/OfferEditor'

export const dynamic = 'force-dynamic'

export default async function OfferPage({ params }: { params: Promise<{ leadId: string }> }) {
    const { leadId } = await params

    const lead = await prisma.lead.findUnique({ where: { id: leadId } })
    if (!lead) notFound()

    const offer = await prisma.offer.findUnique({ where: { leadId } })

    return (
        <OfferEditor
            lead={JSON.parse(JSON.stringify(lead))}
            initialOffer={offer ? JSON.parse(JSON.stringify(offer)) : null}
        />
    )
}
