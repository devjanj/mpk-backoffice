'use client'

import { useState, useMemo, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import Link from 'next/link'
import { Search, Star, X, RefreshCw, MapPin, Clock, Ruler, ExternalLink, Undo2, FileText } from 'lucide-react'

type Lead = {
    id: string
    externalId: number
    title: string
    customerName: string
    location: string
    region: string
    timeframe: string
    category: string
    projectSize: string
    description: string
    dateLabel: string
    isNew: boolean
    aiRelevant: boolean | null
    aiReason: string
    status: string
    firstSeenAt: string
    lastSeenAt: string
}

const STALE_MS = 30 * 60 * 1000 // auto-refresh from mojmojster when older than 30 min

export function LeadsDashboard({ initialLeads, lastSyncIso }: { initialLeads: Lead[], lastSyncIso: string | null }) {
    const router = useRouter()
    const [leads, setLeads] = useState<Lead[]>(initialLeads)
    const [tab, setTab] = useState<'NEW' | 'INTERESTING' | 'FILTERED' | 'DISMISSED'>('NEW')
    const [searchQuery, setSearchQuery] = useState('')
    const [isSyncing, setIsSyncing] = useState(false)
    const [syncMessage, setSyncMessage] = useState<string | null>(null)
    const [expandedId, setExpandedId] = useState<string | null>(null)
    const autoSyncDone = useRef(false)

    const runSync = async (silent = false) => {
        setIsSyncing(true)
        if (!silent) setSyncMessage(null)
        try {
            const res = await fetch('/api/leads/sync', { method: 'POST' })
            const json = await res.json()
            if (json.success) {
                setSyncMessage(`Synced: ${json.scanned} inquiries scanned, ${json.created} new, ${json.classified} AI-triaged`)
                router.refresh()
            } else {
                setSyncMessage(`Sync failed: ${json.error}`)
            }
        } catch {
            setSyncMessage('Sync failed: could not reach the server')
        } finally {
            setIsSyncing(false)
        }
    }

    // Keep local state in step with fresh server renders
    useEffect(() => { setLeads(initialLeads) }, [initialLeads])

    // Auto-sync in the background when the data is stale
    useEffect(() => {
        if (autoSyncDone.current) return
        autoSyncDone.current = true
        const stale = !lastSyncIso || (Date.now() - new Date(lastSyncIso).getTime()) > STALE_MS
        if (stale) runSync(true)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const setStatus = async (lead: Lead, status: string) => {
        setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, status } : l))
        try {
            const res = await fetch('/api/leads/status', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: lead.id, status })
            })
            const json = await res.json()
            if (!json.success) throw new Error(json.error)
        } catch {
            setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, status: lead.status } : l))
            alert('Failed to update lead status')
        }
    }

    // AI triage sorts NEW leads into the real list vs the filtered-out pile
    const inTab = (l: Lead, t: string) => {
        if (t === 'NEW') return l.status === 'NEW' && l.aiRelevant !== false
        if (t === 'FILTERED') return l.status === 'NEW' && l.aiRelevant === false
        return l.status === t
    }

    const counts = useMemo(() => ({
        NEW: leads.filter(l => inTab(l, 'NEW')).length,
        INTERESTING: leads.filter(l => inTab(l, 'INTERESTING')).length,
        FILTERED: leads.filter(l => inTab(l, 'FILTERED')).length,
        DISMISSED: leads.filter(l => inTab(l, 'DISMISSED')).length,
    }), [leads])

    const visible = useMemo(() => {
        const q = searchQuery.toLowerCase()
        return leads
            .filter(l => inTab(l, tab))
            .filter(l =>
                l.title.toLowerCase().includes(q) ||
                l.location.toLowerCase().includes(q) ||
                l.region.toLowerCase().includes(q) ||
                l.category.toLowerCase().includes(q) ||
                l.description.toLowerCase().includes(q)
            )
    }, [leads, tab, searchQuery])

    const lastSyncLabel = lastSyncIso ? new Date(lastSyncIso).toLocaleString('sl-SI') : 'never'

    return (
        <div className="space-y-6">
            {/* Toolbar */}
            <div className="bg-card border border-border/50 p-6 rounded-3xl shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="relative w-full md:max-w-md">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                    <input
                        type="text"
                        placeholder="Search by title, location, category..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full bg-background border border-border/50 text-foreground text-sm rounded-xl pl-10 pr-4 py-3 outline-none focus:border-primary transition-all shadow-sm"
                    />
                </div>
                <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground whitespace-nowrap hidden md:block">Last sync: {lastSyncLabel}</span>
                    <button
                        onClick={() => runSync()}
                        disabled={isSyncing}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold uppercase tracking-wider hover:opacity-90 transition-opacity disabled:opacity-60 whitespace-nowrap"
                    >
                        <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                        {isSyncing ? 'Syncing...' : 'Refresh from MojMojster'}
                    </button>
                </div>
            </div>

            {syncMessage && (
                <div className="text-sm text-muted-foreground bg-muted/40 border border-border/50 rounded-xl px-4 py-2.5">
                    {syncMessage}
                </div>
            )}

            {/* Tabs */}
            <div className="flex p-1 bg-muted rounded-xl w-full md:w-auto md:inline-flex">
                {([['NEW', 'New'], ['INTERESTING', 'Interesting'], ['FILTERED', 'Filtered out'], ['DISMISSED', 'Dismissed']] as const).map(([key, label]) => (
                    <button
                        key={key}
                        onClick={() => setTab(key)}
                        className={`flex-1 md:flex-none px-5 py-2 rounded-lg text-sm font-medium transition-all ${tab === key ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                    >
                        {label} <span className="text-xs text-muted-foreground ml-1">({counts[key]})</span>
                    </button>
                ))}
            </div>

            {/* Lead cards */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <AnimatePresence mode="popLayout">
                    {visible.map(lead => (
                        <motion.div
                            layout
                            key={lead.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.97 }}
                            transition={{ duration: 0.15 }}
                            className="bg-card border border-border/50 rounded-3xl p-6 shadow-sm hover:shadow-md transition-shadow flex flex-col"
                        >
                            <div className="flex justify-between items-start gap-3 mb-2">
                                <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h3 className="font-semibold text-lg leading-snug">{lead.title}</h3>
                                        {lead.isNew && <span className="bg-primary text-primary-foreground px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider">Novo</span>}
                                    </div>
                                    <p className="text-sm text-muted-foreground mt-0.5">{lead.customerName}{lead.dateLabel ? ` · ${lead.dateLabel}` : ''}</p>
                                </div>
                                {lead.category && (
                                    <span className="bg-muted text-foreground/80 px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap shrink-0">{lead.category}</span>
                                )}
                            </div>

                            {lead.aiRelevant === false && lead.aiReason && (
                                <div className="text-xs text-muted-foreground bg-muted/60 border border-border/50 rounded-lg px-3 py-1.5 mb-3 inline-block w-fit">
                                    AI: {lead.aiReason}
                                </div>
                            )}
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground mb-3">
                                {(lead.region || lead.location) && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{lead.region || lead.location}</span>}
                                {lead.timeframe && <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{lead.timeframe}</span>}
                                {lead.projectSize && <span className="inline-flex items-center gap-1"><Ruler className="w-3.5 h-3.5" />{lead.projectSize}</span>}
                            </div>

                            {lead.description && (
                                <p
                                    onClick={() => setExpandedId(expandedId === lead.id ? null : lead.id)}
                                    className={`text-sm text-foreground/80 cursor-pointer mb-4 ${expandedId === lead.id ? '' : 'line-clamp-3'}`}
                                >
                                    {lead.description}
                                </p>
                            )}

                            <div className="flex items-center gap-2 mt-auto pt-2">
                                <Link
                                    href={`/leads/offer/${lead.id}`}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity"
                                >
                                    <FileText className="w-3.5 h-3.5" /> Draft offer
                                </Link>
                                {lead.status !== 'INTERESTING' && (
                                    <button
                                        onClick={() => setStatus(lead, 'INTERESTING')}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-accent text-accent-foreground text-xs font-semibold hover:opacity-85 transition-opacity"
                                    >
                                        <Star className="w-3.5 h-3.5" /> Interesting
                                    </button>
                                )}
                                {lead.status !== 'DISMISSED' && (
                                    <button
                                        onClick={() => setStatus(lead, 'DISMISSED')}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-muted text-muted-foreground text-xs font-semibold hover:text-foreground transition-colors"
                                    >
                                        <X className="w-3.5 h-3.5" /> Dismiss
                                    </button>
                                )}
                                {lead.status !== 'NEW' && (
                                    <button
                                        onClick={() => setStatus(lead, 'NEW')}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-muted text-muted-foreground text-xs font-semibold hover:text-foreground transition-colors"
                                    >
                                        <Undo2 className="w-3.5 h-3.5" /> Back to New
                                    </button>
                                )}
                                <a
                                    href="https://www.mojmojster.net/obrtnik/list_craftsmans_inquiries?inqtype=showNewInquiries"
                                    target="_blank"
                                    rel="noreferrer"
                                    className="ml-auto inline-flex items-center gap-1 text-xs text-primary hover:underline"
                                    title={`Open on MojMojster (project ID ${lead.externalId})`}
                                >
                                    Respond on MojMojster <ExternalLink className="w-3 h-3" />
                                </a>
                            </div>
                        </motion.div>
                    ))}
                </AnimatePresence>

                {visible.length === 0 && (
                    <div className="col-span-full text-center py-16 text-muted-foreground bg-card border border-border/50 rounded-3xl">
                        {leads.length === 0
                            ? 'No leads yet — hit "Refresh from MojMojster" to pull the current inquiries.'
                            : 'Nothing here matching your filters.'}
                    </div>
                )}
            </div>
        </div>
    )
}
