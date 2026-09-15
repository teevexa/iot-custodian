import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useDevices, Device } from '@/hooks/useDevices';
import { useDeviceCve } from '@/hooks/useDeviceCve';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Wifi,
  WifiOff,
  AlertTriangle,
  AlertCircle,
  Plus,
  Search,
  MoreHorizontal,
  Activity,
  MapPin,
  Calendar,
  ShieldAlert,
  ShieldCheck,
  ExternalLink,
  Copy,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const SEVERITY_BADGE: Record<string, string> = {
  CRITICAL: 'bg-destructive text-destructive-foreground',
  HIGH: 'bg-destructive/80 text-destructive-foreground',
  MEDIUM: 'bg-warning text-warning-foreground',
  LOW: 'bg-secondary text-secondary-foreground',
};

interface RecentTelemetryRow {
  id: string;
  created_at: string;
  sensor_data: Record<string, unknown>;
  anomaly_score: number;
  is_anomaly: boolean;
}

const DeviceManagement = () => {
  const { devices, loading, error, createDevice, updateDevice, deleteDevice, rotateApiKey, creating } = useDevices();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [vendorDraft, setVendorDraft] = useState('');
  const [productDraft, setProductDraft] = useState('');
  const [savingVendorProduct, setSavingVendorProduct] = useState(false);
  const { findings, checking, checkForVulnerabilities } = useDeviceCve(selectedDevice?.id ?? null);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [newDevice, setNewDevice] = useState({ name: '', device_type: '', firmware_version: '', location: '' });
  const [revealedKey, setRevealedKey] = useState<{ deviceName: string; apiKey: string } | null>(null);

  const [logs, setLogs] = useState<RecentTelemetryRow[] | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsOpenFor, setLogsOpenFor] = useState<string | null>(null);

  useEffect(() => {
    setVendorDraft(selectedDevice?.vendor ?? '');
    setProductDraft(selectedDevice?.product ?? '');
    // Only reset the draft when a different device is opened, not on every
    // field change (which would clobber in-progress typing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDevice?.id]);

  const handleSaveVendorProduct = async () => {
    if (!selectedDevice) return;
    setSavingVendorProduct(true);
    const { error } = await updateDevice(selectedDevice.id, { vendor: vendorDraft, product: productDraft });
    setSavingVendorProduct(false);
    if (error) {
      toast({ title: 'Failed to save', description: error, variant: 'destructive' });
    } else {
      setSelectedDevice({ ...selectedDevice, vendor: vendorDraft, product: productDraft });
      toast({ title: 'Saved', description: 'Vendor and product updated.' });
    }
  };

  const handleCheckCve = async () => {
    const { error, data } = await checkForVulnerabilities();
    if (error) {
      toast({ title: 'Vulnerability check failed', description: error, variant: 'destructive' });
    } else {
      toast({
        title: 'Vulnerability check complete',
        description: data && data.length > 0 ? `${data.length} known CVE(s) found for this firmware.` : 'No known vulnerabilities found.',
      });
    }
  };

  const handleAddDevice = async () => {
    if (!newDevice.name.trim() || !newDevice.device_type.trim()) {
      toast({ title: 'Missing fields', description: 'Name and device type are required.', variant: 'destructive' });
      return;
    }
    const { data, error } = await createDevice({
      name: newDevice.name.trim(),
      device_type: newDevice.device_type.trim(),
      firmware_version: newDevice.firmware_version.trim() || undefined,
      location: newDevice.location.trim() || undefined,
    });
    if (error || !data) {
      toast({ title: 'Failed to add device', description: error ?? 'Unknown error', variant: 'destructive' });
      return;
    }
    setIsAddOpen(false);
    setNewDevice({ name: '', device_type: '', firmware_version: '', location: '' });
    setRevealedKey({ deviceName: data.device.name, apiKey: data.apiKey });
    toast({ title: 'Device added', description: `${data.device.name} is ready to receive telemetry.` });
  };

  const handleDeleteDevice = async (device: Device) => {
    const { error } = await deleteDevice(device.id);
    if (error) {
      toast({ title: 'Failed to delete device', description: error, variant: 'destructive' });
    } else {
      toast({ title: 'Device deleted', description: `${device.name} has been removed.` });
      setSelectedDevice(null);
    }
  };

  const handleRotateKey = async (device: Device) => {
    const { data: apiKey, error } = await rotateApiKey(device.id);
    if (error || !apiKey) {
      toast({ title: 'Failed to rotate key', description: error ?? 'Unknown error', variant: 'destructive' });
    } else {
      setRevealedKey({ deviceName: device.name, apiKey });
      toast({ title: 'API key rotated', description: 'The previous key no longer works.' });
    }
  };

  const handleCopyKey = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      toast({ title: 'Copied to clipboard' });
    } catch {
      toast({ title: 'Could not copy', description: 'Copy the key manually instead.', variant: 'destructive' });
    }
  };

  const handleViewLogs = async (device: Device) => {
    setLogsOpenFor(device.id);
    setLogsLoading(true);
    setLogs(null);
    const { data, error } = await supabase.functions.invoke('device-management', {
      body: { path: `/devices/${device.id}/telemetry` },
    });
    setLogsLoading(false);
    if (error) {
      toast({ title: 'Failed to load logs', description: error.message, variant: 'destructive' });
      return;
    }
    setLogs(data.telemetry ?? []);
  };

  const filteredDevices = devices.filter(device => {
    const matchesSearch =
      device.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      device.device_type.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (device.location?.toLowerCase() || '').includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === 'all' || device.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'online':
        return <Wifi className="w-4 h-4 text-device-online" />;
      case 'offline':
        return <WifiOff className="w-4 h-4 text-device-offline" />;
      case 'maintenance':
        return <AlertTriangle className="w-4 h-4 text-device-warning" />;
      default:
        return <WifiOff className="w-4 h-4 text-device-offline" />;
    }
  };

  const getStatusBadge = (status: string) => {
    const variants = {
      online: 'bg-device-online text-device-online',
      offline: 'bg-device-offline text-device-offline',
      maintenance: 'bg-device-warning text-device-warning'
    };

    const displayStatus = status === 'maintenance' ? 'warning' : status;

    return (
      <Badge className={cn('status-' + status, variants[status as keyof typeof variants])}>
        {displayStatus.charAt(0).toUpperCase() + displayStatus.slice(1)}
      </Badge>
    );
  };

  const statusCounts = {
    online: devices.filter(d => d.status === 'online').length,
    offline: devices.filter(d => d.status === 'offline').length,
    warning: devices.filter(d => d.status === 'maintenance').length
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-3xl font-bold">Device Management</h2>
          <p className="text-muted-foreground">Monitor and manage all IoT devices</p>
        </div>
        <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
          <DialogTrigger asChild>
            <Button className="bg-gradient-primary">
              <Plus className="w-4 h-4 mr-2" />
              Add Device
            </Button>
          </DialogTrigger>
          <DialogContent className="glass">
            <DialogHeader>
              <DialogTitle>Add a Device</DialogTitle>
              <DialogDescription>
                A unique API key is generated for it — shown once, right after creation.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="device-name">Name</Label>
                <Input id="device-name" value={newDevice.name} onChange={(e) => setNewDevice({ ...newDevice, name: e.target.value })} placeholder="e.g. Lobby Camera" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="device-type">Type</Label>
                <Input id="device-type" value={newDevice.device_type} onChange={(e) => setNewDevice({ ...newDevice, device_type: e.target.value })} placeholder="e.g. camera, sensor, network" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="device-firmware">Firmware Version</Label>
                  <Input id="device-firmware" value={newDevice.firmware_version} onChange={(e) => setNewDevice({ ...newDevice, firmware_version: e.target.value })} placeholder="1.0.0" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="device-location">Location</Label>
                  <Input id="device-location" value={newDevice.location} onChange={(e) => setNewDevice({ ...newDevice, location: e.target.value })} placeholder="e.g. Main Entrance" />
                </div>
              </div>
              <Button className="w-full bg-gradient-primary" onClick={handleAddDevice} disabled={creating}>
                {creating ? 'Adding...' : 'Add Device'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Couldn't load devices: {error}
        </div>
      )}

      {/* One-time API key reveal */}
      <Dialog open={!!revealedKey} onOpenChange={(open) => !open && setRevealedKey(null)}>
        <DialogContent className="glass">
          <DialogHeader>
            <DialogTitle>API Key for {revealedKey?.deviceName}</DialogTitle>
            <DialogDescription>
              This is shown once. Copy it now and configure it on the device — it can't be viewed again after you close this dialog (you can always rotate to get a new one).
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Input readOnly value={revealedKey?.apiKey ?? ''} className="font-mono text-sm" />
            <Button size="sm" variant="outline" onClick={() => revealedKey && handleCopyKey(revealedKey.apiKey)}>
              <Copy className="w-4 h-4" />
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Total Devices</p>
                <p className="text-2xl font-bold">{devices.length}</p>
              </div>
              <Activity className="w-8 h-8 text-primary" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Online</p>
                <p className="text-2xl font-bold text-device-online">{statusCounts.online}</p>
              </div>
              <Wifi className="w-8 h-8 text-device-online" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Warnings</p>
                <p className="text-2xl font-bold text-device-warning">{statusCounts.warning}</p>
              </div>
              <AlertTriangle className="w-8 h-8 text-device-warning" />
            </div>
          </CardContent>
        </Card>

        <Card className="glass shadow-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Offline</p>
                <p className="text-2xl font-bold text-device-offline">{statusCounts.offline}</p>
              </div>
              <WifiOff className="w-8 h-8 text-device-offline" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Search and Filters */}
      <Card className="glass shadow-card">
        <CardContent className="p-4">
          <div className="flex items-center gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search devices by name, type, or location..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="online">Online</SelectItem>
                <SelectItem value="offline">Offline</SelectItem>
                <SelectItem value="maintenance">Maintenance</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Device Table */}
      <Card className="glass shadow-card">
        <CardHeader>
          <CardTitle>Device Inventory</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Device</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Last Seen</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
                  </TableCell>
                </TableRow>
              ) : filteredDevices.map((device) => (
                <TableRow key={device.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      {getStatusIcon(device.status)}
                      <div>
                        <div className="font-medium">{device.name}</div>
                        <div className="text-sm text-muted-foreground">{device.id}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{device.device_type}</TableCell>
                  <TableCell>{getStatusBadge(device.status)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-muted-foreground" />
                      {device.location || 'No location'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-muted-foreground" />
                      {device.last_heartbeat ? new Date(device.last_heartbeat).toLocaleString() : 'Never'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`View details for ${device.name}`}
                          onClick={() => setSelectedDevice(device)}
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="glass max-h-[85vh] overflow-y-auto">
                        <DialogHeader>
                          <DialogTitle>Device Details: {selectedDevice?.name}</DialogTitle>
                          <DialogDescription>
                            Detailed information and controls for this device.
                          </DialogDescription>
                        </DialogHeader>
                        {selectedDevice && (
                          <div className="space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                              <div>
                                <label className="text-sm font-medium">Device ID</label>
                                <p className="text-sm text-muted-foreground">{selectedDevice.id}</p>
                              </div>
                              <div>
                                <label className="text-sm font-medium">Status</label>
                                <div className="mt-1">{getStatusBadge(selectedDevice.status)}</div>
                              </div>
                              <div>
                                <label className="text-sm font-medium">API Key</label>
                                <div className="flex items-center gap-2">
                                  <p className="text-sm text-muted-foreground font-mono">••••••••{selectedDevice.api_key_last_four}</p>
                                  <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => handleRotateKey(selectedDevice)}>
                                    <RefreshCw className="w-3 h-3 mr-1" />
                                    Rotate
                                  </Button>
                                </div>
                              </div>
                              <div>
                                <label className="text-sm font-medium">Firmware</label>
                                <p className="text-sm text-muted-foreground">{selectedDevice.firmware_version || 'Unknown'}</p>
                              </div>
                              <div>
                                <label className="text-sm font-medium">Created</label>
                                <p className="text-sm text-muted-foreground">{new Date(selectedDevice.created_at).toLocaleDateString()}</p>
                              </div>
                              <div>
                                <label className="text-sm font-medium">Location</label>
                                <p className="text-sm text-muted-foreground">{selectedDevice.location}</p>
                              </div>
                            </div>

                            <div className="border-t border-border pt-4">
                              <label className="text-sm font-medium">Vendor &amp; Product</label>
                              <p className="text-xs text-muted-foreground mb-2">Needed to check this device's firmware against known CVEs.</p>
                              <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <Label htmlFor="vendor" className="text-xs">Vendor</Label>
                                  <Input id="vendor" placeholder="e.g. Cisco" value={vendorDraft} onChange={(e) => setVendorDraft(e.target.value)} />
                                </div>
                                <div className="space-y-1">
                                  <Label htmlFor="product" className="text-xs">Product</Label>
                                  <Input id="product" placeholder="e.g. IP Camera 3000" value={productDraft} onChange={(e) => setProductDraft(e.target.value)} />
                                </div>
                              </div>
                              <Button size="sm" variant="outline" className="mt-2" onClick={handleSaveVendorProduct} disabled={savingVendorProduct}>
                                {savingVendorProduct ? 'Saving...' : 'Save'}
                              </Button>
                            </div>

                            <div className="border-t border-border pt-4">
                              <div className="flex items-center justify-between mb-2">
                                <label className="text-sm font-medium flex items-center gap-1.5">
                                  <ShieldAlert className="w-4 h-4" />
                                  Known Vulnerabilities
                                </label>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={handleCheckCve}
                                  disabled={checking || !selectedDevice.vendor || !selectedDevice.product}
                                >
                                  {checking ? 'Checking NVD...' : 'Check for CVEs'}
                                </Button>
                              </div>
                              {!selectedDevice.vendor || !selectedDevice.product ? (
                                <p className="text-xs text-muted-foreground">Add a vendor and product above to enable a real check against the National Vulnerability Database.</p>
                              ) : findings.length === 0 ? (
                                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                  <ShieldCheck className="w-4 h-4 text-success" />
                                  No known vulnerabilities on record. Run a check to query the NVD live.
                                </div>
                              ) : (
                                <div className="space-y-2 max-h-48 overflow-y-auto">
                                  {findings.map((f) => (
                                    <div key={f.id} className="text-sm bg-muted/50 rounded-md px-3 py-2">
                                      <div className="flex items-center justify-between gap-2">
                                        <a
                                          href={`https://nvd.nist.gov/vuln/detail/${f.cve_id}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="font-mono text-xs font-medium flex items-center gap-1 text-primary hover:underline"
                                        >
                                          {f.cve_id}
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                        {f.severity && (
                                          <Badge className={SEVERITY_BADGE[f.severity] ?? 'bg-secondary'}>
                                            {f.severity}{f.cvss_score != null ? ` ${f.cvss_score}` : ''}
                                          </Badge>
                                        )}
                                      </div>
                                      {f.description && (
                                        <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{f.description}</p>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="border-t border-border pt-4">
                              <div className="flex flex-wrap items-center gap-2">
                                <Dialog open={logsOpenFor === selectedDevice.id} onOpenChange={(open) => !open && setLogsOpenFor(null)}>
                                  <DialogTrigger asChild>
                                    <Button size="sm" variant="outline" onClick={() => handleViewLogs(selectedDevice)}>
                                      View Logs
                                    </Button>
                                  </DialogTrigger>
                                  <DialogContent className="glass max-w-xl max-h-[70vh] overflow-y-auto">
                                    <DialogHeader>
                                      <DialogTitle>Recent Telemetry — {selectedDevice.name}</DialogTitle>
                                      <DialogDescription>The last 50 readings received from this device.</DialogDescription>
                                    </DialogHeader>
                                    {logsLoading ? (
                                      <div className="text-center py-8">
                                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
                                      </div>
                                    ) : !logs || logs.length === 0 ? (
                                      <p className="text-sm text-muted-foreground text-center py-8">No telemetry recorded yet.</p>
                                    ) : (
                                      <div className="space-y-2">
                                        {logs.map((row) => (
                                          <div key={row.id} className="text-xs bg-muted/50 rounded-md px-3 py-2">
                                            <div className="flex items-center justify-between mb-1">
                                              <span className="text-muted-foreground">{new Date(row.created_at).toLocaleString()}</span>
                                              {row.is_anomaly && <Badge className="bg-destructive text-destructive-foreground text-[10px]">anomaly · {row.anomaly_score.toFixed(2)}</Badge>}
                                            </div>
                                            <pre className="font-mono whitespace-pre-wrap break-all text-muted-foreground">{JSON.stringify(row.sensor_data)}</pre>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </DialogContent>
                                </Dialog>

                                {/* Configure/Restart would need a real device command channel this
                                    platform doesn't have (devices only ever push telemetry in) — disabled
                                    rather than faking a control that doesn't do anything. */}
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span>
                                      <Button size="sm" variant="outline" disabled>Configure</Button>
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>Remote configuration isn't available — this platform only receives telemetry from devices, it can't send commands to them.</TooltipContent>
                                </Tooltip>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span>
                                      <Button size="sm" variant="outline" disabled>Restart</Button>
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>Remote restart isn't available — this platform only receives telemetry from devices, it can't send commands to them.</TooltipContent>
                                </Tooltip>

                                <AlertDialog>
                                  <AlertDialogTrigger asChild>
                                    <Button size="sm" variant="outline" className="text-destructive border-destructive ml-auto">
                                      <Trash2 className="w-3 h-3 mr-1" />
                                      Delete
                                    </Button>
                                  </AlertDialogTrigger>
                                  <AlertDialogContent>
                                    <AlertDialogHeader>
                                      <AlertDialogTitle>Delete {selectedDevice.name}?</AlertDialogTitle>
                                      <AlertDialogDescription>
                                        This permanently removes the device, its API key, and its telemetry history. This cannot be undone.
                                      </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                                      <AlertDialogAction onClick={() => handleDeleteDevice(selectedDevice)}>Delete</AlertDialogAction>
                                    </AlertDialogFooter>
                                  </AlertDialogContent>
                                </AlertDialog>
                              </div>
                            </div>
                          </div>
                        )}
                      </DialogContent>
                    </Dialog>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!loading && filteredDevices.length === 0 && (
            <div className="text-center py-8 text-muted-foreground">
              {devices.length === 0 ? 'No devices registered yet.' : 'No devices match your search or filter.'}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default DeviceManagement;
