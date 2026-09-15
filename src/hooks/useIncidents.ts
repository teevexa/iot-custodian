import { useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export interface Incident {
  id: string
  title: string
  description?: string
  device_id?: string
  status: 'new' | 'investigating' | 'resolved'
  alert_level: 'critical' | 'warning' | 'info'
  assigned_to?: string
  resolved_at?: string
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
  device?: {
    name: string
    device_type: string
    location?: string
  }
  assigned_user?: {
    full_name?: string
    email: string
  }
}

// Fleet-correlation incidents (telemetry-ingestion's checkFleetCorrelation)
// have no single device_id — they're about a pattern across several
// devices — so the usual "device.name" label doesn't apply.
export function getIncidentDeviceLabel(incident: Incident): string {
  if (incident.metadata?.type === 'fleet_correlation') {
    const affected = incident.metadata.affected_devices as { device_id: string; name: string }[] | undefined
    return `${affected?.length ?? 'Multiple'} devices`
  }
  return incident.device?.name || 'Unknown Device'
}

export const INCIDENTS_QUERY_KEY = ['incidents'] as const

async function fetchIncidentsFromApi(): Promise<Incident[]> {
  const { data, error } = await supabase.functions.invoke('incident-management', {
    body: { path: '/incidents' }
  })

  if (error) throw new Error(error.message)
  return data.incidents || []
}

export function useIncidents() {
  const { session } = useAuth()
  const queryClient = useQueryClient()

  const {
    data: incidents = [],
    isLoading: loading,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: INCIDENTS_QUERY_KEY,
    queryFn: fetchIncidentsFromApi,
    enabled: !!session,
  })

  // Live-update the incident list when anything opens, changes status, or
  // gets reassigned — e.g. a new anomaly-triggered incident shows up for
  // every analyst watching, without a manual refresh.
  useEffect(() => {
    if (!session) return

    const channel = supabase
      .channel('incidents-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'incidents' },
        () => queryClient.invalidateQueries({ queryKey: INCIDENTS_QUERY_KEY })
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session])

  const updateMutation = useMutation({
    mutationFn: async ({ incidentId, updates }: { incidentId: string; updates: Partial<Incident> }) => {
      const { data, error } = await supabase.functions.invoke('incident-management', {
        body: { path: `/incidents/${incidentId}`, method: 'PUT', data: updates }
      })
      if (error) throw new Error(error.message)
      return data.incident
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: INCIDENTS_QUERY_KEY }),
  })

  const createMutation = useMutation({
    mutationFn: async (input: { title: string; description?: string; device_id?: string; alert_level?: Incident['alert_level'] }) => {
      const { data, error } = await supabase.functions.invoke('incident-management', {
        body: { path: '/incidents', method: 'POST', data: input }
      })
      if (error) throw new Error(error.message)
      return data.incident
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: INCIDENTS_QUERY_KEY }),
  })

  const updateIncident = async (incidentId: string, updates: Partial<Incident>) => {
    if (!session) return { data: null, error: 'No session' }
    try {
      const data = await updateMutation.mutateAsync({ incidentId, updates })
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  const createIncident = async (input: { title: string; description?: string; device_id?: string; alert_level?: Incident['alert_level'] }) => {
    if (!session) return { data: null, error: 'No session' }
    try {
      const data = await createMutation.mutateAsync(input)
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    incidents,
    loading,
    error: queryError instanceof Error ? queryError.message : null,
    fetchIncidents: refetch,
    updateIncident,
    createIncident,
    creating: createMutation.isPending,
  }
}
