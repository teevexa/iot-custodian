import { useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export interface Device {
  id: string
  name: string
  device_type: string
  firmware_version?: string
  vendor?: string
  product?: string
  location?: string
  // The raw API key is only ever known to the server as a hash — it's
  // shown to the caller once, at creation/rotation time (see createDevice
  // / rotateApiKey below), and never stored or retrievable after that.
  api_key_last_four: string
  status: 'online' | 'offline' | 'maintenance'
  owner_id: string
  last_heartbeat?: string
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
  stats?: {
    telemetry_count_24h: number
    anomaly_count_24h: number
  }
}

export const DEVICES_QUERY_KEY = ['devices'] as const

async function fetchDevicesFromApi(): Promise<Device[]> {
  const { data, error } = await supabase.functions.invoke('device-management', {
    body: { path: '/devices' }
  })

  if (error) throw new Error(error.message)
  return data.devices || []
}

export function useDevices() {
  const { session } = useAuth()
  const queryClient = useQueryClient()

  const {
    data: devices = [],
    isLoading: loading,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: DEVICES_QUERY_KEY,
    queryFn: fetchDevicesFromApi,
    enabled: !!session,
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: DEVICES_QUERY_KEY })

  // Live-update the device list (and its telemetry-derived stats) whenever
  // a device changes or new telemetry comes in, instead of requiring a
  // manual refresh. RLS still scopes which rows a given user's channel
  // actually receives events for.
  useEffect(() => {
    if (!session) return

    const channel = supabase
      .channel('devices-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'devices' }, invalidate)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'telemetry' }, invalidate)
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session])

  const createMutation = useMutation({
    mutationFn: async (deviceData: {
      name: string
      device_type: string
      firmware_version?: string
      location?: string
      metadata?: Record<string, unknown>
    }) => {
      const { data, error } = await supabase.functions.invoke('device-management', {
        body: { path: '/devices', method: 'POST', data: deviceData }
      })
      if (error) throw new Error(error.message)
      // api_key is the raw, one-time key — the server never returns it again.
      return { device: data.device as Device, apiKey: data.api_key as string }
    },
    onSuccess: invalidate,
  })

  const rotateKeyMutation = useMutation({
    mutationFn: async (deviceId: string) => {
      const { data, error } = await supabase.functions.invoke('device-management', {
        body: { path: `/devices/${deviceId}/rotate-key`, method: 'POST' }
      })
      if (error) throw new Error(error.message)
      return data.api_key as string
    },
    onSuccess: invalidate,
  })

  const updateMutation = useMutation({
    mutationFn: async ({ deviceId, updates }: { deviceId: string; updates: Partial<Device> }) => {
      const { data, error } = await supabase.functions.invoke('device-management', {
        body: { path: `/devices/${deviceId}`, method: 'PUT', data: updates }
      })
      if (error) throw new Error(error.message)
      return data.device
    },
    onSuccess: invalidate,
  })

  const deleteMutation = useMutation({
    mutationFn: async (deviceId: string) => {
      const { error } = await supabase.functions.invoke('device-management', {
        body: { path: `/devices/${deviceId}`, method: 'DELETE' }
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: invalidate,
  })

  const createDevice = async (deviceData: Parameters<typeof createMutation.mutateAsync>[0]) => {
    if (!session) return { data: null, error: 'No session' }
    try {
      const data = await createMutation.mutateAsync(deviceData)
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  const rotateApiKey = async (deviceId: string) => {
    if (!session) return { data: null, error: 'No session' }
    try {
      const apiKey = await rotateKeyMutation.mutateAsync(deviceId)
      return { data: apiKey, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  const updateDevice = async (deviceId: string, updates: Partial<Device>) => {
    if (!session) return { data: null, error: 'No session' }
    try {
      const data = await updateMutation.mutateAsync({ deviceId, updates })
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  const deleteDevice = async (deviceId: string) => {
    if (!session) return { error: 'No session' }
    try {
      await deleteMutation.mutateAsync(deviceId)
      return { error: null }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    devices,
    loading,
    error: queryError instanceof Error ? queryError.message : null,
    fetchDevices: refetch,
    createDevice,
    updateDevice,
    deleteDevice,
    rotateApiKey,
    creating: createMutation.isPending,
  }
}
