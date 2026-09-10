import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { syncMojmojsterLeads } from '@/lib/mojmojster'

export const maxDuration = 120;

export async function POST() {
    const session = await getSession()
    if (!session?.authenticated || session.role !== 'admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const result = await syncMojmojsterLeads()
        return NextResponse.json({ success: true, ...result })
    } catch (error: any) {
        console.error('[Leads Sync] Failed:', error)
        return NextResponse.json({ error: error.message || 'Sync failed' }, { status: 500 })
    }
}
