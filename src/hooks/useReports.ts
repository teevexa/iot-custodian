import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export interface ReportRecord {
  id: string
  name: string
  description: string | null
  report_type: string
  format: 'pdf' | 'csv'
  period_start: string
  period_end: string
  storage_path: string
  size_bytes: number | null
  generated_by: string
  created_at: string
}

export interface ReportTypeInfo {
  id: string
  name: string
  description: string
  format: 'pdf' | 'csv'
  adminOnly?: boolean
}

const REPORTS_QUERY_KEY = ['reports'] as const

async function fetchReports(): Promise<ReportRecord[]> {
  const { data, error } = await supabase.functions.invoke('reports', { body: { path: '/reports' } })
  if (error) throw new Error(error.message)
  return data.reports || []
}

export function useReports() {
  const { session } = useAuth()
  const queryClient = useQueryClient()

  const { data: reports = [], isLoading: loading } = useQuery({
    queryKey: REPORTS_QUERY_KEY,
    queryFn: fetchReports,
    enabled: !!session,
  })

  const { data: reportTypes = [] } = useQuery({
    queryKey: ['report-types'],
    enabled: !!session,
    queryFn: async (): Promise<ReportTypeInfo[]> => {
      const { data, error } = await supabase.functions.invoke('reports', { body: { path: '/reports/types' } })
      if (error) throw new Error(error.message)
      return data.types || []
    },
  })

  const generateMutation = useMutation({
    mutationFn: async ({ report_type, period_days }: { report_type: string; period_days: number }) => {
      const { data, error } = await supabase.functions.invoke('reports', {
        body: { path: '/reports/generate', method: 'POST', data: { report_type, period_days } }
      })
      if (error) throw new Error(error.message)
      return data.report as ReportRecord
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REPORTS_QUERY_KEY }),
  })

  const generateReport = async (reportType: string, periodDays: number) => {
    try {
      const data = await generateMutation.mutateAsync({ report_type: reportType, period_days: periodDays })
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  const downloadReport = async (reportId: string) => {
    try {
      const { data, error } = await supabase.functions.invoke('reports', {
        body: { path: `/reports/${reportId}/download` }
      })
      if (error) throw new Error(error.message)
      // window.open returns null (or a closed window) when the browser's
      // popup blocker steps in — that used to fail completely silently.
      const opened = window.open(data.url, '_blank')
      if (!opened || opened.closed) {
        return { error: "Your browser blocked the download popup. Allow popups for this site and try again, or copy this link: " + data.url }
      }
      return { error: null }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    reports,
    reportTypes,
    loading,
    generating: generateMutation.isPending,
    generateReport,
    downloadReport,
  }
}
