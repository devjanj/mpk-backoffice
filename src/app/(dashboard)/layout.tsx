import { Sidebar } from '@/components/Sidebar'
import { getSession } from '@/lib/session'

export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const session = await getSession()

    return (
        <div className="min-h-screen bg-background text-foreground flex flex-col md:flex-row">
            <Sidebar username={session?.username} role={session?.role} />
            <main className="flex-1 p-4 md:p-8 overflow-y-auto relative">
                {children}
            </main>
        </div>
    )
}
