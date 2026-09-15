import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from './useAuth'

export interface IncidentComment {
  id: string
  incident_id: string
  author_user_id: string
  body: string
  created_at: string
  author?: {
    full_name?: string
    email: string
  }
}

export function useIncidentComments(incidentId: string | null) {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const queryKey = ['incident-comments', incidentId] as const

  const { data: comments = [], isLoading: loading, error: queryError } = useQuery({
    queryKey,
    queryFn: async (): Promise<IncidentComment[]> => {
      const { data, error } = await supabase.functions.invoke('incident-management', {
        body: { path: `/incidents/${incidentId}/comments` }
      })
      if (error) throw new Error(error.message)
      return data.comments || []
    },
    enabled: !!session && !!incidentId,
  })

  const addMutation = useMutation({
    mutationFn: async (body: string) => {
      const { data, error } = await supabase.functions.invoke('incident-management', {
        body: { path: `/incidents/${incidentId}/comments`, method: 'POST', data: { body } }
      })
      if (error) throw new Error(error.message)
      return data.comment
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })

  const addComment = async (body: string) => {
    try {
      const data = await addMutation.mutateAsync(body)
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Unknown error' }
    }
  }

  return {
    comments,
    loading,
    error: queryError instanceof Error ? queryError.message : null,
    addComment,
    adding: addMutation.isPending,
  }
}
