import prisma from '@/lib/prisma'
import { LeadsDashboard } from '@/components/LeadsDashboard'
import { Hammer } from 'lucide-react'

export const dynamic = 'force-dynamic'

export default async function LeadsPage() {
    const leads = await prisma.lead.findMany({
        orderBy: [{ firstSeenAt: 'desc' }],
    })

    const lastSync = leads.reduce<Date | null>((max, l) => (!max || l.lastSeenAt > max) ? l.lastSeenAt : max, null)

    return (
        <>
            <header className="mb-10">
                <h1 className="text-3xl font-medium uppercase tracking-tight mb-2 flex items-center gap-3">
                    <Hammer className="w-8 h-8 text-primary" />
                    Leads
                </h1>
                <p className="text-muted-foreground">New project inquiries pulled from your MojMojster business profile — star the interesting ones, dismiss the rest.</p>
            </header>

            <LeadsDashboard
                initialLeads={JSON.parse(JSON.stringify(leads))}
                lastSyncIso={lastSync ? lastSync.toISOString() : null}
            />
        </>
    )
}
