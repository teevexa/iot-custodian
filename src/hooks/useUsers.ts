import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export interface ManagedUser {
  id: string
  user_id: string
  email: string
  full_name?: string
  role: 'admin' | 'device_owner' | 'security_analyst'
  status: 'active' | 'pending'
  last_sign_in_at: string | null
  devices_managed: number
  created_at: string
}

const USERS_QUERY_KEY = ['users'] as const

async function fetchUsers(): Promise<ManagedUser[]> {
  const { data, error } = await supabase.functions.invoke('user-management', {
    body: { path: '/users' }
  })
  if (error) throw new Error(error.message)
  return data.users || []
}

export function useUsers() {
  const { session, profile } = useAuth()
  const queryClient = useQueryClient()
  const isAdmin = profile?.role === 'admin'

  const { data: users = [], isLoading: loading, error: queryError } = useQuery({
    queryKey: USERS_QUERY_KEY,
    queryFn: fetchUsers,
    enabled: !!session && isAdmin,
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: USERS_QUERY_KEY })

  const inviteMutation = useMutation({
    mutationFn: async (input: { email: string; full_name: string; role: ManagedUser['role'] }) => {
      const { data, error } = await supabase.functions.invoke('user-management', {
        body: { path: '/users/invite', method: 'POST', data: input }
      })
      if (error) throw new Error(error.message)
      return data.user
    },
    onSuccess: invalidate,
  })

  const roleMutation = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: ManagedUser['role'] }) => {
      const { data, error } = await supabase.functions.invoke('user-management', {
        body: { path: `/users/${userId}`, method: 'PUT', data: { role } }
      })
      if (error) throw new Error(error.message)
      return data.user
    },
    onSuccess: invalidate,
  })

  const deleteMutation = useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase.functions.invoke('user-management', {
        body: { path: `/users/${userId}`, method: 'DELETE' }
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: invalidate,
  })

  const inviteUser = async (input: { email: string; full_name: string; role: ManagedUser['role'] }) => {
    try {
      const data = await inviteMutation.mutateAsync(input)
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  const updateUserRole = async (userId: string, role: ManagedUser['role']) => {
    try {
      const data = await roleMutation.mutateAsync({ userId, role })
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  const deleteUser = async (userId: string) => {
    try {
      await deleteMutation.mutateAsync(userId)
      return { error: null }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    users,
    loading,
    error: queryError instanceof Error ? queryError.message : null,
    inviteUser,
    updateUserRole,
    deleteUser,
  }
}
