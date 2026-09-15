import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useIncidents, Incident, getIncidentDeviceLabel } from '@/hooks/useIncidents';
import { useIncidentComments } from '@/hooks/useIncidentComments';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { MessageSquare } from 'lucide-react';

interface MetricExplanation {
  metric: string;
  value: number;
  mode: 'warmup' | 'baseline';
  mean?: number;
  stddev?: number;
  zScore?: number;
  score: number;
}

interface MultivariateExplanation {
  score: number;
  trainedAt: string;
  sampleCount: number;
  topFeatures: { feature: string; value: number; contribution: number }[];
}

const ESCALATION: Record<Incident['alert_level'], Incident['alert_level'] | null> = {
  info: 'warning',
  warning: 'critical',
  critical: null,
};

interface Props {
  incident: Incident;
  getSeverityColor: (severity: string) => string;
  getStatusBadge: (status: string) => React.ReactNode;
  trigger?: React.ReactNode;
}

const IncidentDetailDialog: React.FC<Props> = ({ incident, getSeverityColor, getStatusBadge, trigger }) => {
  const { user } = useAuth();
  const { updateIncident } = useIncidents();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const { comments, loading: commentsLoading, addComment, adding } = useIncidentComments(open ? incident.id : null);

  const handleAssignToMe = async () => {
    if (!user) return;
    const result = await updateIncident(incident.id, { assigned_to: user.id });
    if (result.error) {
      toast({ title: 'Error', description: result.error, variant: 'destructive' });
    } else {
      toast({ title: 'Assigned', description: 'This incident is now assigned to you.' });
    }
  };

  const nextLevel = ESCALATION[incident.alert_level];
  const handleEscalate = async () => {
    if (!nextLevel) return;
    const result = await updateIncident(incident.id, { alert_level: nextLevel });
    if (result.error) {
      toast({ title: 'Error', description: result.error, variant: 'destructive' });
    } else {
      toast({ title: 'Escalated', description: `Severity raised to ${nextLevel}.` });
    }
  };

  const handleAddComment = async () => {
    const body = commentDraft.trim();
    if (!body) return;
    const result = await addComment(body);
    if (result.error) {
      toast({ title: 'Error', description: result.error, variant: 'destructive' });
    } else {
      setCommentDraft('');
    }
  };

  const metrics = (incident.metadata as { anomaly_explanation?: { metrics?: MetricExplanation[] } })
    ?.anomaly_explanation?.metrics;
  const mv = (incident.metadata as { anomaly_explanation?: { multivariate?: MultivariateExplanation } })
    ?.anomaly_explanation?.multivariate;
  const affected = (incident.metadata as { type?: string; affected_devices?: { device_id: string; name: string }[] });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="ghost">
            View Details
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="glass max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Incident Details: {incident.title}</DialogTitle>
          <DialogDescription>
            Complete incident information and timeline.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium">Incident ID</label>
              <p className="text-sm text-muted-foreground font-mono">{incident.id}</p>
            </div>
            <div>
              <label className="text-sm font-medium">Severity</label>
              <div className="mt-1">
                <Badge className={getSeverityColor(incident.alert_level)}>
                  {incident.alert_level.toUpperCase()}
                </Badge>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">Status</label>
              <div className="mt-1">{getStatusBadge(incident.status)}</div>
            </div>
            <div>
              <label className="text-sm font-medium">Device</label>
              <p className="text-sm text-muted-foreground">{getIncidentDeviceLabel(incident)}</p>
            </div>
            <div>
              <label className="text-sm font-medium">Created</label>
              <p className="text-sm text-muted-foreground">{new Date(incident.created_at).toLocaleString()}</p>
            </div>
            <div>
              <label className="text-sm font-medium">Assigned To</label>
              <p className="text-sm text-muted-foreground">
                {incident.assigned_user?.full_name || incident.assigned_user?.email || 'Unassigned'}
              </p>
            </div>
          </div>
          <div>
            <label className="text-sm font-medium">Description</label>
            <p className="text-sm text-muted-foreground mt-1">{incident.description || 'No description available'}</p>
          </div>
          {metrics && metrics.length > 0 && (
            <div>
              <label className="text-sm font-medium">Why flagged</label>
              <div className="mt-2 space-y-1.5">
                {metrics.map((m) => (
                  <div key={m.metric} className="flex items-center justify-between text-sm bg-muted/50 rounded-md px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{m.metric}</span>
                      <Badge variant={m.mode === 'baseline' ? 'secondary' : 'outline'} className="text-[10px]">
                        {m.mode === 'baseline' ? 'learned baseline' : 'warming up'}
                      </Badge>
                    </div>
                    <span className="text-muted-foreground font-mono text-xs">
                      {m.value}
                      {m.mean !== undefined && m.stddev !== undefined ? ` (baseline ${m.mean.toFixed(1)} ± ${m.stddev.toFixed(1)}${m.zScore !== undefined ? `, ${m.zScore.toFixed(1)}σ` : ''})` : ''}
                      {' · score '}{m.score.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {mv && (
            <div>
              <label className="text-sm font-medium">Multivariate pattern</label>
              <p className="text-xs text-muted-foreground mt-1">
                No single metric below was individually out of range — this was flagged by a model trained on {mv.sampleCount} historical readings for this device type (trained {new Date(mv.trainedAt).toLocaleString()}), which caught an unusual combination across metrics.
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge variant="secondary" className="text-[10px]">multivariate score {mv.score.toFixed(2)}</Badge>
                {mv.topFeatures.map((f) => (
                  <Badge key={f.feature} variant="outline" className="text-[10px] font-mono">
                    {f.feature}: {f.value} ({Math.round(f.contribution * 100)}%)
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {affected?.type === 'fleet_correlation' && !!affected.affected_devices?.length && (
            <div>
              <label className="text-sm font-medium">Affected devices ({affected.affected_devices.length})</label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {affected.affected_devices.map((d) => (
                  <Badge key={d.device_id} variant="secondary">{d.name}</Badge>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-2">
            <Button size="sm" className="bg-gradient-primary" onClick={handleAssignToMe} disabled={incident.assigned_to === user?.id}>
              {incident.assigned_to === user?.id ? 'Assigned to you' : 'Assign to Me'}
            </Button>
            <Button size="sm" variant="outline" onClick={handleEscalate} disabled={!nextLevel}>
              {nextLevel ? `Escalate to ${nextLevel}` : 'Already critical'}
            </Button>
          </div>

          <div className="border-t border-border pt-4">
            <label className="text-sm font-medium flex items-center gap-1.5 mb-2">
              <MessageSquare className="w-4 h-4" />
              Comments
            </label>
            {commentsLoading ? (
              <div className="text-sm text-muted-foreground">Loading comments...</div>
            ) : comments.length === 0 ? (
              <p className="text-sm text-muted-foreground mb-3">No comments yet.</p>
            ) : (
              <div className="space-y-2 mb-3 max-h-48 overflow-y-auto">
                {comments.map((c) => (
                  <div key={c.id} className="text-sm bg-muted/50 rounded-md px-3 py-2">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-medium text-xs">{c.author?.full_name || c.author?.email || 'Unknown'}</span>
                      <span className="text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString()}</span>
                    </div>
                    <p className="text-muted-foreground whitespace-pre-wrap">{c.body}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <Textarea
                placeholder="Add a comment..."
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                rows={2}
                className="flex-1"
              />
              <Button size="sm" variant="outline" onClick={handleAddComment} disabled={adding || !commentDraft.trim()}>
                {adding ? 'Posting...' : 'Post'}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default IncidentDetailDialog;
