import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export interface AnalyticsData {
  totalIncidents: number
  newIncidents: number
  investigatingIncidents: number
  resolvedIncidents: number
  criticalIncidents: number
  avgResolutionHours: number | null
  devicesOnline: number
  devicesTotal: number
  telemetryEvents: number
  anomalyEvents: number
  trend: { label: string; incidents: number; resolved: number; anomalies: number }[]
  deviceTypeBreakdown: { name: string; value: number }[]
  severityBreakdown: { name: string; value: number }[]
}

const RANGE_TO_DAYS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 }

export function useAnalytics(range: string) {
  const { session } = useAuth()
  const days = RANGE_TO_DAYS[range] ?? 7

  return useQuery({
    queryKey: ['analytics', range],
    enabled: !!session,
    queryFn: async (): Promise<AnalyticsData> => {
      const periodStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

      const [{ data: incidents, error: incErr }, { data: devices, error: devErr }, { data: telemetry, error: telErr }] =
        await Promise.all([
          supabase.from('incidents').select('status, alert_level, created_at, resolved_at').gte('created_at', periodStart.toISOString()),
          supabase.from('devices').select('device_type, status'),
          supabase.from('telemetry').select('created_at, is_anomaly').gte('created_at', periodStart.toISOString()),
        ])
      if (incErr) throw incErr
      if (devErr) throw devErr
      if (telErr) throw telErr

      const incidentRows = incidents ?? []
      const deviceRows = devices ?? []
      const telemetryRows = telemetry ?? []

      const totalIncidents = incidentRows.length
      const newIncidents = incidentRows.filter((i) => i.status === 'new').length
      const investigatingIncidents = incidentRows.filter((i) => i.status === 'investigating').length
      const resolvedIncidents = incidentRows.filter((i) => i.status === 'resolved').length
      const criticalIncidents = incidentRows.filter((i) => i.alert_level === 'critical').length

      const resolvedWithTime = incidentRows.filter((i) => i.resolved_at)
      const avgResolutionHours = resolvedWithTime.length > 0
        ? Math.max(
            0,
            resolvedWithTime.reduce(
              (sum, i) => sum + (new Date(i.resolved_at as string).getTime() - new Date(i.created_at).getTime()),
              0
            ) / resolvedWithTime.length / 3600000
          )
        : null

      const devicesOnline = deviceRows.filter((d) => d.status === 'online').length
      const devicesTotal = deviceRows.length

      const telemetryEvents = telemetryRows.length
      const anomalyEvents = telemetryRows.filter((t) => t.is_anomaly).length

      // Bucket by hour for a 24h range, otherwise by day.
      const bucketCount = days <= 1 ? 24 : days
      const bucketMs = days <= 1 ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000
      const trend = Array.from({ length: bucketCount }, (_, i) => {
        const bucketStart = new Date(Date.now() - (bucketCount - 1 - i) * bucketMs)
        const bucketEnd = new Date(bucketStart.getTime() + bucketMs)
        const label = days <= 1
          ? bucketStart.toLocaleTimeString([], { hour: 'numeric' })
          : bucketStart.toLocaleDateString([], { month: 'short', day: 'numeric' })

        const incidentsInBucket = incidentRows.filter((r) => {
          const t = new Date(r.created_at).getTime()
          return t >= bucketStart.getTime() && t < bucketEnd.getTime()
        })
        const anomaliesInBucket = telemetryRows.filter((r) => {
          const t = new Date(r.created_at).getTime()
          return t >= bucketStart.getTime() && t < bucketEnd.getTime() && r.is_anomaly
        })

        return {
          label,
          incidents: incidentsInBucket.length,
          resolved: incidentsInBucket.filter((r) => r.status === 'resolved').length,
          anomalies: anomaliesInBucket.length,
        }
      })

      const deviceTypeCounts = new Map<string, number>()
      for (const d of deviceRows) deviceTypeCounts.set(d.device_type, (deviceTypeCounts.get(d.device_type) ?? 0) + 1)
      const deviceTypeBreakdown = Array.from(deviceTypeCounts.entries()).map(([name, value]) => ({ name, value }))

      const severityCounts = { critical: 0, warning: 0, info: 0 }
      for (const i of incidentRows) severityCounts[i.alert_level as keyof typeof severityCounts]++
      const severityBreakdown = Object.entries(severityCounts).map(([name, value]) => ({ name, value }))

      return {
        totalIncidents,
        newIncidents,
        investigatingIncidents,
        resolvedIncidents,
        criticalIncidents,
        avgResolutionHours,
        devicesOnline,
        devicesTotal,
        telemetryEvents,
        anomalyEvents,
        trend,
        deviceTypeBreakdown,
        severityBreakdown,
      }
    },
  })
}
