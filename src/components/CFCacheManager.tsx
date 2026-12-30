'use client'

import { useEffect } from "react"
import type { FinanceRow } from "@/lib/google-sheets"

export function parseEuropeanNumber(str: string): number {
    if (!str) return 0
    let cleaned = str.replace(/[^0-9.,-]/g, '')
    const lastComma = cleaned.lastIndexOf(',')
    const lastDot = cleaned.lastIndexOf('.')

    if (lastComma > lastDot) {
        cleaned = cleaned.replace(/\./g, '').replace(',', '.')
    } else if (lastDot > lastComma) {
        cleaned = cleaned.replace(/,/g, '')
    } else if (lastComma !== -1 && lastDot === -1) {
        cleaned = cleaned.replace(',', '.')
    }
    return parseFloat(cleaned) || 0
}

// Pages merge CF rows from this localStorage cache, so it has to follow edits,
// attached documents and deletes.
export function patchCFCache(oldId: string, updated: FinanceRow | null) {
    try {
        const cfAllStr = localStorage.getItem('cf_all_data')
        if (!cfAllStr) return
        let cfAll = JSON.parse(cfAllStr)
        if (!Array.isArray(cfAll)) return
        if (updated === null) {
            cfAll = cfAll.filter((c: any) => c.id !== oldId)
        } else {
            cfAll = cfAll.map((c: any) => c.id === oldId ? {
                ...c,
                id: updated.id,
                month: updated.month,
                projectNumber: updated.projectNumber,
                date: updated.date,
                description: updated.description,
                income: updated.income,
                outcome: updated.outcome,
                note: updated.notes,
                notes: updated.notes,
                invoiceUrl: updated.transactionUrl,
                transactionUrl: updated.transactionUrl,
            } : c)
        }
        localStorage.setItem('cf_all_data', JSON.stringify(cfAll))
    } catch (e) {
        console.error('Failed to patch CF cache', e)
    }
}

export function CFCacheManager({ currentBalanceStr, historyData, allData }: { currentBalanceStr: string, historyData: any[], allData?: any[] }) {
    useEffect(() => {
        if (!currentBalanceStr) return

        const num = parseEuropeanNumber(currentBalanceStr)
        localStorage.setItem('cf_balance_num', num.toString())
        localStorage.setItem('cf_history', JSON.stringify(historyData || []))

        if (allData && allData.length > 0) {
            localStorage.setItem('cf_all_data', JSON.stringify(allData))
        }
    }, [currentBalanceStr, historyData, allData])

    return null
}
