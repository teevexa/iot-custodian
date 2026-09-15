import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { useDevices } from '@/hooks/useDevices';
import { useIncidents } from '@/hooks/useIncidents';
import { 
  Shield, 
  Activity, 
  Settings, 
  Users, 
  AlertTriangle, 
  Database, 
  FileText, 
  Menu,
  X,
  Wifi,
  BarChart3,
  User,
  LogOut
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface NavigationProps {
  activeView: string;
  onViewChange: (view: string) => void;
}

const Navigation: React.FC<NavigationProps> = ({ activeView, onViewChange }) => {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const { signOut, profile } = useAuth();
  const { toast } = useToast();
  const { devices } = useDevices();
  const { incidents } = useIncidents();

  const handleSignOut = async () => {
    const { error } = await signOut();
    if (error) {
      toast({
        title: "Error",
        description: "Failed to sign out",
        variant: "destructive"
      });
    }
  };

  const newAlertCount = incidents.filter((i) => i.status === 'new').length;
  const criticalOpenCount = incidents.filter((i) => i.alert_level === 'critical' && i.status !== 'resolved').length;
  const offlineCount = devices.filter((d) => d.status === 'offline').length;
  // A real, derived status: no fabricated CPU/memory numbers, and no
  // "operational" claim independent of what the fleet is actually doing.
  const systemStatus: { label: string; className: string } =
    criticalOpenCount > 0
      ? { label: `${criticalOpenCount} critical alert${criticalOpenCount === 1 ? '' : 's'}`, className: 'bg-destructive' }
      : offlineCount > 0
        ? { label: `${offlineCount} device${offlineCount === 1 ? '' : 's'} offline`, className: 'bg-device-warning' }
        : { label: 'All systems operational', className: 'status-online' };

  const allNavigationItems = [
    { id: 'dashboard', label: 'Dashboard', icon: BarChart3, badge: null as number | null, adminOnly: false },
    { id: 'devices', label: 'Device Management', icon: Wifi, badge: null as number | null, adminOnly: false },
    { id: 'alerts', label: 'Security Alerts', icon: AlertTriangle, badge: newAlertCount || null, adminOnly: false },
    { id: 'incidents', label: 'Incident Management', icon: Shield, badge: newAlertCount || null, adminOnly: false },
    { id: 'analytics', label: 'Analytics', icon: Activity, badge: null as number | null, adminOnly: false },
    { id: 'users', label: 'User Management', icon: Users, badge: null as number | null, adminOnly: true },
    { id: 'reports', label: 'Reports & Logs', icon: FileText, badge: null as number | null, adminOnly: false },
    { id: 'settings', label: 'System Settings', icon: Settings, badge: null as number | null, adminOnly: true },
  ];

  // User Management and System Settings are platform-admin surfaces —
  // hide them from device owners and security analysts entirely.
  const navigationItems = allNavigationItems.filter(
    (item) => !item.adminOnly || profile?.role === 'admin'
  );

  return (
    <div className={cn(
      "h-screen bg-card border-r border-border flex flex-col transition-all duration-300 glass",
      isCollapsed ? "w-16" : "w-64"
    )}>
      {/* Header */}
      <div className="p-4 border-b border-border">
        <div className="flex items-center justify-between">
          {!isCollapsed && (
            <div className="flex items-center gap-2">
              <Shield className="w-8 h-8 text-primary" />
              <div>
                <h2 className="text-lg font-bold bg-gradient-cyber bg-clip-text text-transparent">
                  IoT Custodian
                </h2>
                <p className="text-xs text-muted-foreground">Security Platform</p>
              </div>
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsCollapsed(!isCollapsed)}
            className="h-8 w-8 p-0"
            aria-label={isCollapsed ? 'Expand navigation' : 'Collapse navigation'}
          >
            {isCollapsed ? <Menu className="w-4 h-4" /> : <X className="w-4 h-4" />}
          </Button>
        </div>
      </div>

      {/* Navigation Items */}
      <nav className="flex-1 overflow-y-auto p-2">
        <div className="space-y-1">
          {navigationItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            
            return (
              <Button
                key={item.id}
                variant={isActive ? "secondary" : "ghost"}
                className={cn(
                  "w-full justify-start gap-3 h-11",
                  isCollapsed && "px-2",
                  isActive && "glow-border bg-primary/10"
                )}
                onClick={() => onViewChange(item.id)}
              >
                <Icon className={cn(
                  "w-5 h-5 flex-shrink-0",
                  isActive ? "text-primary" : "text-muted-foreground"
                )} />
                {!isCollapsed && (
                  <>
                    <span className="flex-1 text-left">{item.label}</span>
                    {item.badge && (
                      <Badge 
                        variant={item.id === 'alerts' ? 'destructive' : 'secondary'}
                        className="ml-auto"
                      >
                        {item.badge}
                      </Badge>
                    )}
                  </>
                )}
              </Button>
            );
          })}
        </div>
      </nav>

      {/* User Profile Footer */}
      {!isCollapsed && (
        <div className="p-4 border-t border-border">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-8 h-8 rounded-full bg-gradient-primary flex items-center justify-center">
              <User className="w-4 h-4 text-primary-foreground" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium">{profile?.full_name || 'User'}</p>
              <p className="text-xs text-muted-foreground">{profile?.email}</p>
            </div>
          </div>
          <Button 
            variant="outline" 
            size="sm" 
            className="w-full"
            onClick={handleSignOut}
          >
            <LogOut className="w-4 h-4 mr-2" />
            Sign Out
          </Button>
        </div>
      )}

      {/* Status Footer — derived from real device/incident state, not fabricated */}
      {!isCollapsed && (
        <div className="px-4 pb-4">
          <div className="flex items-center gap-2">
            <div className={cn('w-2 h-2 rounded-full animate-pulse-cyber', systemStatus.className)}></div>
            <span className="text-xs text-muted-foreground">{systemStatus.label}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default Navigation;