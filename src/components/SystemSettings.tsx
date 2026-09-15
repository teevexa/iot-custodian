import React, { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Settings,
  Shield,
  Bell,
  Zap,
  Globe,
  Clock,
  Save,
  RefreshCw,
  Download,
  Upload,
  ShieldOff,
  Send,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  Radio,
  AlertCircle,
} from 'lucide-react';
import { z } from 'zod';
import { useToast } from '@/hooks/use-toast';
import { useSystemSettings, SystemSettingsData, DEFAULT_SETTINGS } from '@/hooks/useSystemSettings';
import { useUsers } from '@/hooks/useUsers';
import { useAlertChannels, ChannelType } from '@/hooks/useAlertChannels';
import { supabase } from '@/integrations/supabase/client';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';

const CHANNEL_FIELD: Record<ChannelType, { key: string; label: string; placeholder: string }> = {
  slack: { key: 'webhook_url', label: 'Incoming Webhook URL', placeholder: 'https://hooks.slack.com/services/...' },
  pagerduty: { key: 'routing_key', label: 'Integration/Routing Key', placeholder: 'From your PagerDuty service’s Events API v2 integration' },
  opsgenie: { key: 'api_key', label: 'API Key', placeholder: 'From Opsgenie → Settings → API key management' },
};

const CHANNEL_LABEL: Record<ChannelType, string> = { slack: 'Slack', pagerduty: 'PagerDuty', opsgenie: 'Opsgenie' };

// Validates an imported config file before it's allowed to overwrite the
// in-progress draft — a malformed or wrong-typed file (e.g. a string where
// a number field is expected) used to be accepted as-is and would silently
// feed bad types into the number/select inputs below.
const settingsSchema = z.object({
  systemName: z.string(),
  description: z.string(),
  timezone: z.string(),
  language: z.string(),
  sessionTimeout: z.number(),
  passwordPolicy: z.string(),
  twoFactorAuth: z.boolean(),
  sslEnforced: z.boolean(),
  auditLogging: z.boolean(),
  emailNotifications: z.boolean(),
  smsNotifications: z.boolean(),
  webhookNotifications: z.boolean(),
  alertThreshold: z.string(),
  dataRetention: z.number(),
  anomalyThreshold: z.number(),
  autoIncidentCreation: z.boolean(),
  deviceHeartbeat: z.number(),
  apiRateLimit: z.number(),
  webhookUrl: z.string(),
  smtpServer: z.string(),
  smtpPort: z.number(),
}).partial();

const SystemSettings = () => {
  const { toast } = useToast();
  const { settings: savedSettings, updatedAt, updatedBy, loading, error: loadError, isAdmin, saving, saveSettings } = useSystemSettings();
  const { users } = useUsers();
  const { channels, creating, testing, createChannel, toggleChannel, deleteChannel, testChannel } = useAlertChannels();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState<SystemSettingsData>(DEFAULT_SETTINGS);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [isAddChannelOpen, setIsAddChannelOpen] = useState(false);
  const [newChannelType, setNewChannelType] = useState<ChannelType>('slack');
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelSecret, setNewChannelSecret] = useState('');
  const [newChannelSeverity, setNewChannelSeverity] = useState('warning');

  // Local draft, seeded exactly once real data has actually arrived and
  // only if the admin hasn't already started editing. `loading` (react-
  // query's isLoading) is *also* false while the query is merely disabled
  // (auth not resolved yet), so we key off `updatedAt` instead — and guard
  // against re-seeding later (e.g. our own save triggering a refetch) or
  // clobbering an edit that started before the initial fetch resolved.
  const hasSeeded = useRef(false);
  const isDirty = useRef(false);
  useEffect(() => {
    if (!hasSeeded.current && updatedAt && !isDirty.current) {
      setSettings(savedSettings);
      hasSeeded.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updatedAt]);

  const editField = <K extends keyof SystemSettingsData>(key: K, value: SystemSettingsData[K]) => {
    isDirty.current = true;
    hasSeeded.current = true;
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const updatedByEmail = users.find((u) => u.user_id === updatedBy)?.email;

  const handleSaveSettings = async () => {
    const { error } = await saveSettings(settings);
    if (error) {
      toast({ title: 'Failed to save settings', description: error, variant: 'destructive' });
    } else {
      toast({ title: 'Settings saved', description: 'Changes are live for the whole platform.' });
    }
  };

  const handleResetSettings = () => {
    isDirty.current = true;
    hasSeeded.current = true;
    setSettings(DEFAULT_SETTINGS);
    toast({
      title: 'Defaults loaded',
      description: 'Review the changes and click Save to apply them.',
    });
  };

  const handleExportConfig = () => {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `iot-custodian-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: 'Configuration exported', description: 'Downloaded as a JSON file.' });
  };

  const handleImportConfig = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result as string);
        const result = settingsSchema.safeParse(parsed);
        if (!result.success) {
          toast({
            title: 'Import failed',
            description: `That file doesn't match the expected settings shape (${result.error.issues[0]?.path.join('.')}: ${result.error.issues[0]?.message}).`,
            variant: 'destructive',
          });
          return;
        }
        isDirty.current = true;
        hasSeeded.current = true;
        setSettings({ ...DEFAULT_SETTINGS, ...result.data });
        toast({ title: 'Configuration imported', description: 'Review the changes and click Save to apply them.' });
      } catch {
        toast({ title: 'Import failed', description: 'That file is not valid JSON.', variant: 'destructive' });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleTestWebhook = async () => {
    if (!settings.webhookUrl) {
      toast({ title: 'No webhook URL set', description: 'Add a webhook URL in Integrations first.', variant: 'destructive' });
      return;
    }
    setTestingWebhook(true);
    const { error } = await supabase.functions.invoke('notifications', {
      body: {
        path: '/send-webhook',
        method: 'POST',
        data: {
          webhook_url: settings.webhookUrl,
          payload: { test: true, message: 'Test webhook from IoT Custodian', sent_at: new Date().toISOString() },
        },
      },
    });
    setTestingWebhook(false);
    if (error) {
      toast({ title: 'Webhook test failed', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Webhook test sent', description: `A real request was sent to ${settings.webhookUrl}.` });
    }
  };

  const handleCreateChannel = async () => {
    const field = CHANNEL_FIELD[newChannelType];
    if (!newChannelName || !newChannelSecret) {
      toast({ title: 'Missing fields', description: `Name and ${field.label.toLowerCase()} are required.`, variant: 'destructive' });
      return;
    }
    const { error } = await createChannel({
      channel_type: newChannelType,
      name: newChannelName,
      min_severity: newChannelSeverity,
      [field.key]: newChannelSecret,
    });
    if (error) {
      toast({ title: 'Failed to add channel', description: error, variant: 'destructive' });
    } else {
      toast({ title: 'Channel added', description: `${newChannelName} will now receive ${newChannelSeverity}+ alerts.` });
      setNewChannelName('');
      setNewChannelSecret('');
      setIsAddChannelOpen(false);
    }
  };

  const handleTestChannel = async (id: string, name: string) => {
    const { error } = await testChannel(id);
    if (error) {
      toast({ title: `Test failed for ${name}`, description: error, variant: 'destructive' });
    } else {
      toast({ title: `Test alert sent to ${name}`, description: 'Check that channel for the test message.' });
    }
  };

  const handleDeleteChannel = async (id: string, name: string) => {
    const { error } = await deleteChannel(id);
    if (error) {
      toast({ title: 'Failed to remove channel', description: error, variant: 'destructive' });
    } else {
      toast({ title: 'Channel removed', description: `${name} will no longer receive alerts.` });
    }
  };

  if (!isAdmin) {
    return (
      <div className="p-6">
        <Card className="glass shadow-card">
          <CardContent className="p-12 text-center">
            <ShieldOff className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">Admin access required</h3>
            <p className="text-muted-foreground">Platform settings are only visible to administrators.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-3xl font-bold">System Settings</h2>
          <p className="text-muted-foreground">Configure platform settings and preferences</p>
        </div>
        <div className="flex items-center gap-2">
          <input ref={fileInputRef} type="file" accept="application/json" className="hidden" onChange={handleImportConfig} />
          <Button variant="outline" onClick={handleExportConfig}>
            <Download className="w-4 h-4 mr-2" />
            Export Config
          </Button>
          <Button variant="outline" onClick={() => fileInputRef.current?.click()}>
            <Upload className="w-4 h-4 mr-2" />
            Import Config
          </Button>
        </div>
      </div>

      {/* Real last-change info, not fabricated infra stats */}
      <Card className="glass shadow-card">
        <CardContent className="p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Clock className="w-4 h-4" />
            {loading ? (
              'Loading...'
            ) : updatedAt ? (
              <span>Last updated {new Date(updatedAt).toLocaleString()}{updatedByEmail ? ` by ${updatedByEmail}` : ''}</span>
            ) : (
              <span>Never updated — showing defaults</span>
            )}
          </div>
        </CardContent>
      </Card>

      {loadError && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Couldn't load the current saved settings ({loadError}) — the form below is showing defaults. Saving now would overwrite the real settings with these defaults.
        </div>
      )}

      <Tabs defaultValue="general" className="space-y-6">
        <TabsList className="glass">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="monitoring">Monitoring</TabsTrigger>
          <TabsTrigger value="integrations">Integrations</TabsTrigger>
          <TabsTrigger value="alerts">Alert Channels</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Settings className="w-5 h-5" />
                General Configuration
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="systemName">System Name</Label>
                  <Input
                    id="systemName"
                    value={settings.systemName}
                    onChange={(e) => editField('systemName', e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="timezone">Timezone</Label>
                  <Select value={settings.timezone} onValueChange={(value) => editField('timezone', value)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="UTC">UTC</SelectItem>
                      <SelectItem value="EST">Eastern Time</SelectItem>
                      <SelectItem value="PST">Pacific Time</SelectItem>
                      <SelectItem value="CET">Central European Time</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">System Description</Label>
                <Textarea
                  id="description"
                  value={settings.description}
                  onChange={(e) => editField('description', e.target.value)}
                  rows={3}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="w-5 h-5" />
                Security Configuration
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <p className="text-xs text-muted-foreground bg-muted/50 rounded-md p-3">
                These values are saved and available to the app, but session timeout, password policy, and 2FA
                enforcement happen at the auth provider level and aren't wired to these fields yet.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="sessionTimeout">Session Timeout (minutes)</Label>
                  <Input
                    id="sessionTimeout"
                    type="number"
                    value={settings.sessionTimeout}
                    onChange={(e) => editField('sessionTimeout', Number(e.target.value))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="passwordPolicy">Password Policy</Label>
                  <Select value={settings.passwordPolicy} onValueChange={(value) => editField('passwordPolicy', value)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="basic">Basic</SelectItem>
                      <SelectItem value="standard">Standard</SelectItem>
                      <SelectItem value="strict">Strict</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Two-Factor Authentication</Label>
                    <p className="text-sm text-muted-foreground">Require 2FA for all user accounts</p>
                  </div>
                  <Switch
                    checked={settings.twoFactorAuth}
                    onCheckedChange={(checked) => editField('twoFactorAuth', checked)}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>SSL/TLS Enforcement</Label>
                    <p className="text-sm text-muted-foreground">Force HTTPS for all connections</p>
                  </div>
                  <Switch
                    checked={settings.sslEnforced}
                    onCheckedChange={(checked) => editField('sslEnforced', checked)}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Audit Logging</Label>
                    <p className="text-sm text-muted-foreground">Log all user actions and system events</p>
                  </div>
                  <Switch
                    checked={settings.auditLogging}
                    onCheckedChange={(checked) => editField('auditLogging', checked)}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="notifications" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bell className="w-5 h-5" />
                Notification Settings
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Email Notifications</Label>
                    <p className="text-sm text-muted-foreground">Send alerts via email</p>
                  </div>
                  <Switch
                    checked={settings.emailNotifications}
                    onCheckedChange={(checked) => editField('emailNotifications', checked)}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>SMS Notifications</Label>
                    <p className="text-sm text-muted-foreground">Send critical alerts via SMS (not yet implemented — no SMS provider is connected)</p>
                  </div>
                  <Switch
                    checked={false}
                    disabled
                    title="Not available yet — no SMS provider is connected"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Webhook Notifications</Label>
                    <p className="text-sm text-muted-foreground">Send alerts to external systems</p>
                  </div>
                  <Switch
                    checked={settings.webhookNotifications}
                    onCheckedChange={(checked) => editField('webhookNotifications', checked)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="alertThreshold">Alert Threshold</Label>
                <Select value={settings.alertThreshold} onValueChange={(value) => editField('alertThreshold', value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low - All alerts</SelectItem>
                    <SelectItem value="medium">Medium - Important alerts</SelectItem>
                    <SelectItem value="high">High - Critical alerts only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="monitoring" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Zap className="w-5 h-5" />
                Monitoring Configuration
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <p className="text-xs text-muted-foreground bg-muted/50 rounded-md p-3">
                Anomaly threshold and auto incident creation are live — the telemetry pipeline reads these values
                on every reading. Data retention and device heartbeat are saved but not yet enforced by a cleanup job.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="dataRetention">Data Retention (days)</Label>
                  <Input
                    id="dataRetention"
                    type="number"
                    value={settings.dataRetention}
                    onChange={(e) => editField('dataRetention', Number(e.target.value))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="anomalyThreshold">Anomaly Threshold (0–1)</Label>
                  <Input
                    id="anomalyThreshold"
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    value={settings.anomalyThreshold}
                    onChange={(e) => editField('anomalyThreshold', Number(e.target.value))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="deviceHeartbeat">Device Heartbeat (seconds)</Label>
                  <Input
                    id="deviceHeartbeat"
                    type="number"
                    value={settings.deviceHeartbeat}
                    onChange={(e) => editField('deviceHeartbeat', Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>Auto Incident Creation</Label>
                  <p className="text-sm text-muted-foreground">Automatically create incidents for anomalies</p>
                </div>
                <Switch
                  checked={settings.autoIncidentCreation}
                  onCheckedChange={(checked) => editField('autoIncidentCreation', checked)}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="integrations" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Globe className="w-5 h-5" />
                External Integrations
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="apiRateLimit">API Rate Limit (requests/hour)</Label>
                  <Input
                    id="apiRateLimit"
                    type="number"
                    value={settings.apiRateLimit}
                    onChange={(e) => editField('apiRateLimit', Number(e.target.value))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="smtpPort">SMTP Port</Label>
                  <Input
                    id="smtpPort"
                    type="number"
                    value={settings.smtpPort}
                    onChange={(e) => editField('smtpPort', Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="webhookUrl">Webhook URL</Label>
                <div className="flex gap-2">
                  <Input
                    id="webhookUrl"
                    type="url"
                    placeholder="https://your-endpoint.example.com/webhook"
                    value={settings.webhookUrl}
                    onChange={(e) => editField('webhookUrl', e.target.value)}
                  />
                  <Button variant="outline" onClick={handleTestWebhook} disabled={testingWebhook}>
                    {testingWebhook ? 'Sending...' : 'Send Test'}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">Sends a real HTTP request to this URL right now.</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="smtpServer">SMTP Server</Label>
                <Input
                  id="smtpServer"
                  placeholder="Not connected — email currently sends via Supabase's built-in auth mailer only"
                  value={settings.smtpServer}
                  onChange={(e) => editField('smtpServer', e.target.value)}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="alerts" className="space-y-6">
          <Card className="glass shadow-card">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <Radio className="w-5 h-5" />
                  Alert Channels
                </CardTitle>
                <Dialog open={isAddChannelOpen} onOpenChange={setIsAddChannelOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" className="bg-gradient-primary">
                      <Plus className="w-4 h-4 mr-2" />
                      Add Channel
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="glass">
                    <DialogHeader>
                      <DialogTitle>Add an Alert Channel</DialogTitle>
                      <DialogDescription>
                        Real incidents at or above the severity you choose will be delivered here automatically.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label>Provider</Label>
                        <Select value={newChannelType} onValueChange={(v) => setNewChannelType(v as ChannelType)}>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="slack">Slack</SelectItem>
                            <SelectItem value="pagerduty">PagerDuty</SelectItem>
                            <SelectItem value="opsgenie">Opsgenie</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="channelName">Name</Label>
                        <Input id="channelName" placeholder="e.g. #security-alerts" value={newChannelName} onChange={(e) => setNewChannelName(e.target.value)} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="channelSecret">{CHANNEL_FIELD[newChannelType].label}</Label>
                        <Input
                          id="channelSecret"
                          placeholder={CHANNEL_FIELD[newChannelType].placeholder}
                          value={newChannelSecret}
                          onChange={(e) => setNewChannelSecret(e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Minimum severity</Label>
                        <Select value={newChannelSeverity} onValueChange={setNewChannelSeverity}>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="info">Info and above — everything</SelectItem>
                            <SelectItem value="warning">Warning and above</SelectItem>
                            <SelectItem value="critical">Critical only</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <Button className="w-full bg-gradient-primary" onClick={handleCreateChannel} disabled={creating}>
                        {creating ? 'Adding...' : 'Add Channel'}
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>
            <CardContent>
              {channels.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <Radio className="w-10 h-10 mx-auto mb-3 opacity-50" />
                  No alert channels configured yet. Real incidents currently only show up in the app.
                </div>
              ) : (
                <div className="space-y-3">
                  {channels.map((channel) => (
                    <div key={channel.id} className="flex items-center justify-between p-4 rounded-lg border">
                      <div className="flex items-center gap-3">
                        <Switch checked={channel.enabled} onCheckedChange={(checked) => toggleChannel(channel.id, checked)} />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{channel.name}</span>
                            <Badge variant="secondary">{CHANNEL_LABEL[channel.channel_type]}</Badge>
                            <Badge variant="outline" className="text-[10px]">{channel.min_severity}+ </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {channel.last_delivery_at ? (
                              <span className="flex items-center gap-1">
                                {channel.last_delivery_ok ? (
                                  <CheckCircle2 className="w-3 h-3 text-success" />
                                ) : (
                                  <XCircle className="w-3 h-3 text-destructive" />
                                )}
                                Last delivery {new Date(channel.last_delivery_at).toLocaleString()}
                              </span>
                            ) : (
                              'No deliveries yet'
                            )}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => handleTestChannel(channel.id, channel.name)} disabled={testing}>
                          <Send className="w-3 h-3 mr-1" />
                          Test
                        </Button>
                        <Button size="sm" variant="outline" className="text-destructive border-destructive" onClick={() => handleDeleteChannel(channel.id, channel.name)}>
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Action Buttons */}
      <div className="flex items-center justify-between">
        <Button variant="outline" onClick={handleResetSettings}>
          <RefreshCw className="w-4 h-4 mr-2" />
          Load Defaults
        </Button>
        <Button onClick={handleSaveSettings} className="bg-gradient-primary" disabled={saving || loading || !!loadError} title={loadError ? "Can't save until the current settings load successfully" : undefined}>
          <Save className="w-4 h-4 mr-2" />
          {saving ? 'Saving...' : 'Save Settings'}
        </Button>
      </div>
    </div>
  );
};

export default SystemSettings;
