import prisma from '@/lib/prisma'
import { classifyPendingLeads } from '@/lib/lead-classifier'

// Scraper for the company's business profile on mojmojster.net.
// Logs in with the credentials from env, pulls the "Novi projekti" inquiry
// list via the site's own AJAX endpoints, and upserts them as Leads.

const BASE = 'https://www.mojmojster.net'
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

function stripTags(html: string): string {
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&scaron;/g, 'š')
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n)))
        .replace(/\s+/g, ' ')
        .trim()
}

function cookieFrom(res: Response): string | null {
    const setCookie = res.headers.get('set-cookie')
    if (!setCookie) return null
    const m = setCookie.match(/mojmojster=[^;]+/)
    return m ? m[0] : null
}

export const COOKIE_HELP = 'MojMojster now protects its login with a CAPTCHA, so the app reuses your browser session instead: log in at mojmojster.net in your browser, open DevTools → Application → Cookies → mojmojster.net, copy the value of the "mojmojster" cookie, and set it as MOJMOJSTER_COOKIE on the server (then restart the app).'

async function isSessionValid(cookie: string): Promise<boolean> {
    const res = await fetch(`${BASE}/obrtnik/list_craftsmans_inquiries?inqtype=showNewInquiries`, {
        headers: { 'User-Agent': UA, 'Cookie': cookie },
        redirect: 'manual',
    })
    if (res.status !== 200) return false
    const html = await res.text()
    return html.includes('performLogout')
}

// Preferred auth: a session cookie captured from the user's own browser login.
// The scripted login below stays as a fallback, but the site's CAPTCHA
// (Cloudflare Turnstile, added Nov/Dec 2026) blocks it when enforced.
async function getSessionCookie(): Promise<string> {
    const configured = process.env.MOJMOJSTER_COOKIE?.trim()
    if (configured) {
        const cookie = configured.startsWith('mojmojster=') ? configured : `mojmojster=${configured}`
        if (await isSessionValid(cookie)) return cookie
        throw new Error(`MojMojster session cookie has expired. ${COOKIE_HELP}`)
    }
    return login()
}

async function login(): Promise<string> {
    const email = process.env.MOJMOJSTER_EMAIL
    const password = process.env.MOJMOJSTER_PASSWORD
    if (!email || !password) throw new Error('MOJMOJSTER_EMAIL / MOJMOJSTER_PASSWORD are not configured')

    // 1. Load the login page for a session cookie and the anti-abuse tokens
    const pageRes = await fetch(`${BASE}/prijava`, { headers: { 'User-Agent': UA }, redirect: 'manual' })
    const cookie = cookieFrom(pageRes)
    const pageHtml = await pageRes.text()
    if (!cookie) throw new Error('mojmojster login page did not set a session cookie')

    const formTs = pageHtml.match(/name="form_ts" value="(\d+)"/)?.[1] || ''
    const abuseToken = pageHtml.match(/name="abuse_form_token" value="([a-f0-9]+)"/)?.[1] || ''

    // 2. Perform the login
    const body = new URLSearchParams({
        username: email,
        password: password,
        ci_csrf_token: '',
        form_ts: formTs,
        abuse_form_token: abuseToken,
        website_url: '', // honeypot, must stay empty
    })
    const loginRes = await fetch(`${BASE}/prijava/perform`, {
        method: 'POST',
        headers: {
            'User-Agent': UA,
            'Cookie': cookie,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        redirect: 'manual',
    })

    const sessionCookie = cookieFrom(loginRes) || cookie
    const location = loginRes.headers.get('location') || ''
    if (loginRes.status === 403) {
        throw new Error(`MojMojster blocked the automated login (CAPTCHA). ${COOKIE_HELP}`)
    }
    if (loginRes.status >= 400 || location.includes('/prijava')) {
        throw new Error('mojmojster login failed — check MOJMOJSTER_EMAIL / MOJMOJSTER_PASSWORD')
    }
    return sessionCookie
}

export type ScrapedLead = {
    externalId: number
    title: string
    customerName: string
    location: string
    timeframe: string
    category: string
    dateLabel: string
    isNew: boolean
}

function parseInquiryList(html: string): ScrapedLead[] {
    const leads: ScrapedLead[] = []
    const blocks = html.split(/<div class="inq-wrapper"/).slice(1)
    for (const block of blocks) {
        const externalId = parseInt(block.match(/getInquiryDetails\((\d+)\)/)?.[1] || '0')
        if (!externalId) continue

        const customerName = stripTags(block.match(/<r[^>]*>([\s\S]*?)<\/r>/)?.[1] || '')
        const title = stripTags(block.match(/<kl[^>]*>([\s\S]*?)<\/kl>/)?.[1] || '')

        const inqdata = block.match(/<div class="inqdata"[\s\S]*?<\/div>/)?.[0] || ''
        const spans = [...inqdata.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map(m => stripTags(m[1]))
        const location = spans[0] || ''
        const timeframe = spans[1] || ''

        // "<d ...>" specifically — "<d[^>]*>" would also swallow "<div ...>"
        const dateLabel = stripTags((block.match(/<d(?:\s[^>]*)?>([\s\S]*?)<\/d>/)?.[1] || '').replace(/<span[\s\S]*?<\/span>/g, ''))
        const category = stripTags(block.match(/border-radius: 16px[^>]*>([^<]+)<\/div>/)?.[1] || '')
        const isNew = block.includes('>Novo<')

        if (title) leads.push({ externalId, title, customerName, location, timeframe, category, dateLabel, isNew })
    }
    return leads
}

async function fetchInquiryPage(cookie: string, page: number): Promise<ScrapedLead[]> {
    const body = new URLSearchParams({
        inqtype: 'showNewInquiries',
        price: 'lastAction',
        searchstring: '',
        page: String(page),
    })
    const res = await fetch(`${BASE}/popis/getFilteredCraftsmansInquiries`, {
        method: 'POST',
        headers: {
            'User-Agent': UA,
            'Cookie': cookie,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
        },
        body: body.toString(),
    })
    if (!res.ok) throw new Error(`Inquiry list request failed (${res.status})`)
    return parseInquiryList(await res.text())
}

export type ScrapedDetail = {
    description: string
    region: string
    projectSize: string
}

async function fetchInquiryDetail(cookie: string, externalId: number): Promise<ScrapedDetail> {
    const res = await fetch(`${BASE}/inquiry/getInquiryDetails?id=${externalId}&public=false`, {
        headers: { 'User-Agent': UA, 'Cookie': cookie, 'X-Requested-With': 'XMLHttpRequest' },
    })
    if (!res.ok) throw new Error(`Inquiry detail request failed (${res.status})`)
    const text = stripTags(await res.text())

    // The stripped detail reads: "<title> <description> Več informacij: ...
    // Termin: ... Lokacija: X, Y regija Velikost projekta: ... ID projekta N ..."
    const region = text.match(/Lokacija:\s*([^]+?)\s*(?:Velikost projekta:|Okvirna|ID projekta)/)?.[1]?.trim() || ''
    const projectSize = text.match(/Velikost projekta:\s*([^]+?)\s*(?:Okvirna|ID projekta)/)?.[1]?.trim() || ''
    const description = text
        .replace(/\s*(Trenutna zasedenost[^]*)$/, '')
        .replace(/\s*Poglej kontakt.*$/, '')
        .trim()

    return { description, region, projectSize }
}

export type SyncResult = {
    scanned: number
    created: number
    updated: number
    detailsFetched: number
    classified: number
}

// Pulls the current "Novi projekti" list and upserts it into the Lead table.
// New leads get their full description fetched (gently rate-limited).
export async function syncMojmojsterLeads(maxPages = 3, maxDetails = 25): Promise<SyncResult> {
    const cookie = await getSessionCookie()

    const all: ScrapedLead[] = []
    for (let page = 0; page < maxPages; page++) {
        const batch = await fetchInquiryPage(cookie, page)
        all.push(...batch)
        if (batch.length < 50) break
        await sleep(400)
    }

    let created = 0, updated = 0, detailsFetched = 0
    const newIds: number[] = []

    for (const lead of all) {
        const existing = await prisma.lead.findUnique({ where: { externalId: lead.externalId } })
        if (existing) {
            await prisma.lead.update({
                where: { externalId: lead.externalId },
                data: {
                    dateLabel: lead.dateLabel,
                    isNew: lead.isNew,
                    timeframe: lead.timeframe || existing.timeframe,
                    category: lead.category || existing.category,
                    lastSeenAt: new Date(),
                }
            })
            updated++
        } else {
            await prisma.lead.create({
                data: {
                    externalId: lead.externalId,
                    title: lead.title,
                    customerName: lead.customerName,
                    location: lead.location,
                    timeframe: lead.timeframe,
                    category: lead.category,
                    dateLabel: lead.dateLabel,
                    isNew: lead.isNew,
                }
            })
            created++
            newIds.push(lead.externalId)
        }
    }

    // Fetch full descriptions for leads that don't have one yet
    const missingDetails = await prisma.lead.findMany({
        where: { detailFetched: false, status: { not: 'DISMISSED' } },
        orderBy: { firstSeenAt: 'desc' },
        take: maxDetails,
        select: { externalId: true }
    })
    for (const { externalId } of missingDetails) {
        try {
            const detail = await fetchInquiryDetail(cookie, externalId)
            await prisma.lead.update({
                where: { externalId },
                data: {
                    description: detail.description,
                    region: detail.region,
                    projectSize: detail.projectSize,
                    detailFetched: true,
                }
            })
            detailsFetched++
        } catch (e) {
            console.warn(`[mojmojster] detail fetch failed for ${externalId}:`, e)
        }
        await sleep(350)
    }

    // AI triage: classify anything not yet judged (runs after details so the
    // model sees full descriptions for fresh leads)
    const classified = await classifyPendingLeads()

    return { scanned: all.length, created, updated, detailsFetched, classified }
}
