import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export interface AuditLogEntry {
  id: string
  actor_user_id: string | null
  action: string
  entity_type: 'device' | 'incident' | 'user' | 'report' | 'telemetry' | 'settings'
  entity_id: string | null
  metadata: Record<string, unknown>
  created_at: string
}

export function useAuditLog() {
  const { session, profile } = useAuth()
  const isAdmin = profile?.role === 'admin'

  const { data: entries = [], isLoading: loading, error } = useQuery({
    queryKey: ['audit-log'],
    enabled: !!session && isAdmin,
    queryFn: async (): Promise<AuditLogEntry[]> => {
      const { data, error } = await supabase
        .from('audit_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200)
      if (error) throw error
      return (data ?? []) as AuditLogEntry[]
    },
  })

  return {
    entries,
    loading,
    isAdmin,
    error: error instanceof Error ? error.message : null,
  }
}
