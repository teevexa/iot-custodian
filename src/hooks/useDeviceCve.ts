import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'

export interface CveFinding {
  id: string
  device_id: string
  cve_id: string
  description: string | null
  severity: string | null
  cvss_score: number | null
  published_date: string | null
  checked_at: string
}

export function useDeviceCve(deviceId: string | null) {
  const queryClient = useQueryClient()
  const queryKey = ['device-cve', deviceId]

  const { data: findings = [], isLoading: loading } = useQuery({
    queryKey,
    enabled: !!deviceId,
    queryFn: async (): Promise<CveFinding[]> => {
      const { data, error } = await supabase.functions.invoke('cve-intelligence', {
        body: { path: '/findings', data: { device_id: deviceId } }
      })
      if (error) throw new Error(error.message)
      return data.findings || []
    },
  })

  const checkMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('cve-intelligence', {
        body: { path: '/check', method: 'POST', data: { device_id: deviceId } }
      })
      if (error) {
        // supabase-js surfaces non-2xx FunctionsHttpError without the JSON
        // body by default — pull our real error message out of the response.
        const context = (error as { context?: Response }).context
        const body = context ? await context.json().catch(() => null) : null
        throw new Error(body?.error || error.message)
      }
      return data.findings as CveFinding[]
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })

  const checkForVulnerabilities = async () => {
    try {
      const data = await checkMutation.mutateAsync()
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    findings,
    loading,
    checking: checkMutation.isPending,
    checkForVulnerabilities,
  }
}
