import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import prisma from '@/lib/prisma'

// Drafts a PONUDBA for a lead in the company's own format and price range,
// grounded in two real reference offers (2026-014 and 2026-018).

const OfferSchema = z.object({
    intro: z.string().describe('Short Slovenian intro paragraph for section "1 - UVOD - PONUDBA ZA PROJEKT", tailored to this inquiry. 1-3 sentences, mention that final price requires an on-site measurement/meeting if appropriate.'),
    items: z.array(z.object({
        title: z.string().describe('Top-level item name, e.g. "KUHINJA" or "Vgradna omara - hodnik"'),
        subs: z.array(z.object({
            desc: z.string().describe('Sub-item description in the house style, e.g. "KORPUS: EGGER - H1367 ST40, 18,6mm, ABS 0,8mm" or "dostava in montaža"'),
            price: z.number().describe('Price of this sub-item in EUR, no VAT'),
        }))
    })).describe('One top-level item per furniture piece the customer asks for')
})

export type OfferDraft = z.infer<typeof OfferSchema>

const REFERENCE_OFFERS = `
=== REFERENČNA PONUDBA A (2026-014, večji projekt, ultrapas/EGGER program) ===
1. P-01 Omara - vhod — 3.608,00
   KORPUS: EGGER - W1100 ST9, 18mm, ABS 0,8mm — 1.440,00
   FRONTE: EGGER - W1100 PM/ST9, 18mm, ABS 0,8mm, in EGGER - H1367 ST40, 18,6mm, ABS 0,8mm — 980,00
   LESENE LETVE: lesena letev za pregradne stene 28mm x 60mm MDF - dekor naravni hrast, višine 255 cm — 260,00
   PREDALI: BLUM TANDEM BLUMOTION 560H talno vodilo, dolžina 600, jeklo, cinkano, EGGER - W1100 ST9, 16mm, ABS 0,8mm — 280,00
   OKOVJE: BLUM CLIP top BLUMOTION pohištvena spona 110°, z vzmetjo, vijaki. — 230,00
   LED TRAK - brez kanala — 168,00
   dostava in montaža — 250,00
2. P-01 Pregradni element — 4.860,00 (korpus/fronte 3.360, lesene letve 530, LED 750, dostava in montaža 220)
3. P-02 Kuhinjski blok — 11.730,00
   KORPUS: EGGER - H1367 ST40, 18,6mm, ABS 0,8mm — 4.320,00
   FRONTE: EGGER - H1367 ST40, 12mm, ABS 0,8mm; shejker iz MDF + ultrapas H1367 ST40, 8mm — 5.100,00
   PREDALI: BLUM movento BLUMOTION talno vodilo, dolžina 650 — 1.050,00
   OKOVJE: BLUM CLIP top BLUMOTION pohištvena spona 110° — 150,00
   LED TRAK - brez kanala — 200,00
   MONTAŽA gospodinjskih aparatov (pečica, vgradni hladilnik, pomivalni stroj, vinska vitrina) — 240,00
   dostava in montaža — 670,00
4. P-03 Omara spalnica — 4.950,00 (korpus 2.400, fronte 1.530, predali 600, okovje 240, dostava in montaža 180)
5. P-03 Posteljni sestav — 2.540,00 (postelja 1.250, hrbtišče 520, predali 240, LED 280, dostava in montaža 250)
6. P-04 Kopalniški sestav — 2.240,00 (korpus 530, fronte 420, predali 240, LED 290, pult 350, LED 290, dostava in montaža 120)
7. M-08 TV regal — 1.400,00 (korpus 360, fronte 240, predali 480, LED 240, dostava in montaža 80)

=== REFERENČNA PONUDBA B (2026-018, manjši projekt, program vezane plošče/breza) ===
1. KUHINJA — 5.750,00
   KORPUS IN NOTRANJE POLICE - vezana plošča breza BB/CP, 18mm - oljeno z OSMO oljem — 3.250,00
   FRONTE - vezana plošča breza WISA premium S/BB, 18mm - oljeno z OSMO oljem - okovje vrat: BLUM blumotion z mehkim zapiranjem — 1.450,00
   PREDAL - BLUM movento - vezana plošča breza BB/CP 15mm — 150,00
   MONTAŽA gospodinjskih aparatov: pečica, pomivalni stroj, hladilnik — 150,00
   dostava in montaža — 750,00
`

const SYSTEM_PROMPT = `You draft offers (ponudbe) for "Mizarstvo Pravi Kot d.o.o.", a Slovenian custom-furniture carpentry workshop. You receive a customer inquiry scraped from MojMojster and produce a realistic draft offer in the company's exact house style, in Slovenian.

House style rules (follow the reference offers below):
- One top-level item per furniture piece (e.g. KUHINJA, Vgradna omara, Kopalniški sestav).
- Each item is broken into sub-items with individual prices (no VAT): KORPUS, FRONTE, PREDALI (BLUM vodila), OKOVJE (BLUM spone), po potrebi LED TRAK, MONTAŽA gospodinjskih aparatov, and always "dostava in montaža" as the last sub-item.
- Materials: default to the EGGER ultrapas program (18mm korpus, ABS 0,8mm robovi, BLUM okovje) unless the inquiry asks for wood/plywood — then use the vezana plošča breza / OSMO olje program like reference B.
- Prices must be consistent with the reference offers' rates: e.g. a mid-size wardrobe korpus 1.400-2.400, kitchen korpus 3.000-4.500, fronts roughly 60-120% of korpus depending on complexity, BLUM drawer sets 150-1.100, okovje 150-250, LED 150-750, dostava in montaža 80-750 by size. Round sub-item prices to tens.
- When the inquiry lacks dimensions, price a sensible mid-range assumption and keep the intro noting that the final price requires measurements/meeting ("Za končno ceno je potreben ogled in izmera na objektu.").
- All text in Slovenian. Do not include DDV or totals — those are computed elsewhere.

${REFERENCE_OFFERS}`

export async function generateOfferDraft(lead: {
    title: string, description: string, category: string, projectSize: string, region: string, timeframe: string
}): Promise<OfferDraft> {
    const client = new Anthropic()

    const response = await client.messages.parse({
        model: 'claude-opus-5',
        max_tokens: 8000,
        system: SYSTEM_PROMPT,
        messages: [{
            role: 'user',
            content: `Draft the offer items for this inquiry:\n\nNaslov: ${lead.title}\nKategorija: ${lead.category}\nVelikost projekta: ${lead.projectSize}\nRegija: ${lead.region}\nTermin: ${lead.timeframe}\n\nPovpraševanje:\n${lead.description || '(brez podrobnega opisa — pripravi razumno srednjo oceno za naslovno storitev)'}`
        }],
        output_config: {
            format: zodOutputFormat(OfferSchema),
        },
    })

    if (!response.parsed_output) throw new Error('Offer generation returned no parseable draft')
    return response.parsed_output
}

export async function nextOfferNumber(): Promise<string> {
    const year = new Date().getFullYear()
    const offers = await prisma.offer.findMany({ select: { offerNumber: true } })
    let max = 18 // the last manually written offer is 2026-018
    for (const o of offers) {
        const m = o.offerNumber.match(/(\d{4})-(\d+)/)
        if (m && parseInt(m[1]) === year) max = Math.max(max, parseInt(m[2]))
    }
    return `${year}-${String(max + 1).padStart(3, '0')}`
}
