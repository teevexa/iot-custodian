import React from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import Dashboard from '@/components/Dashboard';
import Navigation from '@/components/Navigation';
import DeviceManagement from '@/components/DeviceManagement';
import SecurityAlerts from '@/components/SecurityAlerts';
import IncidentManagement from '@/components/IncidentManagement';
import Analytics from '@/components/Analytics';
import UserManagement from '@/components/UserManagement';
import ReportsLogs from '@/components/ReportsLogs';
import SystemSettings from '@/components/SystemSettings';
import DemoDataSetup from '@/components/DemoDataSetup';
import { useAuth } from '@/hooks/useAuth';

const VIEW_IDS = ['dashboard', 'devices', 'alerts', 'incidents', 'analytics', 'users', 'reports', 'settings'] as const;

const Index = () => {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const isAdmin = profile?.role === 'admin';
  const activeView = VIEW_IDS.find((id) => location.pathname.startsWith(`/${id}`)) ?? 'dashboard';

  return (
    <div className="flex h-screen bg-background">
      <Navigation activeView={activeView} onViewChange={(view) => navigate(`/${view}`)} />
      <main className="flex-1 overflow-auto">
        <div className="p-6">
          <DemoDataSetup />
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/devices" element={<DeviceManagement />} />
            <Route path="/alerts" element={<SecurityAlerts />} />
            <Route path="/incidents" element={<IncidentManagement />} />
            <Route path="/analytics" element={<Analytics />} />
            {/* Admin-only surfaces — Navigation already hides these, but
                don't trust client state alone to keep a non-admin out. */}
            <Route path="/users" element={isAdmin ? <UserManagement /> : <Navigate to="/dashboard" replace />} />
            <Route path="/reports" element={<ReportsLogs />} />
            <Route path="/settings" element={isAdmin ? <SystemSettings /> : <Navigate to="/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
};

export default Index;
