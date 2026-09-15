import { useEffect, useState } from 'react'
import { supabase } from '@/integrations/supabase/client'
import { useAuth } from '@/hooks/useAuth'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useToast } from '@/hooks/use-toast'
import { DEVICES_QUERY_KEY } from '@/hooks/useDevices'
import { INCIDENTS_QUERY_KEY } from '@/hooks/useIncidents'

const DemoDataSetup = () => {
  const { user } = useAuth()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [hasData, setHasData] = useState(true) // assume yes until checked, to avoid a flash
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    checkExistingData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  const checkExistingData = async () => {
    if (!user) return

    const { count } = await supabase
      .from('devices')
      .select('*', { count: 'exact', head: true })

    setHasData((count ?? 0) > 0)
  }

  const createDemoData = async () => {
    if (!user) return

    setLoading(true)
    const { error } = await supabase.functions.invoke('demo-data', { body: {} })
    setLoading(false)

    if (error) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to create demo data. Please try again.',
        variant: 'destructive',
      })
      return
    }

    queryClient.invalidateQueries({ queryKey: DEVICES_QUERY_KEY })
    queryClient.invalidateQueries({ queryKey: INCIDENTS_QUERY_KEY })
    toast({
      title: 'Demo Data Created',
      description: 'Sample devices, incidents, and telemetry data have been created successfully!',
    })
    setHasData(true)
  }

  if (!user || hasData) return null

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>Welcome to IoT Custodian Platform</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground mb-4">
          It looks like you don't have any data yet. Would you like to create some demo data to explore the platform?
        </p>
        <Button
          onClick={createDemoData}
          disabled={loading}
          className="bg-gradient-primary"
        >
          {loading ? "Creating Demo Data..." : "Create Demo Data"}
        </Button>
      </CardContent>
    </Card>
  )
}

export default DemoDataSetup
