'use server'

import { login, logout } from '@/lib/session'
import { redirect } from 'next/navigation'

export async function loginAction(state: any, formData: FormData) {
    const username = formData.get('username') as string
    const password = formData.get('password') as string

    if (!username || !password) {
        return { error: 'Please enter both username and password.' }
    }

    try {
        const user = await login(username, password)

        // Redirect employees directly to the only page they can access
        if (user.role === 'employee') {
            redirect('/employees')
        }
    } catch (error) {
        return { error: 'Invalid username or password.' }
    }

    redirect('/')
}

export async function logoutAction() {
    await logout()
    redirect('/login')
}
