import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
  FileText,
  Download,
  Search,
  Activity,
  AlertTriangle,
  Database,
  Clock,
  User,
  Wifi,
  Plus,
  ShieldOff,
  Settings as SettingsIcon
} from 'lucide-react';
import { useAuditLog } from '@/hooks/useAuditLog';
import { useReports } from '@/hooks/useReports';
import { useUsers } from '@/hooks/useUsers';
import { useToast } from '@/hooks/use-toast';

const ENTITY_ICON: Record<string, React.ElementType> = {
  device: Wifi,
  incident: AlertTriangle,
  user: User,
  report: FileText,
  telemetry: Activity,
  settings: SettingsIcon,
};

const ReportsLogs = () => {
  const { entries, loading: logsLoading, isAdmin } = useAuditLog();
  const { reports, reportTypes, loading: reportsLoading, generating, generateReport, downloadReport } = useReports();
  const { users } = useUsers();
  const { toast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEntity, setSelectedEntity] = useState<string>('all');
  const [isGenerateOpen, setIsGenerateOpen] = useState(false);
  const [selectedReportType, setSelectedReportType] = useState<string>('');
  const [selectedPeriod, setSelectedPeriod] = useState('30');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const emailByUserId = new Map(users.map((u) => [u.user_id, u.email]));

  const filteredEntries = entries.filter((entry) => {
    const matchesSearch =
      entry.action.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (entry.entity_id ?? '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesEntity = selectedEntity === 'all' || entry.entity_type === selectedEntity;
    return matchesSearch && matchesEntity;
  });

  const entityCounts = entries.reduce<Record<string, number>>((acc, e) => {
    acc[e.entity_type] = (acc[e.entity_type] ?? 0) + 1;
    return acc;
  }, {});

  const handleGenerate = async () => {
    if (!selectedReportType) return;
    const { error } = await generateReport(selectedReportType, Number(selectedPeriod));
    if (error) {
      toast({ title: 'Failed to generate report', description: error, variant: 'destructive' });
    } else {
      toast({ title: 'Report generated', description: 'Your report is ready to download.' });
      setIsGenerateOpen(false);
    }
  };

  const handleDownload = async (reportId: string) => {
    setDownloadingId(reportId);
    const { error } = await downloadReport(reportId);
    setDownloadingId(null);
    if (error) {
      toast({ title: 'Failed to download report', description: error, variant: 'destructive' });
    }
  };

  const formatSize = (bytes: number | null) => {
    if (!bytes) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-3xl font-bold">Reports & Logs</h2>
          <p className="text-muted-foreground">Real activity trail and on-demand reports generated from live data</p>
        </div>
      </div>

      <Tabs defaultValue="logs" className="space-y-6">
        <TabsList className="glass">
          <TabsTrigger value="logs">Activity Log</TabsTrigger>
          <TabsTrigger value="reports">Generated Reports</TabsTrigger>
        </TabsList>

        <TabsContent value="logs" className="space-y-6">
          {!isAdmin ? (
            <Card className="glass shadow-card">
              <CardContent className="p-12 text-center">
                <ShieldOff className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">Admin access required</h3>
                <p className="text-muted-foreground">
                  The activity log records real account actions and is only visible to administrators.
                </p>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Log Stats */}
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <Card className="glass shadow-card">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-muted-foreground">Total Entries</p>
                        <p className="text-2xl font-bold">{logsLoading ? '...' : entries.length}</p>
                      </div>
                      <Database className="w-8 h-8 text-primary" />
                    </div>
                  </CardContent>
                </Card>
                {(['device', 'incident', 'user', 'report'] as const).map((type) => {
                  const Icon = ENTITY_ICON[type];
                  return (
                    <Card key={type} className="glass shadow-card">
                      <CardContent className="p-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm font-medium text-muted-foreground capitalize">{type}s</p>
                            <p className="text-2xl font-bold">{logsLoading ? '...' : entityCounts[type] ?? 0}</p>
                          </div>
                          <Icon className="w-8 h-8 text-primary" />
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>

              {/* Search and Filters */}
              <Card className="glass shadow-card">
                <CardContent className="p-4">
                  <div className="flex items-center gap-4">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input
                        placeholder="Search by action or entity ID..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-10"
                      />
                    </div>
                    <Select value={selectedEntity} onValueChange={setSelectedEntity}>
                      <SelectTrigger className="w-[160px]">
                        <SelectValue placeholder="All Types" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Types</SelectItem>
                        <SelectItem value="device">Device</SelectItem>
                        <SelectItem value="incident">Incident</SelectItem>
                        <SelectItem value="user">User</SelectItem>
                        <SelectItem value="report">Report</SelectItem>
                        <SelectItem value="telemetry">Telemetry</SelectItem>
                        <SelectItem value="settings">Settings</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>

              {/* Logs Table */}
              <Card className="glass shadow-card">
                <CardHeader>
                  <CardTitle>Activity Log</CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Timestamp</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Action</TableHead>
                        <TableHead>Actor</TableHead>
                        <TableHead>Entity</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {logsLoading ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center py-8">
                            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
                          </TableCell>
                        </TableRow>
                      ) : filteredEntries.map((entry) => {
                        const Icon = ENTITY_ICON[entry.entity_type] ?? Database;
                        return (
                          <TableRow key={entry.id}>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                <Clock className="w-3 h-3 text-muted-foreground" />
                                {new Date(entry.created_at).toLocaleString()}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Icon className="w-4 h-4 text-primary" />
                                <span className="capitalize">{entry.entity_type}</span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="secondary" className="font-mono text-xs">{entry.action}</Badge>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1 text-sm">
                                <User className="w-3 h-3 text-muted-foreground" />
                                {entry.actor_user_id ? emailByUserId.get(entry.actor_user_id) ?? entry.actor_user_id : 'system'}
                              </div>
                            </TableCell>
                            <TableCell>
                              <span className="font-mono text-xs text-muted-foreground">{entry.entity_id?.slice(0, 8) ?? '—'}</span>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  {!logsLoading && filteredEntries.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground">
                      No activity recorded yet — actions like creating a device or updating an incident will show up here.
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        <TabsContent value="reports" className="space-y-6">
          <div className="flex justify-end">
            <Dialog open={isGenerateOpen} onOpenChange={setIsGenerateOpen}>
              <DialogTrigger asChild>
                <Button className="bg-gradient-primary">
                  <Plus className="w-4 h-4 mr-2" />
                  Generate Report
                </Button>
              </DialogTrigger>
              <DialogContent className="glass">
                <DialogHeader>
                  <DialogTitle>Generate a Report</DialogTitle>
                  <DialogDescription>
                    Built from your real incident, device, and telemetry data for the period you choose.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Report Type</label>
                    <Select value={selectedReportType} onValueChange={setSelectedReportType}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select a report type" />
                      </SelectTrigger>
                      <SelectContent>
                        {reportTypes.map((type) => (
                          <SelectItem key={type.id} value={type.id}>
                            {type.name} ({type.format.toUpperCase()})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedReportType && (
                      <p className="text-xs text-muted-foreground">
                        {reportTypes.find((t) => t.id === selectedReportType)?.description}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Period</label>
                    <Select value={selectedPeriod} onValueChange={setSelectedPeriod}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="7">Last 7 days</SelectItem>
                        <SelectItem value="30">Last 30 days</SelectItem>
                        <SelectItem value="90">Last 90 days</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Button className="w-full bg-gradient-primary" onClick={handleGenerate} disabled={!selectedReportType || generating}>
                    {generating ? 'Generating...' : 'Generate'}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>

          {reportsLoading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
            </div>
          ) : reports.length === 0 ? (
            <Card className="glass shadow-card">
              <CardContent className="p-12 text-center">
                <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">No reports yet</h3>
                <p className="text-muted-foreground">Generate your first report from real account data.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {reports.map((report) => (
                <Card key={report.id} className="glass shadow-card">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      {report.format === 'pdf' ? <FileText className="w-4 h-4 text-destructive" /> : <Database className="w-4 h-4 text-primary" />}
                      {report.name}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground mb-4">{report.description}</p>
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Period:</span>
                        <span>{new Date(report.period_start).toLocaleDateString()} – {new Date(report.period_end).toLocaleDateString()}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Format:</span>
                        <span className="uppercase">{report.format}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Size:</span>
                        <span>{formatSize(report.size_bytes)}</span>
                      </div>
                    </div>
                    <Button size="sm" className="bg-gradient-primary mt-4" onClick={() => handleDownload(report.id)} disabled={downloadingId === report.id}>
                      <Download className="w-3 h-3 mr-1" />
                      {downloadingId === report.id ? 'Preparing...' : 'Download'}
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default ReportsLogs;
