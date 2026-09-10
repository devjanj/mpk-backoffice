import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { getSession } from './lib/session'

// Routes that require admin role
const adminOnlyRoutes = ['/', '/projects', '/invoices', '/earnings', '/leads']

// Routes accessible by all authenticated users
const allAuthRoutes = ['/employees']

const protectedRoutes = [...adminOnlyRoutes, ...allAuthRoutes]

export async function middleware(request: NextRequest) {
    const { pathname } = request.nextUrl

    const isProtectedRoute = protectedRoutes.some(route =>
        pathname === route || pathname.startsWith(`${route}/`)
    )

    if (isProtectedRoute) {
        const session = await getSession()

        if (!session?.authenticated) {
            return NextResponse.redirect(new URL('/login', request.url))
        }

        // Role-based gating: employees can only access /employees
        if (session.role === 'employee') {
            const isAllowed = allAuthRoutes.some(route =>
                pathname === route || pathname.startsWith(`${route}/`)
            )

            if (!isAllowed) {
                return NextResponse.redirect(new URL('/employees', request.url))
            }
        }
    }

    // If user is already logged in, redirect them away from the login page
    if (pathname === '/login') {
        const session = await getSession()
        if (session?.authenticated) {
            // Send employees to /employees, admins to /
            const destination = session.role === 'employee' ? '/employees' : '/'
            return NextResponse.redirect(new URL(destination, request.url))
        }
    }

    return NextResponse.next()
}

export const config = {
    matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
}
