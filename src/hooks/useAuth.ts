import { useState, useEffect } from 'react'
import { User, Session, AuthError } from '@supabase/supabase-js'
import { supabase } from '@/integrations/supabase/client'

export interface Profile {
  id: string
  user_id: string
  email: string
  full_name?: string
  role: 'admin' | 'device_owner' | 'security_analyst'
  api_key: string
  created_at: string
  updated_at: string
}

const TIMED_OUT = Symbol('timed-out')

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return Promise.race([
    promise,
    new Promise<typeof TIMED_OUT>((resolve) => setTimeout(() => resolve(TIMED_OUT), ms)),
  ])
}

// See integrations/supabase/client.ts — supabase-js's auth lock can be
// orphaned by a crashed/reloaded tab and hang every auth call indefinitely.
// When that happens to an action the user explicitly took (signing out),
// force-clearing the local session token is the only way to actually get
// them unstuck, since the server-side call may never resolve.
function clearStaleAuthStorage() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('sb-') && key.endsWith('-auth-token')) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // localStorage unavailable — nothing to clear
  }
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Whatever happens underneath (see clientside lock timeout + note
    // above), never leave the app stuck on the loading screen forever:
    // after 15s, give up waiting and show the sign-in form. A fresh
    // sign-in works even when session restore didn't.
    const hardTimeout = setTimeout(() => {
      console.warn('Session restore did not complete in time — showing sign-in.')
      setLoading(false)
    }, 15000)

    // Get initial session
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      console.log('Initial session check:', { session, error })
      setSession(session)
      setUser(session?.user ?? null)
      if (session?.user) {
        fetchProfile(session.user.id).finally(() => clearTimeout(hardTimeout))
      } else {
        clearTimeout(hardTimeout)
        setLoading(false)
      }
    }).catch((error) => {
      console.error('Session check error:', error)
      clearTimeout(hardTimeout)
      setLoading(false)
    })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        setSession(session)
        setUser(session?.user ?? null)

        if (session?.user) {
          await fetchProfile(session.user.id)
        } else {
          setProfile(null)
        }
        clearTimeout(hardTimeout)
        setLoading(false)
      }
    )

    return () => {
      subscription.unsubscribe()
      clearTimeout(hardTimeout)
    }
  }, [])

  const fetchProfile = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('user_id', userId)
        .single()

      if (error) {
        console.error('Error fetching profile:', error)
        // If profile doesn't exist, still set loading to false
        setLoading(false)
        return
      }

      setProfile(data as Profile)
      setLoading(false)
    } catch (error) {
      console.error('Error in fetchProfile:', error)
      setLoading(false)
    }
  }

  const signIn = async (email: string, password: string) => {
    setLoading(true)
    const result = await withTimeout(supabase.auth.signInWithPassword({ email, password }), 15000)
    setLoading(false)
    if (result === TIMED_OUT) {
      return { data: { user: null, session: null }, error: { message: 'Sign in timed out. Please try again.' } as AuthError }
    }
    return result
  }

  const signUp = async (email: string, password: string, fullName?: string) => {
    setLoading(true)

    const result = await withTimeout(
      supabase.auth.signUp({ email, password, options: { data: { full_name: fullName } } }),
      15000
    )
    setLoading(false)
    if (result === TIMED_OUT) {
      return { data: { user: null, session: null }, error: { message: 'Sign up timed out. Please try again.' } as AuthError }
    }

    if (result.data.user && !result.error) {
      // Profile will be created automatically by trigger
      console.log('User created, profile should be auto-created')
    }
    return result
  }

  const signOut = async () => {
    setLoading(true)
    const result = await withTimeout(supabase.auth.signOut(), 8000)
    if (result === TIMED_OUT) {
      console.warn('signOut() did not complete in time — clearing local session anyway.')
      clearStaleAuthStorage()
      setUser(null)
      setSession(null)
      setProfile(null)
      setLoading(false)
      return { error: null }
    }
    setLoading(false)
    return result
  }

  const resetPassword = async (email: string) => {
    const { data, error } = await supabase.auth.resetPasswordForEmail(email)
    return { data, error }
  }

  return {
    user,
    profile,
    session,
    loading,
    signIn,
    signUp,
    signOut,
    resetPassword,
  }
}
