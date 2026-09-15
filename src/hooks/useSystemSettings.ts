import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import type { Json } from '@/integrations/supabase/types'
import { useAuth } from './useAuth'

export interface SystemSettingsData {
  systemName: string
  description: string
  timezone: string
  language: string
  sessionTimeout: number
  passwordPolicy: string
  twoFactorAuth: boolean
  sslEnforced: boolean
  auditLogging: boolean
  emailNotifications: boolean
  smsNotifications: boolean
  webhookNotifications: boolean
  alertThreshold: string
  dataRetention: number
  anomalyThreshold: number
  autoIncidentCreation: boolean
  deviceHeartbeat: number
  apiRateLimit: number
  webhookUrl: string
  smtpServer: string
  smtpPort: number
}

export const DEFAULT_SETTINGS: SystemSettingsData = {
  systemName: 'IoT Custodian',
  description: 'Secure IoT monitoring and anomaly detection platform',
  timezone: 'UTC',
  language: 'en',
  sessionTimeout: 30,
  passwordPolicy: 'strict',
  twoFactorAuth: false,
  sslEnforced: true,
  auditLogging: true,
  emailNotifications: true,
  smsNotifications: false,
  webhookNotifications: true,
  alertThreshold: 'medium',
  dataRetention: 90,
  anomalyThreshold: 0.7,
  autoIncidentCreation: true,
  deviceHeartbeat: 60,
  apiRateLimit: 1000,
  webhookUrl: '',
  smtpServer: '',
  smtpPort: 587,
}

const SETTINGS_QUERY_KEY = ['system-settings'] as const

export function useSystemSettings() {
  const { session, profile } = useAuth()
  const isAdmin = profile?.role === 'admin'
  const queryClient = useQueryClient()

  const { data, isLoading: loading, error: queryError } = useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    enabled: !!session && isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('system_settings')
        .select('settings, updated_at, updated_by')
        .eq('id', 1)
        .single()
      if (error) throw error
      return {
        settings: { ...DEFAULT_SETTINGS, ...(data.settings as Partial<SystemSettingsData>) },
        updatedAt: data.updated_at,
        updatedBy: data.updated_by,
      }
    },
  })

  const saveMutation = useMutation({
    mutationFn: async (settings: SystemSettingsData) => {
      const { error } = await supabase.from('system_settings').update({ settings: settings as unknown as Json }).eq('id', 1)
      if (error) throw error
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY }),
  })

  const saveSettings = async (settings: SystemSettingsData) => {
    try {
      await saveMutation.mutateAsync(settings)
      return { error: null }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    settings: data?.settings ?? DEFAULT_SETTINGS,
    updatedAt: data?.updatedAt ?? null,
    updatedBy: data?.updatedBy ?? null,
    loading,
    // Surfaced so the UI can warn before letting an admin "Save" over real
    // settings with defaults when the initial load actually failed.
    error: queryError instanceof Error ? queryError.message : null,
    isAdmin,
    saving: saveMutation.isPending,
    saveSettings,
  }
}
