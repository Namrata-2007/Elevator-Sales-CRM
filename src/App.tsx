import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ToastProvider } from './context/ToastContext.tsx';
import { FirebaseErrorBoundary } from './components/common/FirebaseErrorBoundary.tsx';
import { AppLayout } from './components/layout/AppLayout.tsx';
import { LoginView } from './components/auth/LoginView.tsx';
import { SignupView } from './components/auth/SignupView.tsx';
import { DashboardView } from './components/dashboard/DashboardView.tsx';
import { LeadsView } from './components/leads/LeadsView.tsx';
import { SiteVisitsView } from './components/visits/SiteVisitsView.tsx';
import { EnquiriesView } from './components/enquiries/EnquiriesView.tsx';
import { QuotationsView } from './components/quotations/QuotationsView.tsx';
import { FollowUpsView } from './components/followups/FollowUpsView.tsx';
import { CallsView } from './components/calls/CallsView.tsx';
import { AuditView } from './components/audit/AuditView.tsx';
import { MonitoringView } from './components/monitoring/MonitoringView.tsx';
import { VisitorAnalyticsView } from './components/analytics/VisitorAnalyticsView.tsx';
import { ReportsView } from './components/reports/ReportsView.tsx';
import { SettingsView } from './components/settings/SettingsView.tsx';
import { ClientPortalView } from './components/client/ClientPortalView.tsx';
import { ClientProjectsView } from './components/projects/ClientProjectsView.tsx';
import { OwnerAdminView } from './components/owner/OwnerAdminView.tsx';
import { AmcView } from './components/amc/AmcView.tsx';
import { CrmChatbotWidget } from './components/chat/CrmChatbotWidget.tsx';
import { Enquiry, Quotation, isClientRole, isOwnerRole } from './types/crm.ts';
import { initVisitorTracking, recordPageVisit } from './lib/visitorTracker.ts';
import { RefreshCw, ShieldAlert } from 'lucide-react';

const TAB_PAGE_NAMES: Record<string, string> = {
  dashboard: 'Dashboard',
  leads: 'Leads Management',
  visits: 'Site Visits',
  enquiries: 'Technical Enquiries',
  quotations: 'Quotations & Sales',
  amc: 'AMC & Renewals',
  'client-projects': 'Client Projects',
  followups: 'Follow-ups',
  calls: 'Call Records',
  reports: 'Reports & Analytics',
  'owner-admin': 'Owner Admin Panel',
  monitoring: 'Activity Monitoring',
  analytics: 'Visitor Analytics',
  audit: 'Audit Log',
  settings: 'Settings',
  'client-portal': 'Client Portal',
};

const MainApp: React.FC = () => {
  const { user, isLoading, trackPage, clearAuthError } = useAuth();
  const [currentTab, setCurrentTab] = useState('dashboard');
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [loginPrefillEmail, setLoginPrefillEmail] = useState('');

  // Cross-module prefill states
  const [activeEnquiryForQuote, setActiveEnquiryForQuote] = useState<Enquiry | null>(null);
  const [activeQuotationForAmc, setActiveQuotationForAmc] = useState<Quotation | null>(null);
  const [openNewLeadTrigger, setOpenNewLeadTrigger] = useState(0);
  const [openNewVisitTrigger, setOpenNewVisitTrigger] = useState(0);
  const [openNewEnquiryTrigger, setOpenNewEnquiryTrigger] = useState(0);
  const [openNewQuotationTrigger, setOpenNewQuotationTrigger] = useState(0);
  const [openNewCallTrigger, setOpenNewCallTrigger] = useState(0);

  // Initialize visitor tracking immediately for both guests and registered users
  useEffect(() => {
    initVisitorTracking(window.location.pathname || '/');
  }, []);

  // Track Login / Signup Page when unauthenticated, and active page when authenticated
  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      if (authMode === 'signup') {
        recordPageVisit('Signup Page', '/signup');
      } else {
        recordPageVisit('Login Page', '/login');
      }
      return;
    }
    if (isClientRole(user.role)) {
      recordPageVisit('Client Portal', '/client-portal');
      return;
    }
    const pageName = TAB_PAGE_NAMES[currentTab] || currentTab;
    const pageUrl = `/${currentTab}`;
    recordPageVisit(pageName, pageUrl);
  }, [isLoading, user?.id, user?.role, currentTab, authMode]);

  useEffect(() => {
    if (user) {
      setAuthMode('login');
      if (isClientRole(user.role)) {
        setCurrentTab('client-portal');
        trackPage('Client Portal', '/client-portal');
      } else {
        setCurrentTab('dashboard');
        trackPage('Dashboard', '/dashboard');
      }
    }
  }, [user?.id, user?.role]);

  if (isLoading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-900 text-white">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center animate-pulse">
            <RefreshCw className="w-6 h-6 animate-spin text-white" />
          </div>
          <div className="text-sm font-semibold tracking-wide">Skyward Elevators CRM</div>
          <div className="text-xs text-slate-400">Connecting to MongoDB Atlas...</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {authMode === 'signup' ? (
          <SignupView
            onBackToLogin={(prefillEmail) => {
              clearAuthError();
              if (prefillEmail) setLoginPrefillEmail(prefillEmail);
              setAuthMode('login');
            }}
          />
        ) : (
          <LoginView
            initialEmail={loginPrefillEmail}
            onOpenSignup={() => {
              clearAuthError();
              setAuthMode('signup');
            }}
          />
        )}
        <CrmChatbotWidget
          currentPage={authMode === 'signup' ? 'Signup Page' : 'Login Page'}
          userRole={null}
        />
      </>
    );
  }

  // Strict RBAC Isolation: Client accounts ONLY see the dedicated Client Portal
  if (isClientRole(user.role)) {
    return (
      <>
        <ClientPortalView />
        <CrmChatbotWidget currentPage="Client Portal" userRole={user.role} />
      </>
    );
  }

  const isOwner = isOwnerRole(user.role);
  const canViewMonitoring = isOwner || user.role === 'manager' || user.role === 'director';
  const canViewAudit = isOwner || user.role === 'director';

  const navigateTab = (tab: string) => {
    setCurrentTab(tab);
    trackPage(TAB_PAGE_NAMES[tab] || tab, `/${tab}`);
  };

  const handleOpenNewLead = () => {
    setOpenNewLeadTrigger((n) => n + 1);
    navigateTab('leads');
  };
  const handleOpenScheduleVisit = () => {
    setOpenNewVisitTrigger((n) => n + 1);
    navigateTab('visits');
  };
  const handleOpenNewEnquiry = () => {
    setOpenNewEnquiryTrigger((n) => n + 1);
    navigateTab('enquiries');
  };
  const handleOpenNewQuotation = () => {
    setOpenNewQuotationTrigger((n) => n + 1);
    navigateTab('quotations');
  };
  const handleOpenLogCall = () => {
    setOpenNewCallTrigger((n) => n + 1);
    navigateTab('calls');
  };

  const handleOpenCreateQuotationWithEnquiry = (enq: Enquiry) => {
    setActiveEnquiryForQuote(enq);
    navigateTab('quotations');
  };

  const handleCreateAmcFromQuotation = (quotation: Quotation) => {
    setActiveQuotationForAmc(quotation);
    navigateTab('amc');
  };

  const renderRestricted = (label: string) => (
    <div className="max-w-lg mx-auto mt-16 bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3 shadow-sm">
      <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <h2 className="text-lg font-bold text-slate-900">Restricted Access</h2>
      <p className="text-sm text-slate-600">
        Your current account role does not have permission to view <strong>{label}</strong>.
        Please contact the Company Owner if you need access.
      </p>
      <button
        type="button"
        onClick={() => navigateTab('dashboard')}
        className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
      >
        Return to Dashboard
      </button>
    </div>
  );

  return (
    <AppLayout
      currentTab={currentTab}
      setCurrentTab={navigateTab}
      onOpenNewLead={handleOpenNewLead}
      onOpenScheduleVisit={handleOpenScheduleVisit}
      onOpenNewEnquiry={handleOpenNewEnquiry}
      onOpenNewQuotation={handleOpenNewQuotation}
      onOpenLogCall={handleOpenLogCall}
    >
      {currentTab === 'dashboard' && (
        <DashboardView
          onOpenNewLead={handleOpenNewLead}
          onOpenScheduleVisit={handleOpenScheduleVisit}
          onOpenNewEnquiry={handleOpenNewEnquiry}
          onOpenNewQuotation={handleOpenNewQuotation}
          onOpenLogCall={handleOpenLogCall}
          onNavigateTab={navigateTab}
        />
      )}

      {currentTab === 'leads' && (
        <LeadsView
          openCreateTrigger={openNewLeadTrigger}
          onClearOpenCreateTrigger={() => setOpenNewLeadTrigger(0)}
        />
      )}
      {currentTab === 'visits' && (
        <SiteVisitsView
          openCreateTrigger={openNewVisitTrigger}
          onClearOpenCreateTrigger={() => setOpenNewVisitTrigger(0)}
        />
      )}
      {currentTab === 'enquiries' && (
        <EnquiriesView
          onOpenCreateQuotationWithEnquiry={handleOpenCreateQuotationWithEnquiry}
          openCreateTrigger={openNewEnquiryTrigger}
          onClearOpenCreateTrigger={() => setOpenNewEnquiryTrigger(0)}
        />
      )}
      {currentTab === 'quotations' && (
        <QuotationsView
          initialEnquiry={activeEnquiryForQuote}
          onCreateAmcFromQuotation={handleCreateAmcFromQuotation}
          openCreateTrigger={openNewQuotationTrigger}
          onClearOpenCreateTrigger={() => setOpenNewQuotationTrigger(0)}
        />
      )}
      {currentTab === 'amc' && (
        <AmcView
          initialQuotation={activeQuotationForAmc}
          onClearInitialQuotation={() => setActiveQuotationForAmc(null)}
        />
      )}
      {currentTab === 'client-projects' && <ClientProjectsView />}
      {currentTab === 'followups' && <FollowUpsView />}
      {currentTab === 'calls' && (
        <CallsView
          onOpenNewLead={handleOpenNewLead}
          openCreateTrigger={openNewCallTrigger}
          onClearOpenCreateTrigger={() => setOpenNewCallTrigger(0)}
        />
      )}
      {currentTab === 'reports' && <ReportsView />}

      {currentTab === 'owner-admin' &&
        (isOwner ? (
          <OwnerAdminView onNavigate={navigateTab} />
        ) : (
          renderRestricted('Owner Admin Panel')
        ))}

      {currentTab === 'monitoring' &&
        (canViewMonitoring ? <MonitoringView /> : renderRestricted('Activity Monitoring'))}

      {currentTab === 'analytics' &&
        (isOwner ? <VisitorAnalyticsView /> : renderRestricted('Visitor Analytics'))}

      {currentTab === 'audit' &&
        (canViewAudit ? <AuditView /> : renderRestricted('Audit Log'))}

      {currentTab === 'settings' &&
        (isOwner ? <SettingsView /> : renderRestricted('Settings & RBAC Matrix'))}

      <CrmChatbotWidget
        currentPage={TAB_PAGE_NAMES[currentTab] || currentTab}
        userRole={user.role}
      />
    </AppLayout>
  );
};

export default function App() {
  return (
    <FirebaseErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <MainApp />
        </AuthProvider>
      </ToastProvider>
    </FirebaseErrorBoundary>
  );
}
