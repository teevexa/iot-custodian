import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useIncidents, Incident, getIncidentDeviceLabel } from '@/hooks/useIncidents';
import { useDevices } from '@/hooks/useDevices';
import { useToast } from '@/hooks/use-toast';
import IncidentDetailDialog from '@/components/IncidentDetailDialog';
import { BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  AlertTriangle,
  Shield,
  Clock,
  User,
  Search,
  AlertCircle,
  CheckCircle,
  Bell,
  Zap,
  Plus,
  Activity,
  BarChart3
} from 'lucide-react';
import { cn } from '@/lib/utils';

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'hsl(var(--destructive))',
  warning: 'hsl(var(--warning))',
  info: 'hsl(var(--primary))',
};

const IncidentManagement = () => {
  const { incidents, loading, error, updateIncident, createIncident, creating } = useIncidents();
  const { devices } = useDevices();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSeverity, setSelectedSeverity] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newIncident, setNewIncident] = useState<{ title: string; description: string; device_id: string; alert_level: Incident['alert_level'] }>({
    title: '',
    description: '',
    device_id: 'none',
    alert_level: 'info',
  });

  const filteredIncidents = incidents.filter(incident => {
    const matchesSearch = incident.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                         (incident.description?.toLowerCase() || '').includes(searchQuery.toLowerCase()) ||
                         (incident.device?.name?.toLowerCase() || '').includes(searchQuery.toLowerCase());

    const matchesSeverity = selectedSeverity === 'all' || incident.alert_level === selectedSeverity;
    const matchesStatus = selectedStatus === 'all' || incident.status === selectedStatus;

    return matchesSearch && matchesSeverity && matchesStatus;
  });

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical': return 'text-destructive border-destructive bg-destructive/10';
      case 'warning': return 'text-warning border-warning bg-warning/10';
      case 'info': return 'text-primary border-primary bg-primary/10';
      default: return 'text-muted-foreground border-muted bg-muted/10';
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case 'critical': return <AlertTriangle className="w-4 h-4 text-destructive animate-pulse" />;
      case 'warning': return <AlertTriangle className="w-4 h-4 text-warning" />;
      case 'info': return <AlertTriangle className="w-4 h-4 text-primary" />;
      default: return <AlertTriangle className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const getStatusBadge = (status: string) => {
    const variants = {
      new: 'bg-primary text-primary-foreground',
      investigating: 'bg-warning text-warning-foreground',
      resolved: 'bg-success text-success-foreground'
    };

    return (
      <Badge className={variants[status as keyof typeof variants] || 'bg-muted text-muted-foreground'}>
        {status.charAt(0).toUpperCase() + status.slice(1)}
      </Badge>
    );
  };

  const updateIncidentStatus = async (incidentId: string, newStatus: string) => {
    const result = await updateIncident(incidentId, { status: newStatus as Incident['status'] });
    if (result.error) {
      toast({
        title: "Error",
        description: "Failed to update incident status",
        variant: "destructive"
      });
    } else {
      toast({
        title: "Success",
        description: "Incident status updated successfully"
      });
    }
  };

  const handleCreateIncident = async () => {
    if (!newIncident.title.trim()) {
      toast({ title: 'Title required', description: 'Give the incident a title.', variant: 'destructive' });
      return;
    }
    const result = await createIncident({
      title: newIncident.title.trim(),
      description: newIncident.description.trim() || undefined,
      device_id: newIncident.device_id === 'none' ? undefined : newIncident.device_id,
      alert_level: newIncident.alert_level,
    });
    if (result.error) {
      toast({ title: 'Failed to create incident', description: result.error, variant: 'destructive' });
    } else {
      toast({ title: 'Incident created', description: newIncident.title });
      setNewIncident({ title: '', description: '', device_id: 'none', alert_level: 'info' });
      setIsCreateOpen(false);
    }
  };

  const resolvedWithTime = incidents.filter((i) => i.resolved_at);
  const avgResolutionHours = resolvedWithTime.length > 0
    ? Math.max(
        0,
        resolvedWithTime.reduce(
          (sum, i) => sum + (new Date(i.resolved_at as string).getTime() - new Date(i.created_at).getTime()),
          0
        ) / resolvedWithTime.length / 3600000
      )
    : null;

  const incidentCounts = {
    total: incidents.length,
    new: incidents.filter(i => i.status === 'new').length,
    investigating: incidents.filter(i => i.status === 'investigating').length,
    resolved: incidents.filter(i => i.status === 'resolved').length,
    critical: incidents.filter(i => i.alert_level === 'critical').length,
    avgResolutionTime: avgResolutionHours !== null ? `${avgResolutionHours.toFixed(1)}h` : 'n/a'
  };

  // Real breakdowns for the Analytics tab, computed from the incidents
  // already loaded — no separate "coming soon" placeholder.
  const categoryBreakdown = Object.entries(
    incidents.reduce<Record<string, number>>((acc, i) => {
      const key = (i.metadata as { type?: string })?.type === 'fleet_correlation' ? 'Fleet correlation' : i.device ? 'Single device' : 'Manual';
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {})
  ).map(([name, value]) => ({ name, value }));

  const severityBreakdown = (['critical', 'warning', 'info'] as const).map((level) => ({
    name: level,
    value: incidents.filter((i) => i.alert_level === level).length,
  }));

  const last14Days = Array.from({ length: 14 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - (13 - i));
    day.setHours(0, 0, 0, 0);
    const next = new Date(day.getTime() + 24 * 60 * 60 * 1000);
    const dayIncidents = incidents.filter((inc) => {
      const t = new Date(inc.created_at).getTime();
      return t >= day.getTime() && t < next.getTime();
    });
    const dayResolved = dayIncidents.filter((inc) => {
      if (!inc.resolved_at) return false;
      const t = new Date(inc.resolved_at).getTime();
      return t >= day.getTime() && t < next.getTime();
    }).length;
    return {
      label: day.toLocaleDateString([], { month: 'short', day: 'numeric' }),
      opened: dayIncidents.length,
      resolved: dayResolved,
    };
  });

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-3xl font-bold">Incident Management</h2>
          <p className="text-muted-foreground">Comprehensive incident tracking and resolution</p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button className="bg-gradient-primary">
              <Plus className="w-4 h-4 mr-2" />
              Create Incident
            </Button>
          </DialogTrigger>
          <DialogContent className="glass">
            <DialogHeader>
              <DialogTitle>Create an Incident</DialogTitle>
              <DialogDescription>Manually open an incident that wasn't automatically detected.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="incident-title">Title</Label>
                <Input id="incident-title" value={newIncident.title} onChange={(e) => setNewIncident({ ...newIncident, title: e.target.value })} placeholder="e.g. Suspicious login pattern" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="incident-description">Description</Label>
                <Textarea id="incident-description" value={newIncident.description} onChange={(e) => setNewIncident({ ...newIncident, description: e.target.value })} rows={3} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Device (optional)</Label>
                  <Select value={newIncident.device_id} onValueChange={(v) => setNewIncident({ ...newIncident, device_id: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Not tied to a device</SelectItem>
                      {devices.map((d) => (
                        <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Severity</Label>
                  <Select value={newIncident.alert_level} onValueChange={(v) => setNewIncident({ ...newIncident, alert_level: v as Incident['alert_level'] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="info">Info</SelectItem>
                      <SelectItem value="warning">Warning</SelectItem>
                      <SelectItem value="critical">Critical</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button className="w-full bg-gradient-primary" onClick={handleCreateIncident} disabled={creating}>
                {creating ? 'Creating...' : 'Create Incident'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Couldn't load incidents: {error}
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Total</p>
                <p className="text-2xl font-bold">{loading ? '...' : incidentCounts.total}</p>
              </div>
              <Shield className="w-8 h-8 text-primary" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">New</p>
                <p className="text-2xl font-bold text-primary">{loading ? '...' : incidentCounts.new}</p>
              </div>
              <Bell className="w-8 h-8 text-primary" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Active</p>
                <p className="text-2xl font-bold text-warning">{loading ? '...' : incidentCounts.investigating}</p>
              </div>
              <Activity className="w-8 h-8 text-warning" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Critical</p>
                <p className="text-2xl font-bold text-destructive">{loading ? '...' : incidentCounts.critical}</p>
              </div>
              <AlertTriangle className="w-8 h-8 text-destructive animate-pulse" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Resolved</p>
                <p className="text-2xl font-bold text-success">{loading ? '...' : incidentCounts.resolved}</p>
              </div>
              <CheckCircle className="w-8 h-8 text-success" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Avg Resolution</p>
                <p className="text-2xl font-bold">{loading ? '...' : incidentCounts.avgResolutionTime}</p>
              </div>
              <Clock className="w-8 h-8 text-primary" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="active" className="space-y-6">
        <TabsList className="glass">
          <TabsTrigger value="active">Active Incidents</TabsTrigger>
          <TabsTrigger value="resolved">Resolved</TabsTrigger>
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
        </TabsList>

        <TabsContent value="active" className="space-y-6">
          {/* Search and Filters */}
          <Card className="glass shadow-card">
            <CardContent className="p-4">
              <div className="flex items-center gap-4">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="Search incidents by title, device, or description..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10"
                  />
                </div>
                <Select value={selectedSeverity} onValueChange={setSelectedSeverity}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder="All Severities" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Severities</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                    <SelectItem value="warning">Warning</SelectItem>
                    <SelectItem value="info">Info</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={selectedStatus} onValueChange={setSelectedStatus}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder="All Statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="new">New</SelectItem>
                    <SelectItem value="investigating">Investigating</SelectItem>
                    <SelectItem value="resolved">Resolved</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {/* Incidents List */}
          <div className="space-y-4">
            {loading ? (
              <div className="text-center py-12">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto"></div>
              </div>
            ) : filteredIncidents.filter(i => i.status !== 'resolved').map((incident) => (
              <Card key={incident.id} className={cn(
                "glass shadow-card transition-all duration-200 hover:shadow-lg",
                incident.alert_level === 'critical' && "border-l-4 border-l-destructive"
              )}>
                <CardContent className="p-6">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-start gap-3 mb-3">
                        {getSeverityIcon(incident.alert_level)}
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <h3 className="text-lg font-semibold">{incident.title}</h3>
                            <Badge className={getSeverityColor(incident.alert_level)}>
                              {incident.alert_level.toUpperCase()}
                            </Badge>
                            {getStatusBadge(incident.status)}
                          </div>
                          <p className="text-muted-foreground mb-3">{incident.description || 'No description available'}</p>
                          <div className="flex items-center gap-4 text-sm text-muted-foreground">
                            <div className="flex items-center gap-1">
                              <Zap className="w-3 h-3" />
                              {getIncidentDeviceLabel(incident)}
                            </div>
                            <div className="flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {new Date(incident.created_at).toLocaleString()}
                            </div>
                            {incident.assigned_user && (
                              <div className="flex items-center gap-1">
                                <User className="w-3 h-3" />
                                {incident.assigned_user.full_name || incident.assigned_user.email}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2">
                      {incident.status === 'new' && (
                        <Button
                          size="sm"
                          className="bg-gradient-primary"
                          onClick={() => updateIncidentStatus(incident.id, 'investigating')}
                        >
                          Investigate
                        </Button>
                      )}
                      {incident.status === 'investigating' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-success border-success"
                          onClick={() => updateIncidentStatus(incident.id, 'resolved')}
                        >
                          Mark Resolved
                        </Button>
                      )}
                      <IncidentDetailDialog incident={incident} getSeverityColor={getSeverityColor} getStatusBadge={getStatusBadge} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="resolved" className="space-y-6">
          <div className="space-y-4">
            {filteredIncidents.filter(i => i.status === 'resolved').map((incident) => (
              <Card key={incident.id} className="glass shadow-card opacity-75">
                <CardContent className="p-6">
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-3">
                      <CheckCircle className="w-5 h-5 text-success" />
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <h3 className="text-lg font-semibold">{incident.title}</h3>
                          <Badge className="bg-success text-success-foreground">RESOLVED</Badge>
                        </div>
                        <p className="text-muted-foreground mb-2">{incident.description || 'No description available'}</p>
                        <div className="flex items-center gap-4 text-sm text-muted-foreground">
                          <div className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Resolved: {incident.resolved_at ? new Date(incident.resolved_at).toLocaleString() : 'Unknown'}
                          </div>
                          <div className="flex items-center gap-1">
                            <User className="w-3 h-3" />
                            {incident.assigned_user?.full_name || incident.assigned_user?.email || 'System'}
                          </div>
                        </div>
                      </div>
                    </div>
                    <IncidentDetailDialog incident={incident} getSeverityColor={getSeverityColor} getStatusBadge={getStatusBadge} />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="analytics" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="glass shadow-card">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BarChart3 className="w-5 h-5" />
                  Opened vs. Resolved — Last 14 Days
                </CardTitle>
              </CardHeader>
              <CardContent>
                {incidents.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">No incident data yet.</div>
                ) : (
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={last14Days}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="label" stroke="hsl(var(--muted-foreground))" fontSize={11} />
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                      <Tooltip contentStyle={{ backgroundColor: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px' }} />
                      <Bar dataKey="opened" name="Opened" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="resolved" name="Resolved" fill="hsl(var(--success))" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card className="glass shadow-card">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="w-5 h-5" />
                  Incident Categories
                </CardTitle>
              </CardHeader>
              <CardContent>
                {incidents.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">No incident data yet.</div>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height={200}>
                      <PieChart>
                        <Pie data={severityBreakdown} cx="50%" cy="50%" innerRadius={40} outerRadius={80} paddingAngle={5} dataKey="value">
                          {severityBreakdown.map((entry) => (
                            <Cell key={entry.name} fill={SEVERITY_COLORS[entry.name]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="mt-2 space-y-1.5">
                      {categoryBreakdown.map((c) => (
                        <div key={c.name} className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">{c.name}</span>
                          <span className="font-medium">{c.value}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {!loading && filteredIncidents.length === 0 && (
        <Card className="glass shadow-card">
          <CardContent className="p-12 text-center">
            <Shield className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">No incidents found</h3>
            <p className="text-muted-foreground">
              No incidents match your current filters.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default IncidentManagement;
