'use server'

import { driveClient } from '@/lib/google'
import prisma from '@/lib/prisma'
import ExcelJS from 'exceljs'
import { Readable } from 'stream'
import { parseEuropeanNumberHelper, formatEuropeanNumberHelper } from './xml-parser'
import { isDocumentLink } from './document-link'

function formatMonthLabel(m: string): string {
    if (!m) return m
    const parts = m.split('.')
    if (parts.length >= 2) {
        const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
        const monthNum = parseInt(parts[0]) - 1
        if (monthNum >= 0 && monthNum <= 11) {
            return monthNames[monthNum]
        }
    }
    return m
}

function parseExcelDateToTimestamp(dateStr: string): number {
    if (!dateStr) return 0
    const parts = String(dateStr).trim().split('.')
    if (parts.length === 3) {
        return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0])).valueOf()
    }
    return 0
}

export async function findFinanceSheetId(): Promise<string | null> {
    if (process.env.GOOGLE_SHEET_ID) {
        return process.env.GOOGLE_SHEET_ID
    }

    try {
        // Search the drive for the specific file name the user provided
        const response = await driveClient.files.list({
            q: "name = 'Merged_finance.xlsx' and trashed = false",
            fields: 'files(id, name)',
            supportsAllDrives: true,
            includeItemsFromAllDrives: true, // For list queries, this is also requested
        })

        const files = response.data.files
        if (files && files.length > 0) {
            return files[0].id || null
        }
        return null
    } catch (error) {
        console.error('Error finding finance sheet:', error)
        return null
    }
}

export type FinanceRow = {
    id: string;
    source?: string; // "BANK" | "CF"
    month: string;
    projectNumber: string;
    date: string;
    description: string;
    income: string;
    outcome: string;
    currentBalance: string;
    transactionUrl: string;
    notes: string;
}

export async function syncFinanceSheet(): Promise<{ success: boolean; data?: FinanceRow[]; error?: string }> {
    try {
        const records = await prisma.transaction.findMany({
            where: { source: 'BANK' },
            orderBy: { sortIndex: 'asc' }
        })

        const data: FinanceRow[] = records.map(r => ({
            id: r.legacyHash,
            source: 'BANK',
            month: r.monthLabel,
            projectNumber: r.projectNumber,
            date: r.dateStr,
            description: r.description,
            income: r.incomeRaw,
            outcome: r.outcomeRaw,
            currentBalance: '',
            transactionUrl: r.fileLink,
            notes: r.notes,
        }))

        // Running balance is always derived, never stored, so chronological inserts can't corrupt it
        let runningBalance = 0
        for (const row of data) {
            const inc = parseEuropeanNumberHelper(row.income) || 0
            const out = parseEuropeanNumberHelper(row.outcome) || 0
            runningBalance = runningBalance + inc - Math.abs(out)
            row.currentBalance = formatEuropeanNumberHelper(runningBalance)
        }

        return { success: true, data }
    } catch (error: any) {
        console.error('Error reading finance transactions from database:', error)
        return { success: false, error: error.message || 'Failed to read transactions from the database' }
    }
}

export async function getFinanceDashboardMetrics() {
    const result = await syncFinanceSheet()
    if (!result.success || !result.data || result.data.length === 0) return null

    const data = result.data

    // Propagate the "month" column downwards since it might only be set on the first row of each month
    let activeMonth = ""
    const enrichedData = data.map(row => {
        if (row.month?.trim()) activeMonth = row.month.trim()
        return { ...row, activeMonth }
    })

    // Find the latest non-empty current balance starting from the bottom
    let currentBalanceStr = "€ 0,00"
    for (let i = enrichedData.length - 1; i >= 0; i--) {
        if (enrichedData[i].currentBalance?.trim()) {
            currentBalanceStr = enrichedData[i].currentBalance
            break
        }
    }

    // The last row's active month is the Current Month
    const lastActiveMonth = enrichedData[enrichedData.length - 1]?.activeMonth || ""

    // Go backwards to find the distinct month before the current month
    let previousActiveMonth = ""
    for (let i = enrichedData.length - 1; i >= 0; i--) {
        if (enrichedData[i].activeMonth !== lastActiveMonth) {
            previousActiveMonth = enrichedData[i].activeMonth
            break
        }
    }

    function parseEuropeanNumber(str: string): number {
        if (!str) return 0
        let cleaned = str.replace(/[^0-9.,-]/g, '')
        const lastComma = cleaned.lastIndexOf(',')
        const lastDot = cleaned.lastIndexOf('.')

        if (lastComma > lastDot) {
            // Format like 1.234,56
            cleaned = cleaned.replace(/\./g, '').replace(',', '.')
        } else if (lastDot > lastComma) {
            // Format like 1,234.56
            cleaned = cleaned.replace(/,/g, '')
        } else if (lastComma !== -1 && lastDot === -1) {
            // Format like 1234,56
            cleaned = cleaned.replace(',', '.')
        }
        return parseFloat(cleaned) || 0
    }

    // Historical Balances grouping (last balance of each month)
    const monthlyBalances: Record<string, number> = {}
    enrichedData.forEach(row => {
        const month = row.activeMonth
        if (month && row.currentBalance?.trim()) {
            const val = parseEuropeanNumber(row.currentBalance)
            if (val !== 0) {
                monthlyBalances[month] = val
            }
        }
    })

    // We now send ALL months to the frontend to allow dynamic 3M, 6M, 1Y, ALL filtering
    const allMonths = Object.keys(monthlyBalances)

    const historicalBalances = allMonths.map(month => ({
        month: formatMonthLabel(month),
        balance: monthlyBalances[month]
    }))

    const currentMonthIncome = enrichedData
        .filter(row => row.activeMonth === lastActiveMonth)
        .reduce((sum, row) => sum + parseEuropeanNumber(row.income), 0)

    const previousMonthIncome = enrichedData
        .filter(row => row.activeMonth === previousActiveMonth)
        .reduce((sum, row) => sum + parseEuropeanNumber(row.income), 0)

    const novemberIncome = enrichedData
        .filter(row => row.activeMonth.toLowerCase().includes('nov') || row.activeMonth.includes('.11.') || row.activeMonth.startsWith('11.'))
        .reduce((sum, row) => sum + parseEuropeanNumber(row.income), 0)

    let percentageChange = 0
    if (previousMonthIncome > 0) {
        percentageChange = ((currentMonthIncome - previousMonthIncome) / previousMonthIncome) * 100
    } else if (currentMonthIncome > 0) {
        percentageChange = 100
    }

    if (currentBalanceStr !== "€ 0,00") {
        const parsedBalance = parseEuropeanNumber(currentBalanceStr)
        currentBalanceStr = `€ ${parsedBalance.toLocaleString('sl-SI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    }

    return {
        currentBalance: currentBalanceStr,
        currentMonthIncome,
        previousMonthIncome,
        novemberIncome,
        percentageChange,
        currentMonthName: formatMonthLabel(lastActiveMonth),
        previousMonthName: formatMonthLabel(previousActiveMonth),
        historicalBalances,
        allRawData: enrichedData,
        rawData: enrichedData.slice(-5).reverse() // Pass the 5 latest records for a table preview
    }
}

export type CFRow = {
    id: string;
    source: string;
    month: string;
    projectNumber: string;
    date: string;
    description: string;
    income: string;
    outcome: string;
    currentBalance: string;
    invoiceUrl: string;
    note: string;
}

export async function syncCFSheet(): Promise<{ success: boolean; data?: CFRow[]; error?: string }> {
    try {
        const records = await prisma.transaction.findMany({
            where: { source: 'CF' },
            orderBy: { sortIndex: 'asc' }
        })

        const data: CFRow[] = records.map(r => ({
            id: r.legacyHash,
            source: 'CF',
            month: r.monthLabel,
            projectNumber: r.projectNumber,
            date: r.dateStr,
            description: r.description,
            income: r.incomeRaw,
            outcome: r.outcomeRaw,
            currentBalance: '',
            invoiceUrl: r.fileLink,
            note: r.notes,
        }))

        // Running balance is always derived, never stored, so chronological inserts can't corrupt it
        let runningBalance = 0
        for (const row of data) {
            const inc = parseEuropeanNumberHelper(row.income) || 0
            const out = parseEuropeanNumberHelper(row.outcome) || 0
            runningBalance = runningBalance + inc - Math.abs(out)
            row.currentBalance = formatEuropeanNumberHelper(runningBalance)
        }

        return { success: true, data }
    } catch (error: any) {
        console.error('Error reading CF transactions from database:', error)
        return { success: false, error: error.message || 'Failed to read CF transactions from the database' }
    }
}

export async function getCFDashboardMetrics() {
    const result = await syncCFSheet()
    if (!result.success || !result.data || result.data.length === 0) return null

    const data = result.data

    let activeMonth = ""
    const enrichedData = data.map(row => {
        if (row.month?.trim()) activeMonth = row.month.trim()
        return {
            ...row,
            activeMonth,
            notes: row.note,
            transactionUrl: row.invoiceUrl
        }
    })

    let currentBalanceStr = "€ 0,00"
    for (let i = enrichedData.length - 1; i >= 0; i--) {
        if (enrichedData[i].currentBalance?.trim()) {
            currentBalanceStr = enrichedData[i].currentBalance
            break
        }
    }

    const lastActiveMonth = enrichedData[enrichedData.length - 1]?.activeMonth || ""

    let previousActiveMonth = ""
    for (let i = enrichedData.length - 1; i >= 0; i--) {
        if (enrichedData[i].activeMonth !== lastActiveMonth) {
            previousActiveMonth = enrichedData[i].activeMonth
            break
        }
    }

    function parseEuropeanNumber(str: string): number {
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

    const currentMonthIncome = enrichedData
        .filter(row => row.activeMonth === lastActiveMonth)
        .reduce((sum, row) => sum + parseEuropeanNumber(row.income), 0)

    const previousMonthIncome = enrichedData
        .filter(row => row.activeMonth === previousActiveMonth)
        .reduce((sum, row) => sum + parseEuropeanNumber(row.income), 0)

    const novemberIncome = enrichedData
        .filter(row => row.activeMonth.toLowerCase().includes('nov') || row.activeMonth.includes('.11.') || row.activeMonth.startsWith('11.'))
        .reduce((sum, row) => sum + parseEuropeanNumber(row.income), 0)

    let percentageChange = 0
    if (previousMonthIncome > 0) {
        percentageChange = ((currentMonthIncome - previousMonthIncome) / previousMonthIncome) * 100
    } else if (currentMonthIncome > 0) {
        percentageChange = 100
    }

    const monthlyBalances: Record<string, number> = {}
    enrichedData.forEach(row => {
        const month = row.activeMonth
        if (month && row.currentBalance?.trim()) {
            const val = parseEuropeanNumber(row.currentBalance)
            if (val !== 0) {
                monthlyBalances[month] = val
            }
        }
    })

    const allMonths = Object.keys(monthlyBalances)

    const historicalBalances = allMonths.map(month => ({
        month: formatMonthLabel(month),
        balance: monthlyBalances[month]
    }))

    if (currentBalanceStr !== "€ 0,00") {
        const parsedBalance = parseEuropeanNumber(currentBalanceStr)
        currentBalanceStr = `€ ${parsedBalance.toLocaleString('sl-SI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    }

    return {
        currentBalance: currentBalanceStr,
        currentMonthIncome,
        previousMonthIncome,
        novemberIncome,
        percentageChange,
        currentMonthName: formatMonthLabel(lastActiveMonth),
        previousMonthName: formatMonthLabel(previousActiveMonth),
        historicalBalances,
        rawData: enrichedData.slice(-5).reverse(), // Pass the 5 latest records for a table preview
        allRawData: enrichedData
    }
}

export async function appendInvoiceToSheet(invoice: {
    source: string,
    date: string,
    projectNumber: string,
    description: string,
    shortDescription?: string,
    parsedAmount: number,
    driveFileLink: string | null
}) {
    const spreadsheetId = await findFinanceSheetId()

    if (!spreadsheetId) {
        throw new Error('Could not find Merged_finance.xlsx in the shared Google Drive folder.')
    }

    const fileResponse = await driveClient.files.get(
        { fileId: spreadsheetId, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' }
    )

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(fileResponse.data as ArrayBuffer)

    const sheetName = invoice.source === 'CF' ? 'CF' : workbook.worksheets[0].name
    const sheet = workbook.getWorksheet(sheetName)

    if (!sheet) {
        throw new Error(`Sheet tab ${sheetName} not found in Merged_finance.xlsx`)
    }

    const income = invoice.parsedAmount >= 0 ? invoice.parsedAmount : null
    const outcome = invoice.parsedAmount < 0 ? Math.abs(invoice.parsedAmount) : null

    // The date column is crucial for identifying genuine inhabited rows since CF abandons column A often.
    const primaryCol = invoice.source === 'CF' ? 3 : 1;

    // Find the true last row
    let trueBottom = sheet.rowCount
    for (let i = sheet.rowCount; i >= 1; i--) {
        const row = sheet.getRow(i)
        const cellVal = String(row.getCell(primaryCol).value || '').trim()
        if (cellVal !== '' && cellVal.length >= 3 && cellVal !== '-' && cellVal !== 'undefined') {
            trueBottom = i
            break
        }
    }

    // Chronological Insertion Logic
    let insertIndexRow = trueBottom + 1
    const newDateVal = parseExcelDateToTimestamp(invoice.date)
    const minDataRow = invoice.source === 'CF' ? 3 : 2 // Bank header is Row 1, CF header is Row 2

    if (newDateVal > 0) {
        let foundChronologicalSpot = false
        for (let i = trueBottom; i >= minDataRow; i--) {
            const row = sheet.getRow(i)
            // Main sheet Date is column A (1). CF sheet Date is column C (3).
            const dateCol = invoice.source === 'CF' ? 3 : 1

            let sheetDateStr = ''
            const cellValue = row.getCell(dateCol).value
            if (cellValue instanceof Date) {
                sheetDateStr = `${cellValue.getDate()}.${cellValue.getMonth() + 1}.${cellValue.getFullYear()}`
            } else {
                sheetDateStr = String(cellValue || '').trim()
            }

            const sheetDateVal = parseExcelDateToTimestamp(sheetDateStr)

            if (sheetDateVal > 0) {
                if (newDateVal >= sheetDateVal) {
                    insertIndexRow = i + 1
                    foundChronologicalSpot = true
                    break
                }
            }
        }
        if (!foundChronologicalSpot && trueBottom >= minDataRow) {
            insertIndexRow = minDataRow
        }
    }

    const prevExcelRow = insertIndexRow - 1

    let newRowData: any[] = []

    if (invoice.source === 'CF') {
        const parts = invoice.date.split('.')
        let monthLabel = ''
        if (parts.length >= 3) {
            monthLabel = `${parseInt(parts[1])}.${parts[2].slice(-2)}`
        }

        const formulaObj = insertIndexRow > 2
            ? { formula: `G${prevExcelRow}+E${insertIndexRow}-F${insertIndexRow}` }
            : { formula: `E${insertIndexRow}-F${insertIndexRow}` }

        newRowData = [
            monthLabel,
            invoice.projectNumber || '',
            invoice.date,
            invoice.description,
            income,
            outcome,
            formulaObj,
            invoice.driveFileLink || '',
            invoice.shortDescription || ''
        ]
    } else {
        const formulaObj = insertIndexRow > 2
            ? { formula: `F${prevExcelRow}+D${insertIndexRow}-E${insertIndexRow}` }
            : { formula: `D${insertIndexRow}-E${insertIndexRow}` }

        newRowData = [
            invoice.date,
            invoice.projectNumber || '',
            invoice.description,
            income,
            outcome,
            formulaObj,
            invoice.driveFileLink || '',
            invoice.shortDescription || '',
            ''
        ]
    }

    // Splice perfectly preserves all surrounding formatting, colors, and relative formulas.
    sheet.spliceRows(insertIndexRow, 0, newRowData)

    // Critical Fix: If we inserted in the middle chronologically, the formulas BELOW this new row are broken!
    // ExcelJS shifts them down, so Row 51 still references Row 49 instead of the newly inserted Row 50.
    // We must rebuild the mathematical chain from insertIndexRow down to the absolute bottom.
    if (insertIndexRow <= trueBottom) {
        // Because we just spliced, the length of the sheet increased by 1
        const newTotalRows = trueBottom + 1;
        for (let i = insertIndexRow + 1; i <= newTotalRows; i++) {
            const thisRow = sheet.getRow(i);
            const prevRowIndex = i - 1;

            if (invoice.source === 'CF') {
                // CF: G is row balance
                // formulaObj: G(prev) + E(new) - F(new)
                const prevExists = i > 3; // CF header is row 2
                thisRow.getCell(7).value = prevExists
                    ? { formula: `G${prevRowIndex}+E${i}-F${i}` }
                    : { formula: `E${i}-F${i}` };
            } else {
                // Bank: F is row balance
                // formulaObj: F(prev) + D(new) - E(new)
                const prevExists = i > 2; // Bank header is row 1
                thisRow.getCell(6).value = prevExists
                    ? { formula: `F${prevRowIndex}+D${i}-E${i}` }
                    : { formula: `D${i}-E${i}` };
            }
        }
    }

    const newBuffer = await workbook.xlsx.writeBuffer()

    const stream = new Readable()
    stream.push(Buffer.from(newBuffer))
    stream.push(null)

    await driveClient.files.update({
        fileId: spreadsheetId,
        media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: stream
        },
        supportsAllDrives: true
    })
}

// ── Mirror maintenance: locate a ledger row inside Merged_finance.xlsx ────────
// Bank tab: A=date B=project C=desc D=income E=outcome F=balance G=link H=note
// CF tab:   A=month B=project C=date D=desc E=income F=outcome G=balance H=link I=note

type SheetRowRef = {
    source: string
    fileLink?: string | null
    dateStr: string
    description: string
    income?: number | null
    outcome?: number | null
}

function cellDateTimestamp(value: any): number {
    if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate()).valueOf()
    // The CF tab keeps many dates as unformatted Excel serials (45800 = 23.5.2025)
    if (typeof value === 'number' && value > 40000) {
        const d = new Date((value - 25569) * 86400 * 1000)
        return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).valueOf()
    }
    const parts = String(value || '').trim().split('.')
    if (parts.length === 3) return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0])).valueOf()
    return 0
}

function cellNumber(value: any): number {
    if (typeof value === 'number') return value
    if (value && typeof value === 'object' && 'result' in value) return Number(value.result) || 0
    return parseEuropeanNumberHelper(String(value ?? ''))
}

function cellLinkText(value: any): string {
    if (value && typeof value === 'object' && 'hyperlink' in value) return String(value.hyperlink || '')
    return String(value ?? '')
}

function findSheetRow(sheet: ExcelJS.Worksheet, rec: SheetRowRef): number {
    const isCF = rec.source === 'CF'
    const dateCol = isCF ? 3 : 1
    const descCol = isCF ? 4 : 3
    const incomeCol = isCF ? 5 : 4
    const outcomeCol = isCF ? 6 : 5
    const linkCol = isCF ? 8 : 7

    const linkOf = (i: number) => cellLinkText(sheet.getRow(i).getCell(linkCol).value).trim()
    const wantDate = cellDateTimestamp(rec.dateStr)
    const wantIncome = rec.income ?? 0
    const wantOutcome = Math.abs(rec.outcome ?? 0)
    const contentMatches = (i: number) => {
        const row = sheet.getRow(i)
        return String(row.getCell(descCol).value || '').trim() === rec.description.trim()
            && cellDateTimestamp(row.getCell(dateCol).value) === wantDate
            && Math.abs(cellNumber(row.getCell(incomeCol).value) - wantIncome) <= 0.005
            && Math.abs(Math.abs(cellNumber(row.getCell(outcomeCol).value)) - wantOutcome) <= 0.005
    }

    const rows: number[] = []
    for (let i = sheet.rowCount; i >= 1; i--) rows.push(i)

    // Prefer the Drive link; other text in that column can repeat across rows.
    // Several rows may share one document, so then the content decides.
    if (rec.fileLink && isDocumentLink(rec.fileLink)) {
        const wanted = rec.fileLink
        const linked = rows.filter(i => { const l = linkOf(i); return l !== '' && (wanted.includes(l) || l.includes(wanted)) })
        if (linked.length === 1) return linked[0]
        if (linked.length > 1) return linked.find(contentMatches) ?? -1
        return rows.find(contentMatches) ?? -1
    }

    // Among identical rows, take the one that has no document either
    const matching = rows.filter(contentMatches)
    return matching.find(i => !isDocumentLink(linkOf(i))) ?? matching[0] ?? -1
}

async function loadWorkbookAndSheet(source: string): Promise<{ workbook: ExcelJS.Workbook, sheet: ExcelJS.Worksheet, spreadsheetId: string } | null> {
    const spreadsheetId = await findFinanceSheetId()
    if (!spreadsheetId) return null

    const fileResponse = await driveClient.files.get(
        { fileId: spreadsheetId, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' }
    )
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(fileResponse.data as ArrayBuffer)
    const sheet = source === 'CF' ? workbook.getWorksheet('CF') : workbook.worksheets[0]
    if (!sheet) return null
    return { workbook, sheet, spreadsheetId }
}

async function saveWorkbook(workbook: ExcelJS.Workbook, spreadsheetId: string) {
    const newBuffer = await workbook.xlsx.writeBuffer()
    const stream = new Readable()
    stream.push(Buffer.from(newBuffer))
    stream.push(null)
    await driveClient.files.update({
        fileId: spreadsheetId,
        media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: stream
        },
        supportsAllDrives: true
    })
}

// Rewrites a ledger row's cells in place (the row keeps its position; balance
// formula cells are left untouched so Excel recalculates them itself).
export async function updateTransactionInSheet(previous: SheetRowRef, updated: {
    dateStr: string, monthLabel: string, projectNumber: string, description: string,
    income: number | null, outcome: number | null, notes: string
}): Promise<boolean> {
    const loaded = await loadWorkbookAndSheet(previous.source)
    if (!loaded) throw new Error('Could not open Merged_finance.xlsx')

    const rowIndex = findSheetRow(loaded.sheet, previous)
    if (rowIndex === -1) return false

    const isCF = previous.source === 'CF'
    const row = loaded.sheet.getRow(rowIndex)
    if (isCF) {
        row.getCell(1).value = updated.monthLabel
        row.getCell(2).value = updated.projectNumber || ''
        row.getCell(3).value = updated.dateStr
        row.getCell(4).value = updated.description
        row.getCell(5).value = updated.income
        row.getCell(6).value = updated.outcome
        row.getCell(9).value = updated.notes || ''
    } else {
        row.getCell(1).value = updated.dateStr
        row.getCell(2).value = updated.projectNumber || ''
        row.getCell(3).value = updated.description
        row.getCell(4).value = updated.income
        row.getCell(5).value = updated.outcome
        row.getCell(8).value = updated.notes || ''
    }

    await saveWorkbook(loaded.workbook, loaded.spreadsheetId)
    return true
}

// Sets the document link (and note) of a row; `rec` describes it before the change.
export async function setTransactionLinkInSheet(rec: SheetRowRef, link: string, notes: string): Promise<boolean> {
    const loaded = await loadWorkbookAndSheet(rec.source)
    if (!loaded) throw new Error('Could not open Merged_finance.xlsx')

    const rowIndex = findSheetRow(loaded.sheet, rec)
    if (rowIndex === -1) return false

    const isCF = rec.source === 'CF'
    const row = loaded.sheet.getRow(rowIndex)
    row.getCell(isCF ? 8 : 7).value = link
    row.getCell(isCF ? 9 : 8).value = notes

    await saveWorkbook(loaded.workbook, loaded.spreadsheetId)
    return true
}

// Removes a ledger row from the mirror, matching by Drive link or row content.
export async function removeTransactionFromSheet(rec: SheetRowRef): Promise<boolean> {
    const loaded = await loadWorkbookAndSheet(rec.source)
    if (!loaded) throw new Error('Could not open Merged_finance.xlsx')

    const rowIndex = findSheetRow(loaded.sheet, rec)
    if (rowIndex === -1) return false

    loaded.sheet.spliceRows(rowIndex, 1)
    await saveWorkbook(loaded.workbook, loaded.spreadsheetId)
    return true
}

export async function removeInvoiceFromSheet(driveFileId: string) {
    const spreadsheetId = await findFinanceSheetId()

    if (!spreadsheetId) {
        throw new Error('Could not find Merged_finance.xlsx in the shared Google Drive folder.')
    }

    const fileResponse = await driveClient.files.get(
        { fileId: spreadsheetId, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' }
    )

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(fileResponse.data as ArrayBuffer)

    const driveLink = `https://drive.google.com/file/d/${driveFileId}/view?usp=drivesdk`
    let sheetModified = false

    const tabsToCheck = [workbook.worksheets[0].name, 'CF']

    for (const sheetName of tabsToCheck) {
        const sheet = workbook.getWorksheet(sheetName)
        if (!sheet) continue

        let deletedRowIndex = -1

        for (let i = sheet.rowCount; i >= 1; i--) {
            const row = sheet.getRow(i)
            // Main sheet URL is G (7), CF sheet URL is H (8)
            const colG = String(row.getCell(7).value || '').trim()
            const colH = String(row.getCell(8).value || '').trim()
            if (colG === driveLink || colH === driveLink) {
                deletedRowIndex = i
                break
            }
        }

        if (deletedRowIndex !== -1) {
            sheet.spliceRows(deletedRowIndex, 1)
            sheetModified = true
            break
        }
    }

    if (sheetModified) {
        const newBuffer = await workbook.xlsx.writeBuffer()
        const stream = new Readable()
        stream.push(Buffer.from(newBuffer))
        stream.push(null)

        await driveClient.files.update({
            fileId: spreadsheetId,
            media: {
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                body: stream
            },
            supportsAllDrives: true
        })
    }
}

export async function appendEmployeeWorkToSheet(work: {
    id: string,
    employeeName: string,
    date: Date,
    hours: number,
    payRate: number,
    extraCosts: number,
    projectNumber: string,
    description: string,
    driveFileLink: string | null
}) {
    const spreadsheetId = await findFinanceSheetId()
    if (!spreadsheetId) {
        return { success: false, error: 'Could not find the Finance sheet.' }
    }

    const fileResponse = await driveClient.files.get(
        { fileId: spreadsheetId, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' }
    )

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(fileResponse.data as ArrayBuffer)

    let sheet = workbook.getWorksheet('Employees')
    if (!sheet) {
        // Create it if the user deleted the empty tab
        sheet = workbook.addWorksheet('Employees')
        sheet.addRow(['DATUM', 'IME', 'URE', 'URNA POSTAVKA', 'DODATNI STROŠKI', 'SKUPAJ', 'PROJEKT', 'OPIS', 'SLIKA', 'SYSTEM_ID'])
    } else {
        // If sheet is fully empty, add headers
        if (sheet.rowCount === 0) {
            sheet.addRow(['DATUM', 'IME', 'URE', 'URNA POSTAVKA', 'DODATNI STROŠKI', 'SKUPAJ', 'PROJEKT', 'OPIS', 'SLIKA', 'SYSTEM_ID'])
        }
    }

    // Format the date
    const d = new Date(work.date);
    const dateStr = `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;

    const totalPay = (work.hours * work.payRate) + work.extraCosts;

    // A: Datum
    // B: Ime
    // C: Ure
    // D: Urna postavka
    // E: Dodatni stroški
    // F: Skupaj
    // G: Projekt
    // H: Opis
    // I: Slika
    // J: SYSTEM_ID (Hidden Anchor)
    const newRow = sheet.addRow([
        dateStr,
        work.employeeName,
        work.hours,
        work.payRate,
        work.extraCosts,
        totalPay,
        work.projectNumber || '-',
        work.description || '-',
        work.driveFileLink || '-',
        work.id
    ])

    // Format numbers
    newRow.getCell(3).numFmt = '0.00' // Hours
    newRow.getCell(4).numFmt = '€ #,##0.00' // Rate
    newRow.getCell(5).numFmt = '€ #,##0.00' // Extra Costs
    newRow.getCell(6).numFmt = '€ #,##0.00' // Total

    const newBuffer = await workbook.xlsx.writeBuffer()
    const stream = new Readable()
    stream.push(Buffer.from(newBuffer))
    stream.push(null)

    await driveClient.files.update({
        fileId: spreadsheetId,
        media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: stream
        },
        supportsAllDrives: true
    })

    return { success: true }
}

export async function removeEmployeeWorkFromSheet(id: string) {
    if (!id) return;

    const spreadsheetId = await findFinanceSheetId()
    if (!spreadsheetId) return;

    const fileResponse = await driveClient.files.get(
        { fileId: spreadsheetId, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' }
    )

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(fileResponse.data as ArrayBuffer)

    const sheet = workbook.getWorksheet('Employees')
    if (!sheet) return;

    let deletedRowIndex = -1

    // Scan backwards finding the ID in column J
    for (let i = sheet.rowCount; i >= 1; i--) {
        const row = sheet.getRow(i)
        // Hidden ID is in Column J (10)
        const colJ = String(row.getCell(10).value || '').trim()
        if (colJ === id) {
            deletedRowIndex = i
            break
        }
    }

    if (deletedRowIndex !== -1) {
        sheet.spliceRows(deletedRowIndex, 1)

        const newBuffer = await workbook.xlsx.writeBuffer()
        const stream = new Readable()
        stream.push(Buffer.from(newBuffer))
        stream.push(null)

        await driveClient.files.update({
            fileId: spreadsheetId,
            media: {
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                body: stream
            },
            supportsAllDrives: true
        })
    }
}

export async function updateEmployeeWorkInSheet(id: string, work: {
    employeeName: string,
    date: Date,
    hours: number,
    payRate: number,
    extraCosts: number,
    projectNumber: string,
    description: string,
    driveFileLink: string | null
}) {
    if (!id) return { success: false, error: 'No ID provided' };

    const spreadsheetId = await findFinanceSheetId()
    if (!spreadsheetId) {
        return { success: false, error: 'Could not find the Finance sheet.' }
    }

    const fileResponse = await driveClient.files.get(
        { fileId: spreadsheetId, alt: 'media', supportsAllDrives: true },
        { responseType: 'arraybuffer' }
    )

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(fileResponse.data as ArrayBuffer)

    const sheet = workbook.getWorksheet('Employees')
    if (!sheet) return { success: false, error: 'Employees sheet not found' };

    let targetRowIndex = -1

    // Scan finding the ID in column J
    for (let i = sheet.rowCount; i >= 1; i--) {
        const row = sheet.getRow(i)
        const colJ = String(row.getCell(10).value || '').trim()
        if (colJ === id) {
            targetRowIndex = i
            break
        }
    }

    if (targetRowIndex === -1) {
        return { success: false, error: 'Row not found in Sheet' }
    }

    const targetRow = sheet.getRow(targetRowIndex)

    const d = new Date(work.date);
    const dateStr = `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
    const totalPay = (work.hours * work.payRate) + work.extraCosts;

    // Overwrite Cells Mapped 1->9 natively
    targetRow.getCell(1).value = dateStr
    targetRow.getCell(2).value = work.employeeName
    targetRow.getCell(3).value = work.hours
    targetRow.getCell(4).value = work.payRate
    targetRow.getCell(5).value = work.extraCosts
    targetRow.getCell(6).value = totalPay
    targetRow.getCell(7).value = work.projectNumber || '-'
    targetRow.getCell(8).value = work.description || '-'
    targetRow.getCell(9).value = work.driveFileLink || '-'

    const newBuffer = await workbook.xlsx.writeBuffer()
    const stream = new Readable()
    stream.push(Buffer.from(newBuffer))
    stream.push(null)

    await driveClient.files.update({
        fileId: spreadsheetId,
        media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: stream
        },
        supportsAllDrives: true
    })

    return { success: true }
}
