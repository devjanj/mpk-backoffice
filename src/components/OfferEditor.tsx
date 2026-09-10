'use client'

import { useState, useEffect, useCallback, Fragment } from 'react'
import Link from 'next/link'
import { ArrowLeft, Loader2, Printer, RefreshCw, Save, Plus, Trash2, Sparkles } from 'lucide-react'

type OfferSub = { desc: string, price: number }
type OfferItem = { title: string, subs: OfferSub[] }

type Offer = {
    id: string
    leadId: string
    offerNumber: string
    offerDate: string
    customerName: string
    customerLines: string
    intro: string
    items: OfferItem[]
    discountPct: number
}

type Lead = { id: string, title: string, customerName: string, description: string }

// de-DE grouping matches the house PDFs ('3.608,00'); sl-SI skips 4-digit grouping
const eur = (n: number) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`

// contentEditable text bound to state on blur; prints as plain document text
function EditableText({ value, onChange, className, multiline = false }: {
    value: string, onChange: (v: string) => void, className?: string, multiline?: boolean
}) {
    return (
        <div
            contentEditable
            suppressContentEditableWarning
            onBlur={e => onChange((multiline ? e.currentTarget.innerText : e.currentTarget.textContent || '').trim())}
            className={`outline-none focus:bg-[#FC5A11]/5 rounded-sm transition-colors whitespace-pre-wrap ${className || ''}`}
        >
            {value}
        </div>
    )
}

export function OfferEditor({ lead, initialOffer }: { lead: Lead, initialOffer: Offer | null }) {
    const [offer, setOffer] = useState<Offer | null>(initialOffer)
    const [isGenerating, setIsGenerating] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [dirty, setDirty] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const generate = useCallback(async (regenerate = false) => {
        setIsGenerating(true)
        setError(null)
        try {
            const res = await fetch('/api/offers/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ leadId: lead.id, regenerate })
            })
            const json = await res.json()
            if (json.success) {
                setOffer(json.data)
                setDirty(false)
            } else {
                setError(json.error || 'Generation failed')
            }
        } catch {
            setError('Could not reach the server')
        } finally {
            setIsGenerating(false)
        }
    }, [lead.id])

    // Auto-generate on first open when there is no draft yet
    useEffect(() => {
        if (!initialOffer) generate(false)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const save = async () => {
        if (!offer) return
        setIsSaving(true)
        setError(null)
        try {
            const res = await fetch('/api/offers/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(offer)
            })
            const json = await res.json()
            if (json.success) setDirty(false)
            else setError(json.error || 'Save failed')
        } catch {
            setError('Could not reach the server')
        } finally {
            setIsSaving(false)
        }
    }

    const patch = (p: Partial<Offer>) => { setOffer(o => o ? { ...o, ...p } : o); setDirty(true) }

    const patchItem = (i: number, itemPatch: Partial<OfferItem>) => {
        if (!offer) return
        const items = offer.items.map((it, idx) => idx === i ? { ...it, ...itemPatch } : it)
        patch({ items })
    }
    const patchSub = (i: number, j: number, subPatch: Partial<OfferSub>) => {
        if (!offer) return
        const items = offer.items.map((it, idx) => idx === i
            ? { ...it, subs: it.subs.map((s, sj) => sj === j ? { ...s, ...subPatch } : s) }
            : it)
        patch({ items })
    }

    if (!offer) {
        return (
            <div className="flex flex-col items-center justify-center py-32 gap-4">
                {isGenerating ? (
                    <>
                        <Loader2 className="w-8 h-8 animate-spin text-primary" />
                        <p className="text-muted-foreground">AI is drafting the offer from your reference pricing…</p>
                    </>
                ) : (
                    <>
                        {error && <p className="text-red-600">{error}</p>}
                        <button onClick={() => generate(false)} className="px-6 py-2.5 rounded-full bg-primary text-primary-foreground text-sm font-semibold uppercase tracking-wider">
                            Generate draft
                        </button>
                        <Link href="/leads" className="text-sm text-muted-foreground hover:text-foreground">Back to leads</Link>
                    </>
                )}
            </div>
        )
    }

    const itemTotal = (it: OfferItem) => it.subs.reduce((s, x) => s + (Number(x.price) || 0), 0)
    const subtotal = offer.items.reduce((s, it) => s + itemTotal(it), 0)
    const discount = subtotal * (offer.discountPct || 0) / 100
    const base = subtotal - discount
    const vat = base * 0.22
    const total = base + vat

    return (
        <div className="max-w-[850px]">
            {/* Toolbar (never printed) */}
            <div className="print:hidden flex flex-wrap items-center gap-3 mb-6">
                <Link href="/leads" className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-muted text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
                    <ArrowLeft className="w-4 h-4" /> Leads
                </Link>
                <span className="text-sm text-muted-foreground truncate max-w-[260px]" title={lead.title}>
                    <Sparkles className="w-3.5 h-3.5 inline mr-1 text-primary" />{lead.title}
                </span>
                <div className="ml-auto flex items-center gap-2">
                    {dirty && <span className="text-xs text-muted-foreground">unsaved changes</span>}
                    <button onClick={() => { if (confirm('Regenerate the draft with AI? Your edits will be replaced.')) generate(true) }} disabled={isGenerating}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-muted text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50">
                        <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} /> Regenerate
                    </button>
                    <button onClick={save} disabled={isSaving || !dirty}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-foreground text-background text-xs font-semibold uppercase tracking-wider hover:opacity-85 transition-opacity disabled:opacity-50">
                        {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
                    </button>
                    <button onClick={async () => { if (dirty) await save(); window.print() }}
                        className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-primary text-primary-foreground text-xs font-semibold uppercase tracking-wider hover:opacity-90 transition-opacity">
                        <Printer className="w-3.5 h-3.5" /> Export PDF
                    </button>
                </div>
            </div>

            {error && <div className="print:hidden text-sm text-red-600 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2.5 mb-4">{error}</div>}

            {/* ── The document ── */}
            <div id="offer-sheet" className="bg-white text-black rounded-xl shadow-lg border border-border/50 px-12 py-10 print:shadow-none print:border-none print:rounded-none print:px-0 print:py-0" style={{ fontSize: '13px', lineHeight: 1.45 }}>

                {/* Letterhead */}
                <div className="flex justify-between items-start mb-8 pb-4 border-b-2 border-[#FC5A11]">
                    <div className="text-[#FC5A11] font-medium" style={{ fontSize: '12px' }}>
                        <b>Mizarstvo Pravi Kot d.o.o.</b><br />
                        Koseze 54a<br />
                        6250 Ilirska Bistrica<br />
                        T: 00386 40 196 303<br />
                        E: info@mizarstvo-pravikot.si
                    </div>
                    <div className="flex items-center gap-3">
                        <svg viewBox="0 0 32 32" className="w-14 h-14 text-[#FC5A11]" aria-hidden="true">
                            <path d="M5 27 L27 27 L5 5 Z" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
                            <rect x="5" y="21" width="6" height="6" fill="currentColor" />
                        </svg>
                        <div className="leading-tight text-right">
                            <p className="tracking-[0.4em] text-[#FC5A11]/60 uppercase" style={{ fontSize: '14px' }}>Mizarstvo</p>
                            <p className="font-bold uppercase text-[#FC5A11]" style={{ fontSize: '26px', letterSpacing: '0.02em' }}>Pravi kot</p>
                        </div>
                    </div>
                </div>

                {/* Offer number + date */}
                <div className="flex justify-between items-baseline mb-4">
                    <div className="font-bold flex items-baseline gap-1.5" style={{ fontSize: '16px' }}>
                        PONUDBA ŠT. <EditableText value={offer.offerNumber} onChange={v => patch({ offerNumber: v })} className="inline-block min-w-[70px]" />
                    </div>
                    <div className="flex items-baseline gap-1">
                        Ljubljana, <EditableText value={offer.offerDate} onChange={v => patch({ offerDate: v })} className="inline-block min-w-[80px]" />
                    </div>
                </div>

                {/* Customer */}
                <div className="mb-6">
                    <EditableText value={offer.customerName} onChange={v => patch({ customerName: v })} className="font-medium" />
                    <EditableText value={offer.customerLines} onChange={v => patch({ customerLines: v })} multiline className="text-black/80" />
                </div>

                <h1 className="font-bold mb-5" style={{ fontSize: '16px' }}>PONUDBA ZA IZDELAVO IN MONTAŽO POHIŠTVA PO MERI</h1>

                <p className="underline font-medium mb-2">1 - UVOD - PONUDBA ZA PROJEKT:</p>
                <EditableText value={offer.intro} onChange={v => patch({ intro: v })} multiline className="mb-6" />

                <p className="underline font-medium mb-3">2 - OBSEG IN VREDNOTENJE PONUJENIH DEL:</p>

                {/* Items table */}
                <table className="w-full border-collapse mb-2" style={{ fontSize: '12.5px' }}>
                    <thead>
                        <tr className="border border-gray-300">
                            <th className="border border-gray-300 p-2 w-8"></th>
                            <th className="border border-gray-300 p-2 text-left font-bold">OPIS</th>
                            <th className="border border-gray-300 p-2 text-right font-bold w-32">CENA<br />PODPOSTAVK</th>
                            <th className="border border-gray-300 p-2 text-right font-bold w-28">CENA</th>
                            <th className="print:hidden w-8"></th>
                        </tr>
                    </thead>
                    <tbody>
                        {offer.items.map((item, i) => (
                            <Fragment key={i}>
                                <tr key={`item-${i}`} className="border border-gray-300">
                                    <td className="border border-gray-300 p-2 font-bold align-top">{i + 1}.</td>
                                    <td className="border border-gray-300 p-2 font-bold">
                                        <EditableText value={item.title} onChange={v => patchItem(i, { title: v })} />
                                    </td>
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2 text-right font-bold whitespace-nowrap align-top">{eur(itemTotal(item))}</td>
                                    <td className="print:hidden pl-2">
                                        <button onClick={() => patch({ items: offer.items.filter((_, x) => x !== i) })} title="Remove item"
                                            className="text-red-400 hover:text-red-600 transition-colors"><Trash2 className="w-4 h-4" /></button>
                                    </td>
                                </tr>
                                {item.subs.map((sub, j) => (
                                    <tr key={`sub-${i}-${j}`} className="border border-gray-300">
                                        <td className="border border-gray-300 p-2"></td>
                                        <td className="border border-gray-300 p-2 text-black/80" style={{ fontSize: '11.5px' }}>
                                            <EditableText value={sub.desc} onChange={v => patchSub(i, j, { desc: v })} multiline />
                                        </td>
                                        <td className="border border-gray-300 p-2 text-right whitespace-nowrap align-top" style={{ fontSize: '11.5px' }}>
                                            <input
                                                value={String(sub.price)}
                                                onChange={e => patchSub(i, j, { price: parseFloat(e.target.value.replace(',', '.')) || 0 })}
                                                className="w-20 text-right bg-transparent outline-none focus:bg-[#FC5A11]/5 rounded-sm"
                                            /> €
                                        </td>
                                        <td className="border border-gray-300 p-2"></td>
                                        <td className="print:hidden pl-2">
                                            <button onClick={() => patchItem(i, { subs: item.subs.filter((_, x) => x !== j) })} title="Remove line"
                                                className="text-gray-300 hover:text-red-500 transition-colors"><Trash2 className="w-3.5 h-3.5" /></button>
                                        </td>
                                    </tr>
                                ))}
                                <tr key={`add-${i}`} className="print:hidden">
                                    <td></td>
                                    <td colSpan={3} className="p-1">
                                        <button onClick={() => patchItem(i, { subs: [...item.subs, { desc: 'nova podpostavka', price: 0 }] })}
                                            className="text-xs text-gray-400 hover:text-[#FC5A11] transition-colors inline-flex items-center gap-1">
                                            <Plus className="w-3 h-3" /> podpostavka
                                        </button>
                                    </td>
                                </tr>
                            </Fragment>
                        ))}

                        {/* Totals */}
                        <tr className="border border-gray-300 font-bold">
                            <td className="border border-gray-300 p-2"></td>
                            <td className="border border-gray-300 p-2">SKUPAJ BREZ DDV</td>
                            <td className="border border-gray-300 p-2"></td>
                            <td className="border border-gray-300 p-2 text-right whitespace-nowrap">{eur(subtotal)}</td>
                            <td className="print:hidden"></td>
                        </tr>
                        {(offer.discountPct > 0) && (
                            <>
                                <tr className="border border-gray-300 font-bold">
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2">POPUST</td>
                                    <td className="border border-gray-300 p-2 text-right">{offer.discountPct}%</td>
                                    <td className="border border-gray-300 p-2 text-right whitespace-nowrap">{eur(discount)}</td>
                                    <td className="print:hidden"></td>
                                </tr>
                                <tr className="border border-gray-300 font-bold">
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2">OSNOVA ZA DDV</td>
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2 text-right whitespace-nowrap">{eur(base)}</td>
                                    <td className="print:hidden"></td>
                                </tr>
                            </>
                        )}
                        <tr className="border border-gray-300 font-bold">
                            <td className="border border-gray-300 p-2"></td>
                            <td className="border border-gray-300 p-2">DDV - 22%</td>
                            <td className="border border-gray-300 p-2"></td>
                            <td className="border border-gray-300 p-2 text-right whitespace-nowrap">{eur(vat)}</td>
                            <td className="print:hidden"></td>
                        </tr>
                        <tr className="border border-gray-300 font-bold">
                            <td className="border border-gray-300 p-2"></td>
                            <td className="border border-gray-300 p-2">SKUPAJ Z DDV</td>
                            <td className="border border-gray-300 p-2"></td>
                            <td className="border border-gray-300 p-2 text-right whitespace-nowrap">{eur(total)}</td>
                            <td className="print:hidden"></td>
                        </tr>
                    </tbody>
                </table>

                {/* Editor-only controls under the table */}
                <div className="print:hidden flex items-center gap-4 mb-6">
                    <button onClick={() => patch({ items: [...offer.items, { title: 'Nova postavka', subs: [{ desc: 'dostava in montaža', price: 0 }] }] })}
                        className="text-xs text-gray-400 hover:text-[#FC5A11] transition-colors inline-flex items-center gap-1">
                        <Plus className="w-3 h-3" /> nova postavka
                    </button>
                    <label className="text-xs text-gray-400 inline-flex items-center gap-2">
                        Popust %
                        <input
                            value={String(offer.discountPct)}
                            onChange={e => patch({ discountPct: parseFloat(e.target.value.replace(',', '.')) || 0 })}
                            className="w-12 text-right bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5 outline-none focus:border-[#FC5A11]"
                        />
                    </label>
                </div>

                {/* Terms + signature */}
                <div className="mt-8" style={{ fontSize: '12.5px' }}>
                    <p>Ponudba velja 10 dni</p>
                    <p>Pogoj Plačila: 60% pred pričetkom del, 40% po zaključku del posamezne postavke ponudbe.</p>
                    <p>Potrditev ponudbe velja plačan avans.</p>
                </div>
                <div className="mt-10 text-right" style={{ fontSize: '12.5px' }}>
                    <p>Žan Ketiš, mag. inž. arh.</p>
                    <p>direktor, Mizarstvo Pravi Kot d.o.o.</p>
                </div>

                {/* Bank footer */}
                <div className="mt-12 pt-3 border-t-2 border-[#FC5A11] text-center text-[#FC5A11]" style={{ fontSize: '10.5px' }}>
                    <b>B:</b> Nova Ljubljanska banka d.d. / <b>MŠ:</b> 9851313000 / <b>DŠ:</b> SI91795303 / <b>TR:</b> SI56 0284 3026 6336 863
                </div>
            </div>

            {/* Print isolation: only the sheet is printed */}
            <style>{`
                @media print {
                    @page { size: A4; margin: 12mm; }
                    body * { visibility: hidden; }
                    #offer-sheet, #offer-sheet * { visibility: visible; }
                    #offer-sheet { position: absolute; left: 0; top: 0; width: 100%; }
                    aside, header, nav { display: none !important; }
                }
            `}</style>
        </div>
    )
}
