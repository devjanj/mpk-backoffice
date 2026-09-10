import { NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'

export const maxDuration = 120;

const InvoiceExtractionSchema = z.object({
    amount: z.number().describe('The invoice grand total, e.g. 150.50'),
    tax: z.number().describe('The tax (DDV/VAT) amount, e.g. 33.11. 0 if not stated'),
    date: z.string().describe('Invoice date formatted strictly as DD.MM.YYYY, empty string if not found'),
    description: z.string().describe('Vendor/company name and a short item summary, max 60 characters'),
})

const IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const

export async function POST(req: Request) {
    try {
        if (!process.env.ANTHROPIC_API_KEY) {
            return NextResponse.json({ error: 'ANTHROPIC_API_KEY is not configured on the server' }, { status: 500 })
        }

        const formData = await req.formData()
        const file = formData.get('file') as File | null

        if (!file) {
            return NextResponse.json({ error: 'No file provided' }, { status: 400 })
        }

        console.log(`[OCR] Incoming file: ${file.name} (${file.type}, ${(file.size / 1024).toFixed(0)} KB)`)

        const base64Data = Buffer.from(await file.arrayBuffer()).toString('base64')

        const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')

        let fileBlock: Anthropic.ContentBlockParam
        if (isPdf) {
            fileBlock = {
                type: 'document',
                source: { type: 'base64', media_type: 'application/pdf', data: base64Data },
            }
        } else if ((IMAGE_MEDIA_TYPES as readonly string[]).includes(file.type)) {
            fileBlock = {
                type: 'image',
                source: { type: 'base64', media_type: file.type as typeof IMAGE_MEDIA_TYPES[number], data: base64Data },
            }
        } else {
            return NextResponse.json({ error: `Unsupported file type "${file.type}". Upload a PDF, JPEG, PNG, WebP or GIF.` }, { status: 400 })
        }

        const client = new Anthropic()

        const response = await client.messages.parse({
            model: 'claude-opus-5',
            max_tokens: 2048,
            messages: [{
                role: 'user',
                content: [
                    fileBlock,
                    {
                        type: 'text',
                        text: 'This is an invoice or receipt for a carpentry business backoffice. Extract the grand total, the tax (DDV/VAT) amount, the invoice date, and a short vendor/item description. Amounts use European formats (e.g. 1.234,56 €) — convert them to plain numbers.'
                    }
                ]
            }],
            output_config: {
                format: zodOutputFormat(InvoiceExtractionSchema),
            },
        })

        if (!response.parsed_output) {
            console.error('[OCR] Model response did not match the extraction schema')
            return NextResponse.json({ error: 'Extraction failed: the document could not be parsed into invoice fields. Fill them in manually.' }, { status: 502 })
        }

        return NextResponse.json({ success: true, data: response.parsed_output })

    } catch (error: any) {
        console.error('[OCR] Extraction Error:', error)
        const message = error?.status === 401
            ? 'Anthropic API key is invalid or missing'
            : (error.message || 'Failed to process file')
        return NextResponse.json({ error: message }, { status: 500 })
    }
}
