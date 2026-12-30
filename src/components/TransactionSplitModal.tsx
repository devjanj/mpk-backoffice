'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { FinanceRow } from '@/lib/google-sheets'
import { X, Plus, Trash2, ArrowRight, FileText, Loader2, UploadCloud } from 'lucide-react'
import imageCompression from 'browser-image-compression'
import { parseEuropeanNumber, patchCFCache } from '@/components/CFCacheManager'
import { drivePreviewUrl, isDocumentLink } from '@/lib/document-link'

const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

// One window for everything about a transaction: edit its fields (including
// which ledger it belongs to), attach or replace its document, and allocate its cost
// across projects.
export function TransactionSplitModal({
    transaction,
    existingSplits,
    isOpen,
    onClose,
    onSave,
    onSaved
}: {
    transaction: FinanceRow | null,
    existingSplits: any[],
    isOpen: boolean,
    onClose: () => void,
    onSave: () => void,
    onSaved?: (oldId: string, updated: FinanceRow) => void
}) {
    const router = useRouter()
    // ── Editable transaction details ──
    const [source, setSource] = useState<'BANK' | 'CF'>('BANK')
    const [transactionType, setTransactionType] = useState<'INCOME' | 'OUTCOME'>('OUTCOME')
    const [date, setDate] = useState('')
    const [amount, setAmount] = useState('')
    const [projectNum, setProjectNum] = useState('')
    const [description, setDescription] = useState('')
    const [notes, setNotes] = useState('')

    // ── Splits ──
    const [splits, setSplits] = useState<{ projectNumber: string, amount: string, note: string }[]>([])
    const [isSaving, setIsSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // ── Document ──
    const [file, setFile] = useState<File | null>(null)
    const [isDragging, setIsDragging] = useState(false)
    // Set once an upload succeeds, so a retry after a later failure can't upload twice
    const [attached, setAttached] = useState<{ fileLink: string, notes: string } | null>(null)
    const fileInputRef = useRef<HTMLInputElement>(null)

    const maxAmount = Math.abs(parseEuropeanNumber(amount)) || 0
    const currentAllocated = splits.reduce((sum, s) => sum + (parseFloat(s.amount.replace(',', '.')) || 0), 0)
    const remaining = maxAmount - currentAllocated

    const documentUrl = attached?.fileLink || (isDocumentLink(transaction?.transactionUrl) ? transaction!.transactionUrl : '')
    const previewUrl = drivePreviewUrl(documentUrl)

    useEffect(() => {
        setFile(null)
        setAttached(null)
        setIsDragging(false)
    }, [isOpen, transaction?.id])

    // Initialize state when modal opens
    useEffect(() => {
        if (isOpen && transaction) {
            const income = parseEuropeanNumber(transaction.income)
            const outcome = parseEuropeanNumber(transaction.outcome)
            const total = income > 0 ? income : Math.abs(outcome)

            setSource(transaction.source === 'CF' ? 'CF' : 'BANK')
            setTransactionType(income > 0 ? 'INCOME' : 'OUTCOME')
            setDate(transaction.date || '')
            setAmount(total ? String(total) : '')
            setProjectNum(transaction.projectNumber === '-' ? '' : (transaction.projectNumber || ''))
            setDescription(transaction.description || '')
            setNotes(transaction.notes || '')
            setError(null)

            if (existingSplits.length > 0) {
                setSplits(existingSplits.map(s => ({
                    projectNumber: s.projectNumber,
                    amount: Math.abs(s.amount).toString(),
                    note: s.note || ''
                })))
            } else {
                setSplits([{ projectNumber: '', amount: total.toString(), note: '' }])
            }
        }
    }, [isOpen, transaction, existingSplits])

    // Prevent background scroll when modal is open
    useEffect(() => {
        if (isOpen) {
            document.body.style.overflow = 'hidden'
        } else {
            document.body.style.overflow = 'unset'
        }
        return () => { document.body.style.overflow = 'unset' }
    }, [isOpen])

    const handleAddSplit = () => {
        setSplits([...splits, { projectNumber: '', amount: Math.max(0, remaining).toString(), note: '' }])
    }

    const handleRemoveSplit = (idx: number) => {
        setSplits(splits.filter((_, i) => i !== idx))
    }

    const handleUpdateSplit = (idx: number, field: string, value: string) => {
        const newSplits = [...splits]
        newSplits[idx] = { ...newSplits[idx], [field]: value }
        setSplits(newSplits)
    }

    if (!isOpen || !transaction) return null

    const detailsChanged = (() => {
        const origIncome = parseEuropeanNumber(transaction.income)
        const origOutcome = parseEuropeanNumber(transaction.outcome)
        const origTotal = origIncome > 0 ? origIncome : Math.abs(origOutcome)
        const origType = origIncome > 0 ? 'INCOME' : 'OUTCOME'
        const origProject = transaction.projectNumber === '-' ? '' : (transaction.projectNumber || '')
        const origSource = transaction.source === 'CF' ? 'CF' : 'BANK'
        return date !== (transaction.date || '')
            || Math.abs((parseEuropeanNumber(amount) || 0) - origTotal) > 0.005
            || transactionType !== origType
            || projectNum !== origProject
            || description !== (transaction.description || '')
            || notes !== (transaction.notes || '')
            || source !== origSource
    })()

    const selectFile = async (picked: File | undefined) => {
        if (!picked) return
        if (!DOCUMENT_TYPES.includes(picked.type)) {
            setError('Only PDF, JPEG, PNG or WebP files can be attached.')
            return
        }
        setError(null)
        if (picked.type.startsWith('image/')) {
            try {
                const compressed = await imageCompression(picked, { maxSizeMB: 2, maxWidthOrHeight: 2500, useWebWorker: true })
                picked = new File([compressed], picked.name, { type: compressed.type })
            } catch (e) {
                console.error('Image compression failed, attaching the original:', e)
            }
        }
        setFile(picked)
    }

    const publish = (updated: FinanceRow) => {
        patchCFCache(transaction.id, updated)
        if (onSaved) onSaved(transaction.id, updated)
        else router.refresh()
    }

    // An upload that succeeded stays attached even if the rest wasn't saved
    const handleClose = () => {
        if (attached) publish({ ...transaction, transactionUrl: attached.fileLink, notes: attached.notes })
        onClose()
    }

    const handleSave = async () => {
        if (remaining < -0.01) {
            setError(`You have allocated €${Math.abs(remaining).toFixed(2)} MORE than the transaction amount. Please adjust.`)
            return
        }
        if (!date || !description || !maxAmount) {
            setError('Date, description and a non-zero amount are required.')
            return
        }

        setIsSaving(true)
        setError(null)
        try {
            let finalId = transaction.id
            let doc = attached

            // 1. Upload the document first: it doesn't change the row's id, so a
            //    failure here leaves everything as it was
            if (file && !doc) {
                const formData = new FormData()
                formData.append('id', transaction.id)
                formData.append('file', file)
                if (documentUrl) formData.append('replaces', documentUrl)
                const res = await fetch('/api/invoice/attach', { method: 'POST', body: formData })
                const json = await res.json()
                if (!json.success || !json.data) {
                    setError(json.error || 'Failed to attach the document')
                    setIsSaving(false)
                    return
                }
                if (json.warning) alert(json.warning)
                doc = json.data as { fileLink: string, notes: string }
                setAttached(doc)
                setFile(null)
            }

            // Attaching can move text from the link field into the note; keep that
            // unless the note was edited here
            const finalNotes = doc && notes === (transaction.notes || '') ? doc.notes : notes
            let updatedRow: FinanceRow = doc
                ? { ...transaction, transactionUrl: doc.fileLink, notes: finalNotes }
                : { ...transaction }

            // 2. Save the transaction details if they changed
            if (detailsChanged) {
                const res = await fetch('/api/invoice/update', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: transaction.id,
                        source,
                        date,
                        projectNumber: projectNum,
                        description,
                        transactionType,
                        amount,
                        notes: finalNotes,
                    })
                })
                const json = await res.json()
                if (!json.success || !json.data) {
                    setError(json.error || 'Failed to save transaction details')
                    setIsSaving(false)
                    return
                }
                if (json.warning) alert(json.warning)
                finalId = json.data.id
                updatedRow = {
                    id: json.data.id,
                    source: json.data.source,
                    month: json.data.month,
                    projectNumber: json.data.projectNumber || '-',
                    date: json.data.date,
                    description: json.data.description,
                    income: json.data.income,
                    outcome: json.data.outcome,
                    currentBalance: transaction.currentBalance,
                    transactionUrl: updatedRow.transactionUrl,
                    notes: json.data.notes,
                }
            }

            // 3. Save the project allocations under the (possibly re-keyed) row id
            const validSplits = splits.filter(sp => sp.projectNumber && sp.amount).map(sp => ({
                projectNumber: sp.projectNumber,
                amount: parseFloat(sp.amount.replace(',', '.')),
                note: sp.note
            }))

            if (validSplits.length > 0 || existingSplits.length > 0) {
                await fetch('/api/transaction-splits', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        transactionHash: finalId,
                        splits: validSplits
                    })
                })
            }

            if (detailsChanged || doc) publish(updatedRow)
            onSave() // refresh splits in the parent
            onClose()
        } catch (e) {
            setError('Failed to save — could not reach the server')
        }
        setIsSaving(false)
    }

    const inputClass = "w-full bg-background border border-border/50 text-foreground text-sm rounded-xl px-3 py-2 outline-none focus:border-primary transition-all"
    const labelClass = "text-[10px] uppercase font-bold text-muted-foreground ml-1"

    return (
        <AnimatePresence>
            <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm"
            >
                <motion.div
                    initial={{ scale: 0.95, y: 20 }}
                    animate={{ scale: 1, y: 0 }}
                    exit={{ scale: 0.95, y: 20 }}
                    className={`bg-card w-full ${previewUrl ? 'max-w-6xl' : 'max-w-2xl'} rounded-3xl border border-border/50 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] transition-all duration-300`}
                >
                    <div className="p-6 border-b border-border/50 flex items-center justify-between bg-muted/20">
                        <div>
                            <h2 className="text-xl font-bold">Transaction</h2>
                            <p className="text-sm text-muted-foreground mt-1">Edit the details and allocate costs across projects.</p>
                        </div>
                        <button onClick={handleClose} className="p-2 hover:bg-muted text-muted-foreground hover:text-foreground rounded-full transition-colors">
                            <X className="w-5 h-5" />
                        </button>
                    </div>

                    <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
                        <div className={`flex flex-col flex-1 overflow-y-auto ${previewUrl ? 'md:w-1/2 md:border-r border-border/50' : 'w-full'}`}>
                            <div className="p-6 space-y-6 flex-1">
                                {/* ── Details ── */}
                                <div className="space-y-4">
                                    <div className="flex justify-between items-center">
                                        <h3 className="font-semibold text-sm uppercase tracking-wide text-muted-foreground">Details</h3>
                                        <div className="flex p-1 bg-muted rounded-xl">
                                            <button
                                                onClick={() => setSource('BANK')}
                                                className={`px-4 py-1.5 rounded-lg text-xs font-medium transition-all ${source === 'BANK' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                                            >
                                                Bank (Main)
                                            </button>
                                            <button
                                                onClick={() => setSource('CF')}
                                                className={`px-4 py-1.5 rounded-lg text-xs font-medium transition-all ${source === 'CF' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                                            >
                                                CF (Cash)
                                            </button>
                                        </div>
                                    </div>

                                    <div className="flex p-1 bg-muted rounded-xl w-full">
                                        <button
                                            onClick={() => setTransactionType('INCOME')}
                                            className={`flex-1 py-1.5 rounded-lg text-sm font-medium transition-all ${transactionType === 'INCOME' ? 'bg-emerald-500/10 text-emerald-700 shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                                        >
                                            Income (+)
                                        </button>
                                        <button
                                            onClick={() => setTransactionType('OUTCOME')}
                                            className={`flex-1 py-1.5 rounded-lg text-sm font-medium transition-all ${transactionType === 'OUTCOME' ? 'bg-red-500/10 text-red-600 shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                                        >
                                            Outcome (-)
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label className={labelClass}>Date</label>
                                            <input value={date} onChange={e => setDate(e.target.value)} placeholder="DD.MM.YYYY" className={inputClass} />
                                        </div>
                                        <div className="space-y-1">
                                            <label className={labelClass}>Amount (€)</label>
                                            <input value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" className={inputClass} />
                                        </div>
                                    </div>
                                    <div className="space-y-1">
                                        <label className={labelClass}>Project #</label>
                                        <input value={projectNum} onChange={e => setProjectNum(e.target.value)} placeholder="e.g. 013_KBIZ" className={inputClass} />
                                    </div>
                                    <div className="space-y-1">
                                        <label className={labelClass}>Description</label>
                                        <input value={description} onChange={e => setDescription(e.target.value)} className={inputClass} />
                                    </div>
                                    <div className="space-y-1">
                                        <label className={labelClass}>Note</label>
                                        <input value={notes} onChange={e => setNotes(e.target.value)} className={inputClass} />
                                    </div>
                                </div>

                                {/* ── Document ── */}
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept={DOCUMENT_TYPES.join(',')}
                                    className="hidden"
                                    onChange={e => { selectFile(e.target.files?.[0]); e.target.value = '' }}
                                />
                                {!attached && (
                                    <div className="space-y-3 pt-6 border-t border-border/50">
                                        <h3 className="font-semibold text-sm uppercase tracking-wide text-muted-foreground">Document</h3>
                                        {file ? (
                                            <div className="flex items-center gap-3 bg-muted/30 p-3 rounded-2xl border border-border/50">
                                                <FileText className="w-5 h-5 text-primary shrink-0" />
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-sm font-medium truncate">{file.name}</p>
                                                    <p className="text-xs text-muted-foreground">{documentUrl ? 'Replaces the current document when you save' : 'Uploads when you save'}</p>
                                                </div>
                                                <button
                                                    onClick={() => setFile(null)}
                                                    disabled={isSaving}
                                                    title="Remove file"
                                                    className="p-2 text-red-500 hover:bg-red-500/10 rounded-xl transition-colors disabled:opacity-30"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            </div>
                                        ) : (
                                            <button
                                                onClick={() => fileInputRef.current?.click()}
                                                onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
                                                onDragLeave={() => setIsDragging(false)}
                                                onDrop={e => { e.preventDefault(); setIsDragging(false); selectFile(e.dataTransfer.files?.[0]) }}
                                                className={`w-full py-5 border border-dashed rounded-2xl flex flex-col items-center gap-1.5 text-sm font-medium transition-all ${isDragging ? 'border-primary bg-primary/5 text-foreground' : 'border-border text-muted-foreground hover:bg-muted/30 hover:text-foreground'}`}
                                            >
                                                <UploadCloud className="w-5 h-5" />
                                                {documentUrl ? 'Replace PDF or photo' : 'Attach PDF or photo'}
                                                <span className="text-xs font-normal">Click to choose, or drop the file here</span>
                                            </button>
                                        )}
                                    </div>
                                )}

                                {/* ── Project allocations ── */}
                                <div className="space-y-4 pt-2 border-t border-border/50">
                                    <div className="flex justify-between items-center mb-2 pt-4">
                                        <h3 className="font-semibold text-sm uppercase tracking-wide text-muted-foreground">Project Allocations</h3>
                                        <div className={`text-sm font-bold px-3 py-1 rounded-full ${remaining === 0 ? 'bg-emerald-500/10 text-emerald-700' : remaining < 0 ? 'bg-red-500/10 text-red-500' : 'bg-primary/10 text-primary'}`}>
                                            {remaining === 0 ? 'Perfectly Split' : remaining < 0 ? `Over by €${Math.abs(remaining).toFixed(2)}` : `€${remaining.toFixed(2)} Remaining`}
                                        </div>
                                    </div>

                                    {splits.map((split, i) => (
                                        <motion.div
                                            initial={{ opacity: 0, x: -10 }}
                                            animate={{ opacity: 1, x: 0 }}
                                            key={i}
                                            className="flex items-center gap-3 bg-muted/30 p-3 rounded-2xl border border-border/50"
                                        >
                                            <div className="flex-1 space-y-1">
                                                <label className={labelClass}>Project #</label>
                                                <input
                                                    value={split.projectNumber}
                                                    onChange={(e) => handleUpdateSplit(i, 'projectNumber', e.target.value)}
                                                    placeholder="e.g. 238"
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="w-32 space-y-1">
                                                <label className={labelClass}>Amount (€)</label>
                                                <input
                                                    value={split.amount}
                                                    onChange={(e) => handleUpdateSplit(i, 'amount', e.target.value)}
                                                    placeholder="0.00"
                                                    className={inputClass}
                                                />
                                            </div>
                                            <div className="flex-1 space-y-1">
                                                <label className={labelClass}>Note (Optional)</label>
                                                <input
                                                    value={split.note}
                                                    onChange={(e) => handleUpdateSplit(i, 'note', e.target.value)}
                                                    placeholder="Material costs..."
                                                    className={inputClass}
                                                />
                                            </div>
                                            <button
                                                onClick={() => handleRemoveSplit(i)}
                                                disabled={splits.length === 1}
                                                className="mt-5 p-2 text-red-500 hover:bg-red-500/10 rounded-xl transition-colors disabled:opacity-30"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </motion.div>
                                    ))}

                                    <button
                                        onClick={handleAddSplit}
                                        className="w-full py-3 border border-dashed border-border flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground hover:bg-muted/30 hover:text-foreground rounded-2xl transition-all"
                                    >
                                        <Plus className="w-4 h-4" /> Add Split Target
                                    </button>
                                </div>

                                {error && (
                                    <div className="text-sm text-red-600 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2.5">
                                        {error}
                                    </div>
                                )}
                            </div>

                            <div className="p-6 border-t border-border/50 bg-muted/10 flex justify-end gap-3 shrink-0">
                                <button
                                    onClick={handleClose}
                                    className="px-6 py-2.5 rounded-full font-medium text-muted-foreground hover:bg-muted transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleSave}
                                    disabled={isSaving || remaining < 0}
                                    className="px-6 py-2.5 rounded-full font-semibold text-sm uppercase tracking-wider bg-primary text-primary-foreground hover:bg-primary/90 transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : (
                                        <>Save <ArrowRight className="w-4 h-4" /></>
                                    )}
                                </button>
                            </div>
                        </div>

                        {/* Right Side: Preview Iframe */}
                        {previewUrl && (
                            <div className="w-full md:w-1/2 bg-muted/20 flex flex-col h-[50vh] md:h-auto shrink-0 md:shrink">
                                <div className="flex items-center justify-between p-4 border-b border-border/50 bg-card shrink-0">
                                    <span className="text-sm font-semibold text-muted-foreground flex items-center gap-2">
                                        <FileText className="w-4 h-4" /> Attached Document
                                    </span>
                                    <a href={documentUrl} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline flex items-center gap-1">
                                        Open in new tab <ArrowRight className="w-3 h-3" />
                                    </a>
                                </div>
                                <iframe
                                    src={previewUrl}
                                    className="w-full flex-1 border-none bg-black/5"
                                    allow="autoplay"
                                />
                            </div>
                        )}
                    </div>
                </motion.div>
            </motion.div>
        </AnimatePresence>
    )
}
