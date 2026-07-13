import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export type ChannelType = 'slack' | 'pagerduty' | 'opsgenie'

export interface AlertChannel {
  id: string
  owner_id: string
  channel_type: ChannelType
  name: string
  config: Record<string, string>
  min_severity: 'info' | 'warning' | 'critical'
  enabled: boolean
  last_delivery_at: string | null
  last_delivery_ok: boolean | null
  created_at: string
}

const CHANNELS_QUERY_KEY = ['alert-channels'] as const

export function useAlertChannels() {
  const { session } = useAuth()
  const queryClient = useQueryClient()

  const { data: channels = [], isLoading: loading } = useQuery({
    queryKey: CHANNELS_QUERY_KEY,
    enabled: !!session,
    queryFn: async (): Promise<AlertChannel[]> => {
      const { data, error } = await supabase.functions.invoke('alert-routing', { body: { path: '/channels' } })
      if (error) throw new Error(error.message)
      return data.channels || []
    },
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: CHANNELS_QUERY_KEY })

  async function invokeOrThrow<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error } = await supabase.functions.invoke('alert-routing', { body })
    if (error) {
      const context = (error as { context?: Response }).context
      const parsed = context ? await context.json().catch(() => null) : null
      throw new Error(parsed?.error || error.message)
    }
    return data
  }

  const createMutation = useMutation({
    mutationFn: (input: { channel_type: ChannelType; name: string; min_severity: string; [key: string]: unknown }) =>
      invokeOrThrow({ path: '/channels', method: 'POST', data: input }),
    onSuccess: invalidate,
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<AlertChannel> }) =>
      invokeOrThrow({ path: `/channels/${id}`, method: 'PUT', data: updates }),
    onSuccess: invalidate,
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => invokeOrThrow({ path: `/channels/${id}`, method: 'DELETE' }),
    onSuccess: invalidate,
  })

  const testMutation = useMutation({
    mutationFn: (id: string) => invokeOrThrow({ path: '/test', method: 'POST', data: { channel_id: id } }),
    onSuccess: invalidate,
  })

  const wrap = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      return { error: null }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    channels,
    loading,
    creating: createMutation.isPending,
    testing: testMutation.isPending,
    createChannel: (input: { channel_type: ChannelType; name: string; min_severity: string; [key: string]: unknown }) =>
      wrap(() => createMutation.mutateAsync(input)),
    toggleChannel: (id: string, enabled: boolean) => wrap(() => updateMutation.mutateAsync({ id, updates: { enabled } })),
    deleteChannel: (id: string) => wrap(() => deleteMutation.mutateAsync(id)),
    testChannel: (id: string) => wrap(() => testMutation.mutateAsync(id)),
  }
}
