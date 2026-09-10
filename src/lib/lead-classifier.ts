import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import prisma from '@/lib/prisma'

// AI triage for scraped MojMojster leads: keeps real furniture-building
// projects, filters out small repairs, part replacements and odd jobs.

const ClassificationSchema = z.object({
    results: z.array(z.object({
        externalId: z.number().describe('The lead id, copied verbatim from the input'),
        relevant: z.boolean().describe('true if this is a real furniture-building project worth pursuing'),
        reason: z.string().describe('Very short reason in Slovenian, max 60 characters'),
    }))
})

const SYSTEM_PROMPT = `You triage project inquiries for "Mizarstvo Pravi Kot", a Slovenian custom-furniture carpentry workshop.

RELEVANT (relevant=true) — inquiries about designing and BUILDING actual furniture or substantial carpentry pieces, ideally bigger projects:
- custom kitchens, built-in wardrobes / vgradne omare, walk-in closets
- bathroom furniture, living-room furniture, TV walls, custom tables/desks
- complete interior fit-outs, custom doors or stairs fabrication, larger built-ins

NOT RELEVANT (relevant=false) — small jobs and repairs that are not building new furniture:
- replacing or repairing parts: drawer rails ("menjava vodil"), hinges, handles, fronts
- swapping a single countertop ("menjava pulta"), single shelf, single door leaf
- assembling store-bought / flat-pack furniture, mounting shelves
- furniture repair, re-lacquering, small alterations of existing pieces
- non-carpentry work (plumbing, tiling, flooring repair)

When in doubt about a genuinely ambiguous, medium-sized build, lean towards relevant=true — a human reviews the list. Small repairs and part swaps are always false.`

export type LeadForClassification = {
    externalId: number
    title: string
    category: string
    projectSize: string
    description: string
}

export async function classifyLeadBatch(leads: LeadForClassification[]): Promise<Map<number, { relevant: boolean, reason: string }>> {
    const client = new Anthropic()

    const inputList = leads.map(l => ({
        externalId: l.externalId,
        title: l.title,
        category: l.category || undefined,
        projectSize: l.projectSize || undefined,
        description: l.description ? l.description.slice(0, 900) : undefined,
    }))

    const response = await client.messages.parse({
        model: 'claude-opus-5',
        max_tokens: 8000,
        system: SYSTEM_PROMPT,
        messages: [{
            role: 'user',
            content: `Classify each of these inquiries. Return one result per externalId:\n\n${JSON.stringify(inputList, null, 1)}`
        }],
        output_config: {
            format: zodOutputFormat(ClassificationSchema),
        },
    })

    const out = new Map<number, { relevant: boolean, reason: string }>()
    if (response.parsed_output) {
        for (const r of response.parsed_output.results) {
            out.set(r.externalId, { relevant: r.relevant, reason: r.reason })
        }
    }
    return out
}

// Classifies every lead that hasn't been triaged yet, in batches.
export async function classifyPendingLeads(maxLeads = 100): Promise<number> {
    if (!process.env.ANTHROPIC_API_KEY) {
        console.warn('[lead-classifier] ANTHROPIC_API_KEY missing — skipping AI triage')
        return 0
    }

    const pending = await prisma.lead.findMany({
        where: { aiRelevant: null, status: { not: 'DISMISSED' } },
        orderBy: { firstSeenAt: 'desc' },
        take: maxLeads,
        select: { externalId: true, title: true, category: true, projectSize: true, description: true }
    })
    if (pending.length === 0) return 0

    let classified = 0
    for (let i = 0; i < pending.length; i += 25) {
        const batch = pending.slice(i, i + 25)
        try {
            const results = await classifyLeadBatch(batch)
            for (const [externalId, r] of results) {
                await prisma.lead.update({
                    where: { externalId },
                    data: { aiRelevant: r.relevant, aiReason: r.reason }
                })
                classified++
            }
        } catch (e) {
            console.error('[lead-classifier] batch failed:', e)
        }
    }
    return classified
}
