import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { uploadInvoiceDocument } from '@/lib/google-drive'
import { appendInvoiceToSheet } from '@/lib/google-sheets'
import { insertTransaction, markTransactionSheetSynced } from '@/lib/transactions'
import { parseEuropeanNumberHelper } from '@/lib/xml-parser'

export const maxDuration = 60; // Extend Vercel timeout limit to 60 seconds

export async function POST(req: Request) {
    try {
        const formData = await req.formData()
        const file = formData.get('file') as File | null
        const source = formData.get('source') as string // 'BANK' or 'CF'
        const transactionType = formData.get('transactionType') as string // 'INCOME' or 'OUTCOME'
        const date = formData.get('date') as string
        const projectNumber = formData.get('projectNum') as string
        const amount = formData.get('amount') as string
        const tax = formData.get('tax') as string
        const description = formData.get('description') as string
        const shortDescription = formData.get('shortDescription') as string

        if (!source || !amount || !description) {
            return NextResponse.json({ error: 'Missing required invoice fields' }, { status: 400 })
        }

        let driveFileId: string | null = null
        let driveFileLink: string | null = null

        // 1. Upload File to Google Drive if present
        if (file) {
            const uploaded = await uploadInvoiceDocument(file, date, source)
            driveFileId = uploaded.fileId
            driveFileLink = uploaded.link
            console.log(`[Invoice Save] Upload successful! Drive ID: ${driveFileId}`)
        }

        // 2. Parse Numeric Values dynamically depending on Income vs Outcome
        // Uses European parsing since frontend or AI might send "1.442,13"
        const rawAmount = parseEuropeanNumberHelper(amount) || 0
        const parsedAmount = transactionType === 'INCOME' ? Math.abs(rawAmount) : -Math.abs(rawAmount)

        const parsedTax = parseEuropeanNumberHelper(tax) || 0

        // Convert DD.MM.YYYY String to native DateTime for Prisma sortability
        let parsedDate = new Date()
        if (date) {
            const parts = date.split('.')
            if (parts.length === 3) {
                parsedDate = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]))
            }
        }

        // 3. Save to PostgreSQL — the ledger row (primary store) plus the Invoice file record
        console.log(`[Invoice Save] Writing ledger transaction to PostgreSQL -> ${source}`)
        const transactionRecord = await insertTransaction({
            source: source === 'CF' ? 'CF' : 'BANK',
            dateStr: date || '',
            projectNumber: projectNumber || '',
            description,
            amount: parsedAmount,
            taxAmount: parsedTax,
            fileLink: driveFileLink || '',
            notes: shortDescription || ''
        })

        const invoiceRecord = await prisma.invoice.create({
            data: {
                source: source,
                projectNumber: projectNumber || 'N/A',
                description: description,
                amount: parsedAmount,
                taxAmount: parsedTax,
                type: parsedAmount >= 0 ? 'INCOME' : 'OUTCOME',
                date: parsedDate,
                driveFileId: driveFileId,
                driveFileLink: driveFileLink
            }
        })

        // 4. Mirror the row into Merged_finance.xlsx on Drive (master file the user keeps)
        let sheetWarning: string | null = null
        try {
            await appendInvoiceToSheet({
                source,
                date,
                projectNumber,
                description,
                shortDescription,
                parsedAmount,
                driveFileLink: driveFileLink || null
            })
            console.log(`[Invoice Save] Appended to Merged_finance.xlsx -> ${source}`)
        } catch (excelErr: any) {
            console.error("[Invoice Save] Excel append failed:", excelErr)
            sheetWarning = 'Saved to the database, but appending to Merged_finance.xlsx failed — the row is flagged for re-sync.'
            try {
                await markTransactionSheetSynced(transactionRecord.id, false)
            } catch (flagErr) {
                console.error("[Invoice Save] Could not flag transaction as unsynced:", flagErr)
            }
        }

        return NextResponse.json({ success: true, data: invoiceRecord, warning: sheetWarning })

    } catch (error: any) {
        console.error('[Invoice Save] Fatal Error:', error)
        return NextResponse.json({ error: error.message || 'Failed to save invoice context and file to Drive' }, { status: 500 })
    }
}
