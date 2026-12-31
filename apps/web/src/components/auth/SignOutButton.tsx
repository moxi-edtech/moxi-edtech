'use client'

import { createClient } from '@/lib/supabaseClient'
import { clsx } from 'clsx'
import { useState } from 'react'
import { clearOfflineData, hasPendingTimetableDrafts, hasPendingAttendanceWork } from '@/lib/offline/store'
import { clearIdentityCardCache } from '@/lib/offline/identity-card-cache'

type Props = {
  label?: string
  className?: string
  title?: string
  /** novo: rota para redirect pós-logout */
  redirectTo?: string
  /** novo: apenas para estilos básicos */
  variant?: 'ghost' | 'solid'
  size?: 'sm' | 'md' | 'lg'
  confirmMessage?: string
}

export default function SignOutButton({
  label = 'Sair',
  className,
  title,
  redirectTo = '/',
  variant = 'ghost',
  size = 'sm',
  confirmMessage,
}: Props) {
  const supabase = createClient()
  const [loading, setLoading] = useState(false)
  const [logoutError, setLogoutError] = useState(false)

  const base = 'inline-flex items-center justify-center rounded-xl transition'
  const variants = {
    ghost: 'bg-transparent text-muted-foreground hover:text-foreground',
    solid: 'bg-klasse-gold text-klasse-gold-900 hover:brightness-95',
  }
  const sizes = {
    sm: 'px-2 py-1 text-sm',
    md: 'px-3 py-2 text-base',
    lg: 'px-4 py-2 text-lg',
  }

  async function handleLogout() {
    try {
      setLoading(true)
      setLogoutError(false)
      if (confirmMessage && !window.confirm(confirmMessage)) return
      // Logging out intentionally clears shared-device data. Never imply that
      // a local-only timetable can be recovered after this explicit purge.
      const pending=await Promise.all([hasPendingTimetableDrafts(),hasPendingAttendanceWork()]).then(results=>results.some(Boolean)).catch(()=>true)
      if(pending&&!window.confirm('Podem existir horários ou chamadas por sincronizar neste dispositivo. Sair elimina os dados locais. Pretende sair mesmo assim?'))return

      // Never leave admission / rematrícula drafts containing minor details
      // for the next operator using this browser. Best effort on private mode.
      if (typeof window !== 'undefined') {
        for (const storageName of ['localStorage', 'sessionStorage'] as const) {
          try {
            const storage = window[storageName]; // getter itself may throw in private mode
            const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
            for (const key of keys) {
              if (key && (key.startsWith('admissao:draft:') ||
                key.startsWith('klasse:admissao:draft:') ||
                key.startsWith('klasse:rematricula:draft:'))) storage.removeItem(key)
            }
          } catch { /* private browsing may deny storage access */ }
        }
      }

      // Limpar identidade offline (todas as contas e escolas) antes do logout.
      clearIdentityCardCache()

      // Clear Service Worker Data Cache
      if (typeof window !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_DATA_CACHE' })
      }

      // Explicit logout purges shared-device offline data.
      // A 1s timeout prevents local storage locks from blocking logout.
      try {
        await Promise.race([
          clearOfflineData(),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout clearing IndexedDB")), 1000))
        ])
      } catch (err) {
        console.error('Non-blocking clearOfflineData finished or failed:', err)
      }

      // Clear cookies on the app origin even when the upstream sign-out fails.
      await supabase.auth.signOut({ scope: 'local' }).catch(() => null)
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      }).catch(() => null)
      if (!response?.ok) {
        setLogoutError(true)
        return
      }
      // The auth origin must also clear its host-only cookies. Do not carry
      // the previous account's dashboard URL into the next login.
      window.location.replace(window.location.hostname === 'app.klasse.ao'
        ? 'https://auth.klasse.ao/logout'
        : redirectTo)
    } finally {
      setLoading(false)
    }
  }

  return (
    <button
      type="button"
      title={title}
      onClick={handleLogout}
      disabled={loading}
      className={clsx(base, variants[variant], sizes[size], className)}
    >
      {logoutError ? "Tentar sair novamente" : label}
    </button>
  )
}
