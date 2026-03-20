import { SignJWT, jwtVerify } from 'jose'
import { cookies } from 'next/headers'

const secretKey = process.env.SESSION_SECRET || 'mpk-super-secret-default-key-1234'
const key = new TextEncoder().encode(secretKey)

// ── User Registry ──────────────────────────────────────────────
export type UserRole = 'admin' | 'employee'

interface UserEntry {
    username: string
    password: string
    role: UserRole
}

const USERS: UserEntry[] = [
    { username: 'Jan', password: 'admin12.', role: 'admin' },
    { username: 'Zan', password: 'zan123', role: 'admin' },
    { username: 'Marko', password: 'password', role: 'employee' },
]

// ── JWT helpers ────────────────────────────────────────────────
export async function encrypt(payload: any) {
    return await new SignJWT(payload)
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('7d')
        .sign(key)
}

export async function decrypt(input: string): Promise<any> {
    const { payload } = await jwtVerify(input, key, {
        algorithms: ['HS256'],
    })
    return payload
}

// ── Auth functions ─────────────────────────────────────────────
export async function login(username: string, password: string) {
    const user = USERS.find(
        u => u.username.toLowerCase() === username.toLowerCase() && u.password === password
    )

    if (!user) {
        throw new Error('Invalid credentials')
    }

    const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    const session = await encrypt({
        authenticated: true,
        username: user.username,
        role: user.role,
        expires,
    })

    const cookieStore = await cookies()
    cookieStore.set('session', session, {
        expires,
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
    })

    return { username: user.username, role: user.role }
}

export async function logout() {
    const cookieStore = await cookies()
    cookieStore.set('session', '', { expires: new Date(0) })
}

export async function getSession(): Promise<{
    authenticated: boolean
    username: string
    role: UserRole
} | null> {
    const cookieStore = await cookies()
    const session = cookieStore.get('session')?.value
    if (!session) return null
    try {
        const payload = await decrypt(session)
        return {
            authenticated: payload.authenticated,
            username: payload.username || 'Unknown',
            role: payload.role || 'admin',
        }
    } catch {
        return null
    }
}
