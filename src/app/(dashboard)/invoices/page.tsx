import { syncFinanceSheet } from '@/lib/google-sheets'
import { InvoicesDashboard } from '@/components/InvoicesDashboard'
import { FileText, Download } from 'lucide-react'

// Allow fresh dynamic building without aggressive Vercel caching
export const dynamic = 'force-dynamic';

export default async function InvoicesPage() {
    // Syncs both the 2025 Google Sheet data AND the 2026 local XML bank export
    const result = await syncFinanceSheet()
    const data = (result?.success && result.data) ? result.data : []

    return (
        <>
            <header className="mb-10 flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
                <div>
                    <h1 className="text-3xl font-medium uppercase tracking-tight mb-2 flex items-center gap-3">
                        <FileText className="w-8 h-8 text-primary" />
                        All Transactions
                    </h1>
                    <p className="text-muted-foreground">A unified, searchable registry of all financial transactions.</p>
                </div>
                <a
                    href="/api/export/accountant"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold uppercase tracking-wider hover:opacity-90 transition-opacity shrink-0"
                >
                    <Download className="w-4 h-4" />
                    Export for accountant
                </a>
            </header>

            <InvoicesDashboard initialData={data} />
        </>
    )
}
