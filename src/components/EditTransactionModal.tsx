'use client'

import { useState, useEffect } from 'react'
import { X, Loader2, Pencil } from 'lucide-react'
import { FinanceRow } from '@/lib/google-sheets'
import { parseEuropeanNumber } from '@/components/CFCacheManager'

interface EditTransactionModalProps {
    transaction: FinanceRow | null
    isOpen: boolean
    onClose: () => void
    onSaved: (oldId: string, updated: FinanceRow) => void
}

export function EditTransactionModal({ transaction, isOpen, onClose, onSaved }: EditTransactionModalProps) {
    const [date, setDate] = useState('')
    const [projectNum, setProjectNum] = useState('')
    const [description, setDescription] = useState('')
    const [transactionType, setTransactionType] = useState<'INCOME' | 'OUTCOME'>('OUTCOME')
    const [amount, setAmount] = useState('')
    const [notes, setNotes] = useState('')
    const [isSaving, setIsSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        if (transaction && isOpen) {
            setDate(transaction.date || '')
            setProjectNum(transaction.projectNumber === '-' ? '' : (transaction.projectNumber || ''))
            setDescription(transaction.description || '')
            const income = parseEuropeanNumber(transaction.income)
            const outcome = parseEuropeanNumber(transaction.outcome)
            setTransactionType(income > 0 ? 'INCOME' : 'OUTCOME')
            setAmount(String(income > 0 ? income : Math.abs(outcome) || ''))
            setNotes(transaction.notes || '')
            setError(null)
        }
    }, [transaction, isOpen])

    if (!isOpen || !transaction) return null

    const handleSave = async () => {
        setIsSaving(true)
        setError(null)
        try {
            const res = await fetch('/api/invoice/update', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: transaction.id,
                    date,
                    projectNumber: projectNum,
                    description,
                    transactionType,
                    amount,
                    notes,
                })
            })
            const json = await res.json()
            if (json.success && json.data) {
                if (json.warning) alert(json.warning)
                onSaved(transaction.id, {
                    id: json.data.id,
                    month: json.data.month,
                    projectNumber: json.data.projectNumber || '-',
                    date: json.data.date,
                    description: json.data.description,
                    income: json.data.income,
                    outcome: json.data.outcome,
                    currentBalance: transaction.currentBalance,
                    transactionUrl: transaction.transactionUrl,
                    notes: json.data.notes,
                })
                onClose()
            } else {
                setError(json.error || 'Failed to save changes')
            }
        } catch (e) {
            setError('Could not reach the server')
        } finally {
            setIsSaving(false)
        }
    }

    const inputClass = "w-full bg-background border border-border rounded-xl px-4 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all placeholder:text-muted-foreground/60"

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto" onClick={onClose}>
            <div
                className="bg-card w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden border border-border/50 animate-in fade-in zoom-in-95 duration-200"
                onClick={e => e.stopPropagation()}
            >
                <div className="flex justify-between items-center p-6 border-b border-border/50 bg-muted/10">
                    <div>
                        <h2 className="text-xl font-semibold tracking-tight flex items-center gap-2">
                            <Pencil className="w-5 h-5 text-primary" />
                            Edit Transaction
                        </h2>
                        <p className="text-sm text-muted-foreground mt-1">Changes sync to the database and Merged_finance.xlsx.</p>
                    </div>
                    <button onClick={onClose} className="p-2 rounded-full hover:bg-muted text-muted-foreground transition-colors">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="p-6 space-y-4">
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

                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Date</label>
                            <input value={date} onChange={e => setDate(e.target.value)} placeholder="DD.MM.YYYY" className={inputClass} />
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Amount</label>
                            <div className="relative">
                                <input value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" className={inputClass} />
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">€</span>
                            </div>
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Project #</label>
                        <input value={projectNum} onChange={e => setProjectNum(e.target.value)} placeholder="e.g. 013_KBIZ" className={inputClass} />
                    </div>

                    <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Description</label>
                        <input value={description} onChange={e => setDescription(e.target.value)} className={inputClass} />
                    </div>

                    <div className="space-y-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Note</label>
                        <input value={notes} onChange={e => setNotes(e.target.value)} className={inputClass} />
                    </div>

                    {error && (
                        <div className="text-sm text-red-600 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2.5">
                            {error}
                        </div>
                    )}

                    <div className="flex gap-3 pt-2">
                        <button onClick={onClose} className="flex-1 py-2.5 rounded-full border border-border text-sm font-medium text-muted-foreground hover:bg-muted transition-colors">
                            Cancel
                        </button>
                        <button
                            onClick={handleSave}
                            disabled={isSaving || !date || !description || !amount}
                            className="flex-1 py-2.5 rounded-full bg-primary text-primary-foreground text-sm font-semibold uppercase tracking-wider hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
                        >
                            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save changes'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    )
}
