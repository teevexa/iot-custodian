import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { LineChart, Line, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Shield, AlertTriangle, Activity, Wifi, WifiOff, Database, Zap, AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useDevices } from '@/hooks/useDevices';
import { useIncidents, getIncidentDeviceLabel } from '@/hooks/useIncidents';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

const TIMELINE_QUERY_KEY = ['dashboard-telemetry-timeline'] as const;
const TIMELINE_HOURS = 24;

interface TimelineBucket {
  time: string;
  events: number;
  anomalies: number;
  avgAnomalyScore: number;
}

// telemetry.sensor_data varies per device type, but timestamp, anomaly_score,
// and is_anomaly are uniform across every device — so those are what a
// fleet-wide timeline can honestly aggregate without assuming a device type.
async function fetchTelemetryTimeline(): Promise<TimelineBucket[]> {
  const since = new Date(Date.now() - TIMELINE_HOURS * 60 * 60 * 1000)

  const { data, error } = await supabase
    .from('telemetry')
    .select('created_at, anomaly_score, is_anomaly')
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: true })

  if (error) throw error

  const buckets = new Map<string, { events: number; anomalies: number; scoreSum: number }>()
  const bucketStart = (d: Date) => {
    const bucket = new Date(d)
    bucket.setMinutes(0, 0, 0)
    return bucket
  }

  for (let i = TIMELINE_HOURS - 1; i >= 0; i--) {
    const bucket = bucketStart(new Date(Date.now() - i * 60 * 60 * 1000))
    buckets.set(bucket.toISOString(), { events: 0, anomalies: 0, scoreSum: 0 })
  }

  for (const row of data ?? []) {
    const key = bucketStart(new Date(row.created_at)).toISOString()
    const bucket = buckets.get(key)
    if (!bucket) continue
    bucket.events += 1
    bucket.scoreSum += row.anomaly_score ?? 0
    if (row.is_anomaly) bucket.anomalies += 1
  }

  return Array.from(buckets.entries()).map(([iso, b]) => ({
    time: new Date(iso).toLocaleTimeString([], { hour: 'numeric' }),
    events: b.events,
    anomalies: b.anomalies,
    avgAnomalyScore: b.events > 0 ? Number((b.scoreSum / b.events).toFixed(2)) : 0,
  }))
}

const Dashboard = () => {
  const [currentTime, setCurrentTime] = useState(new Date());
  const { devices, loading: devicesLoading, error: devicesError } = useDevices();
  const { incidents, loading: incidentsLoading, error: incidentsError, updateIncident } = useIncidents();
  const { session } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: timeline = [], isLoading: timelineLoading } = useQuery({
    queryKey: TIMELINE_QUERY_KEY,
    queryFn: fetchTelemetryTimeline,
    enabled: !!session,
  });

  useEffect(() => {
    if (!session) return;
    const channel = supabase
      .channel('dashboard-telemetry-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'telemetry' }, () =>
        queryClient.invalidateQueries({ queryKey: TIMELINE_QUERY_KEY })
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [session, queryClient]);

  useEffect(() => {
    const interval = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const deviceStatusData = [
    { name: 'Online', value: devices.filter(d => d.status === 'online').length, color: 'hsl(var(--device-online))' },
    { name: 'Offline', value: devices.filter(d => d.status === 'offline').length, color: 'hsl(var(--device-offline))' },
    { name: 'Warning', value: devices.filter(d => d.status === 'maintenance').length, color: 'hsl(var(--device-warning))' }
  ];

  const recentAlerts = incidents
    .filter(incident => incident.status !== 'resolved' && (incident.alert_level === 'critical' || incident.alert_level === 'warning'))
    .slice(0, 3)
    .map(incident => ({
      id: incident.id,
      device: getIncidentDeviceLabel(incident),
      type: incident.alert_level === 'critical' ? 'Critical' : 'Warning',
      message: incident.title,
      time: new Date(incident.created_at).toLocaleString(),
      severity: incident.alert_level === 'critical' ? 'critical' : 'medium',
      status: incident.status,
    }));

  // Summed from each device's real 24h telemetry/anomaly counts (computed
  // server-side in device-management) rather than a separate query.
  const { telemetryEvents24h, anomalies24h } = useMemo(() => {
    return devices.reduce(
      (acc, d) => ({
        telemetryEvents24h: acc.telemetryEvents24h + (d.stats?.telemetry_count_24h ?? 0),
        anomalies24h: acc.anomalies24h + (d.stats?.anomaly_count_24h ?? 0),
      }),
      { telemetryEvents24h: 0, anomalies24h: 0 }
    );
  }, [devices]);

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical': return 'anomaly-pulse';
      case 'medium': return 'bg-warning';
      case 'low': return 'bg-primary';
      default: return 'bg-muted';
    }
  };

  const handleInvestigate = async (incidentId: string) => {
    const result = await updateIncident(incidentId, { status: 'investigating' });
    if (result.error) {
      toast({ title: 'Error', description: 'Failed to update incident status', variant: 'destructive' });
    } else {
      toast({ title: 'Success', description: 'Incident marked as investigating' });
    }
  };

  const loadError = devicesError || incidentsError;

  return (
    <div className="min-h-screen bg-background p-6">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold bg-gradient-cyber bg-clip-text text-transparent">
              IoT Custodian Dashboard
            </h1>
            <p className="text-muted-foreground mt-2">
              Real-time security monitoring • Last updated: {currentTime.toLocaleTimeString()}
            </p>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full status-online animate-pulse-cyber"></div>
              <span className="text-sm text-muted-foreground">System Operational</span>
            </div>
            <Button variant="outline" className="glow-border" onClick={() => navigate('/alerts')}>
              <Shield className="w-4 h-4 mr-2" />
              Security Status
            </Button>
          </div>
        </div>
        {loadError && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0" />
            Couldn't load some dashboard data: {loadError}
          </div>
        )}
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        <Card className="glass shadow-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Devices</CardTitle>
            <Activity className="h-4 w-4 text-device-online" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{devicesLoading ? '...' : devices.length}</div>
            <p className="text-xs text-muted-foreground">
              {devices.filter(d => d.status === 'online').length} online now
            </p>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Critical Alerts</CardTitle>
            <AlertTriangle className="h-4 w-4 text-destructive animate-pulse" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-destructive">
              {incidentsLoading ? '...' : incidents.filter(i => i.alert_level === 'critical' && i.status === 'new').length}
            </div>
            <p className="text-xs text-muted-foreground">
              {incidentsLoading ? '' : `${incidents.filter(i => i.status === 'new').length} unresolved total`}
            </p>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Telemetry Events (24h)</CardTitle>
            <Database className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{devicesLoading ? '...' : telemetryEvents24h.toLocaleString()}</div>
            <p className="text-xs text-muted-foreground">
              Across {devices.length} device{devices.length === 1 ? '' : 's'}
            </p>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Anomalies (24h)</CardTitle>
            <Zap className="h-4 w-4 text-warning" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{devicesLoading ? '...' : anomalies24h.toLocaleString()}</div>
            <p className="text-xs text-muted-foreground">
              {telemetryEvents24h > 0 ? `${((anomalies24h / telemetryEvents24h) * 100).toFixed(1)}% of readings` : 'No readings yet'}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="overview" className="space-y-6">
        <TabsList className="glass">
          <TabsTrigger value="overview">System Overview</TabsTrigger>
          <TabsTrigger value="devices">Device Status</TabsTrigger>
          <TabsTrigger value="anomalies">Anomaly Detection</TabsTrigger>
          <TabsTrigger value="alerts">Live Alerts</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Real Telemetry Timeline */}
            <Card className="lg:col-span-2 glass shadow-card">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="w-5 h-5 text-primary" />
                  Telemetry Volume — Last {TIMELINE_HOURS}h
                </CardTitle>
              </CardHeader>
              <CardContent>
                {timelineLoading ? (
                  <div className="h-[300px] flex items-center justify-center">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={300}>
                    <LineChart data={timeline}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="time" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'hsl(var(--card))',
                          border: '1px solid hsl(var(--border))',
                          borderRadius: '8px'
                        }}
                      />
                      <Line type="monotone" dataKey="events" name="Telemetry events" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="anomalies" name="Anomalies" stroke="hsl(var(--destructive))" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* Device Status Distribution */}
            <Card className="glass shadow-card">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Wifi className="w-5 h-5 text-device-online" />
                  Device Status
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie
                      data={deviceStatusData}
                      cx="50%"
                      cy="50%"
                      innerRadius={40}
                      outerRadius={80}
                      paddingAngle={5}
                      dataKey="value"
                    >
                      {deviceStatusData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="mt-4 space-y-2">
                  {deviceStatusData.map((item, index) => (
                    <div key={index} className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="text-sm">{item.name}</span>
                      </div>
                      <span className="text-sm font-medium">{item.value}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="devices" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Wifi className="w-5 h-5 text-primary" />
                Device Status
              </CardTitle>
            </CardHeader>
            <CardContent>
              {devicesLoading ? (
                <div className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
                </div>
              ) : devices.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">No devices registered yet</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Device</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Last Heartbeat</TableHead>
                      <TableHead>Anomalies (24h)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {devices.map((device) => (
                      <TableRow key={device.id}>
                        <TableCell>
                          <div className="font-medium">{device.name}</div>
                          <div className="text-xs text-muted-foreground">{device.device_type}</div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {device.status === 'online' ? (
                              <Wifi className="w-4 h-4 text-device-online" />
                            ) : (
                              <WifiOff className="w-4 h-4 text-device-offline" />
                            )}
                            <span className="capitalize">{device.status}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          {device.last_heartbeat ? new Date(device.last_heartbeat).toLocaleString() : 'Never'}
                        </TableCell>
                        <TableCell>{device.stats?.anomaly_count_24h ?? 0}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="alerts" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-destructive" />
                Live Security Alerts
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {incidentsLoading ? (
                  <div className="text-center py-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
                  </div>
                ) : recentAlerts.length > 0 ? (
                  recentAlerts.map((alert) => (
                    <div key={alert.id} className={cn(
                      "p-4 rounded-lg border glass",
                      getSeverityColor(alert.severity)
                    )}>
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <Badge variant={alert.severity === 'critical' ? 'destructive' : 'secondary'}>
                              {alert.type}
                            </Badge>
                            <span className="text-sm font-medium">{alert.device}</span>
                          </div>
                          <p className="text-sm text-muted-foreground">{alert.message}</p>
                          <p className="text-xs text-muted-foreground mt-1">{alert.time}</p>
                        </div>
                        {alert.status === 'new' && (
                          <Button size="sm" variant="outline" onClick={() => handleInvestigate(alert.id)}>
                            Investigate
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    No recent alerts
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="anomalies" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Zap className="w-5 h-5 text-warning" />
                Average Anomaly Score — Last {TIMELINE_HOURS}h
              </CardTitle>
            </CardHeader>
            <CardContent>
              {timelineLoading ? (
                <div className="h-[300px] flex items-center justify-center">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={300}>
                  <AreaChart data={timeline}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="time" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                    <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} domain={[0, 1]} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        border: '1px solid hsl(var(--border))',
                        borderRadius: '8px'
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="avgAnomalyScore"
                      name="Avg anomaly score"
                      stroke="hsl(var(--destructive))"
                      fill="hsl(var(--destructive) / 0.2)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default Dashboard;
