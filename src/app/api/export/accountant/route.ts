import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import ExcelJS from 'exceljs'
import { getSession } from '@/lib/session'

export const maxDuration = 60;

// Generates a clean spreadsheet for the accountant straight from the database:
// Banka + CF ledgers with derived running balances, plus employee work records.
export async function GET() {
    const session = await getSession()
    if (!session?.authenticated || session.role !== 'admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const [transactions, employeeWork] = await Promise.all([
            prisma.transaction.findMany({ orderBy: { sortIndex: 'asc' } }),
            prisma.employeeWork.findMany({ orderBy: { date: 'asc' }, include: { allocations: true } }),
        ])

        const workbook = new ExcelJS.Workbook()
        workbook.creator = 'MPK Backoffice'
        workbook.created = new Date()

        const moneyFmt = '#,##0.00 €'

        for (const source of ['BANK', 'CF'] as const) {
            const sheet = workbook.addWorksheet(source === 'BANK' ? 'Banka' : 'CF')
            sheet.columns = [
                { header: 'Datum', key: 'date', width: 12 },
                { header: 'Projekt', key: 'project', width: 14 },
                { header: 'Opis', key: 'desc', width: 46 },
                { header: 'Prihodek', key: 'income', width: 14, style: { numFmt: moneyFmt } },
                { header: 'Odhodek', key: 'outcome', width: 14, style: { numFmt: moneyFmt } },
                { header: 'Stanje', key: 'balance', width: 14, style: { numFmt: moneyFmt } },
                { header: 'Dokument', key: 'link', width: 40 },
                { header: 'Opomba', key: 'note', width: 24 },
            ]
            sheet.getRow(1).font = { bold: true }

            let balance = 0
            for (const t of transactions.filter(t => t.source === source)) {
                balance += (t.income || 0) - Math.abs(t.outcome || 0)
                sheet.addRow({
                    date: t.dateStr,
                    project: t.projectNumber,
                    desc: t.description,
                    income: t.income ?? null,
                    outcome: t.outcome ?? null,
                    balance,
                    link: t.fileLink || '',
                    note: t.notes || '',
                })
            }
        }

        const empSheet = workbook.addWorksheet('Zaposleni')
        empSheet.columns = [
            { header: 'Datum', key: 'date', width: 12 },
            { header: 'Ime', key: 'name', width: 14 },
            { header: 'Ure', key: 'hours', width: 8, style: { numFmt: '0.00' } },
            { header: 'Urna postavka', key: 'rate', width: 14, style: { numFmt: moneyFmt } },
            { header: 'Dodatni stroški', key: 'extra', width: 14, style: { numFmt: moneyFmt } },
            { header: 'Skupaj', key: 'total', width: 14, style: { numFmt: moneyFmt } },
            { header: 'Projekt', key: 'project', width: 30 },
            { header: 'Opis', key: 'desc', width: 30 },
        ]
        empSheet.getRow(1).font = { bold: true }

        for (const w of employeeWork) {
            const d = new Date(w.date)
            empSheet.addRow({
                date: `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`,
                name: w.employeeName,
                hours: w.hours,
                rate: w.payRate,
                extra: w.extraCosts || 0,
                total: (w.hours * w.payRate) + (w.extraCosts || 0),
                project: w.projectNumber || '-',
                desc: w.description || '-',
            })
        }

        const buffer = await workbook.xlsx.writeBuffer()

        const today = new Date()
        const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

        return new NextResponse(Buffer.from(buffer), {
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="MPK_racunovodstvo_${stamp}.xlsx"`,
            }
        })
    } catch (error: any) {
        console.error('[Accountant Export] Failed:', error)
        return NextResponse.json({ error: error.message || 'Export failed' }, { status: 500 })
    }
}
