import React, { useState, useEffect, useCallback } from 'react';
import {
  Globe,
  Users,
  Activity,
  Clock,
  Eye,
  Monitor,
  Smartphone,
  Tablet,
  Search,
  RefreshCw,
  Download,
  LogIn,
  FileText,
  X,
  ShieldAlert,
  ChevronRight,
  Calendar,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { api, formatDateTime, formatDuration } from '../../lib/api.ts';
import {
  AnalyticsOverview,
  WebsiteVisitor,
  VisitorDetailResponse,
  LoginHistoryRecord,
  PageVisitRecord,
  AnalyticsActivityRecord,
} from '../../types/crm.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';

type AnalyticsTab = 'overview' | 'visitors' | 'logins' | 'pages' | 'activities';
type TrafficGranularity = 'daily' | 'weekly' | 'monthly';
type DrawerTab = 'sessions' | 'logins' | 'pages' | 'activities';

const DEVICE_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#64748b'];

function getDeviceIcon(deviceType: string) {
  const lower = (deviceType || '').toLowerCase();
  if (lower.includes('mobile')) return <Smartphone className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
  if (lower.includes('tablet')) return <Tablet className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
  return <Monitor className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
}

function getShortBucketLabel(label: string, granularity: TrafficGranularity): string {
  if (!label) return '';
  if (granularity === 'monthly') {
    const [y, m] = label.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const idx = parseInt(m, 10) - 1;
    return months[idx] ? `${months[idx]} ${y?.slice(2) || ''}` : label;
  }
  const parts = label.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}`;
  }
  return label;
}

export const VisitorAnalyticsView: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<AnalyticsTab>('overview');
  const [granularity, setGranularity] = useState<TrafficGranularity>('daily');
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [visitors, setVisitors] = useState<WebsiteVisitor[]>([]);
  const [loginRows, setLoginRows] = useState<LoginHistoryRecord[]>([]);
  const [pageRows, setPageRows] = useState<PageVisitRecord[]>([]);
  const [activityRows, setActivityRows] = useState<AnalyticsActivityRecord[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [visitorTypeFilter, setVisitorTypeFilter] = useState<'all' | 'Registered User' | 'Guest'>('all');
  const [visitorStatusFilter, setVisitorStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [loginStatusFilter, setLoginStatusFilter] = useState('all');
  const [activityEventFilter, setActivityEventFilter] = useState('all');
  const [activityModuleFilter, setActivityModuleFilter] = useState('all');

  // Visitor Detail Drawer
  const [selectedVisitorId, setSelectedVisitorId] = useState<string | null>(null);
  const [visitorDetail, setVisitorDetail] = useState<VisitorDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('sessions');

  const isAdmin = user?.role === 'admin';

  const loadData = useCallback(async (silent = false) => {
    if (!isAdmin) return;
    if (!silent) setLoading(true);
    try {
      const dateParams: Record<string, string> = {};
      if (startDate) dateParams.startDate = startDate;
      if (endDate) dateParams.endDate = endDate;

      if (activeTab === 'overview') {
        const res = await api.getAnalyticsOverview({ range, ...dateParams });
        setOverview(res);
      } else if (activeTab === 'visitors') {
        const res = await api.getAnalyticsVisitors({
          search,
          type: visitorTypeFilter,
          status: visitorStatusFilter,
          ...dateParams,
        });
        setVisitors(res);
      } else if (activeTab === 'logins') {
        const res = await api.getAnalyticsLoginHistory({
          search,
          status: loginStatusFilter,
          ...dateParams,
        });
        setLoginRows(res);
      } else if (activeTab === 'pages') {
        const res = await api.getAnalyticsPageViews({
          search,
          ...dateParams,
        });
        setPageRows(res);
      } else if (activeTab === 'activities') {
        const res = await api.getAnalyticsActivities({
          search,
          eventType: activityEventFilter,
          module: activityModuleFilter,
          ...dateParams,
        });
        setActivityRows(res);
      }
    } catch (err: any) {
      if (!silent) {
        showToast(err?.message || 'Failed to load analytics data', 'error');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [
    isAdmin,
    activeTab,
    range,
    startDate,
    endDate,
    search,
    visitorTypeFilter,
    visitorStatusFilter,
    loginStatusFilter,
    activityEventFilter,
    activityModuleFilter,
    showToast,
  ]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time refresh every 30s
  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setInterval(() => {
      loadData(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [isAdmin, loadData]);

  const openVisitorDetail = async (visitorId: string) => {
    setSelectedVisitorId(visitorId);
    setDrawerTab('sessions');
    setDetailLoading(true);
    try {
      const detail = await api.getAnalyticsVisitorDetail(visitorId);
      setVisitorDetail(detail);
    } catch (err: any) {
      showToast(err?.message || 'Failed to load visitor details', 'error');
      setSelectedVisitorId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExport = async (type: 'visitors' | 'login-history' | 'page-views' | 'activities') => {
    setExporting(true);
    try {
      await api.downloadAnalyticsCsv(type);
      showToast(`Exported ${type} CSV report`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'CSV export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center max-w-lg mx-auto mt-10">
        <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Administrator Access Required</h2>
        <p className="text-sm text-slate-500 mt-1.5">
          Website visitor analytics and cross-user activity logs are restricted to Super Admin accounts.
        </p>
      </div>
    );
  }

  const kpis = overview?.kpis;
  const trafficSeries = (
    granularity === 'daily'
      ? overview?.dailyTraffic
      : granularity === 'weekly'
      ? overview?.weeklyTraffic
      : overview?.monthlyTraffic
  )?.map((row) => ({
    ...row,
    shortLabel: getShortBucketLabel(row.label, granularity),
  })) || [];

  const exportTypeMap: Record<AnalyticsTab, 'visitors' | 'login-history' | 'page-views' | 'activities'> = {
    overview: 'visitors',
    visitors: 'visitors',
    logins: 'login-history',
    pages: 'page-views',
    activities: 'activities',
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Visitor Tracking &amp; Analytics
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Real-time website visitors, guest and registered sessions, page engagement, and audited CRM activity from PostgreSQL.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs text-slate-600 pr-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-medium tabular-nums">
              {kpis ? `${kpis.onlineVisitors} online now` : 'Live sync'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => handleExport(exportTypeMap[activeTab])}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
          </button>

          <button
            type="button"
            onClick={() => loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Primary Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
          {[
            { id: 'overview', label: 'Overview & Charts', icon: Globe },
            { id: 'visitors', label: 'Visitor Management', icon: Users },
            { id: 'logins', label: 'Login History', icon: LogIn },
            { id: 'pages', label: 'Page Visits', icon: FileText },
            { id: 'activities', label: 'Activity Log', icon: Activity },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id as AnalyticsTab);
                  setSearch('');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Date Period Filter */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {activeTab === 'overview' && (
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl">
              {(['7d', '30d', '90d', 'all'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRange(r);
                    setStartDate('');
                    setEndDate('');
                  }}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                    range === r && !startDate && !endDate
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {r === 'all' ? 'All Time' : r.toUpperCase()}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              aria-label="Start date"
              className="text-xs text-slate-700 focus:outline-none bg-transparent"
            />
            <span className="text-slate-300">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              aria-label="End date"
              className="text-xs text-slate-700 focus:outline-none bg-transparent"
            />
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Clear date filter"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ================================================================ */}
      {/* TAB 1: OVERVIEW & CHARTS                                         */}
      {/* ================================================================ */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Total Visitors</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {kpis?.totalVisitors ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {kpis?.registeredVisitors ?? 0} registered · {kpis?.guestVisitors ?? 0} guest
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Registered Users</div>
              <div className="text-2xl font-bold text-blue-600 mt-1 tabular-nums">
                {kpis?.totalRegisteredUsers ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {kpis?.totalLogins ?? 0} total logins
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>Online Now</span>
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {kpis?.onlineVisitors ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {kpis?.onlineUsers ?? 0} signed-in users
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Active Users Today</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {kpis?.activeUsersToday ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {kpis?.failedLogins ?? 0} failed logins logged
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Total Sessions</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {kpis?.totalSessions ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Avg {formatDuration(kpis?.avgSessionDurationSeconds ?? 0)}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Total Page Views</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {kpis?.totalPageViews ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Avg {formatDuration(kpis?.avgTimeOnPageSeconds ?? 0)} / page
              </div>
            </div>
          </div>

          {/* Traffic Trend Chart + Device Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Website Traffic &amp; Sessions</h2>
                  <p className="text-xs text-slate-500">
                    Unique visitors, sessions, and page views aggregated from database records
                  </p>
                </div>
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(['daily', 'weekly', 'monthly'] as TrafficGranularity[]).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGranularity(g)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer ${
                        granularity === g
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-72 w-full">
                {trafficSeries.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    No traffic recorded in this time window yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trafficSeries} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                      <defs>
                        <linearGradient id="visGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="pvGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="shortLabel" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Area type="monotone" dataKey="pageViews" name="Page Views" stroke="#10b981" strokeWidth={2} fill="url(#pvGrad)" />
                      <Area type="monotone" dataKey="sessions" name="Sessions" stroke="#6366f1" strokeWidth={2} fillOpacity={0} />
                      <Area type="monotone" dataKey="visitors" name="Visitors" stroke="#2563eb" strokeWidth={2.5} fill="url(#visGrad)" />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Device Breakdown */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col">
              <h2 className="text-sm font-bold text-slate-900">Device &amp; Browser Mix</h2>
              <p className="text-xs text-slate-500 mb-3">Detected from real visitor sessions</p>

              <div className="h-44 w-full">
                {(overview?.deviceBreakdown?.length || 0) === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    No device data yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={overview?.deviceBreakdown || []}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={48}
                        outerRadius={70}
                        paddingAngle={3}
                      >
                        {(overview?.deviceBreakdown || []).map((entry, idx) => (
                          <Cell key={entry.name} fill={DEVICE_COLORS[idx % DEVICE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ borderRadius: '10px', fontSize: '12px' }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>

              <div className="space-y-2 mt-2 border-t border-slate-100 pt-3 text-xs">
                {(overview?.deviceBreakdown || []).map((item, idx) => (
                  <div key={item.name} className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: DEVICE_COLORS[idx % DEVICE_COLORS.length] }}
                      />
                      {item.name}
                    </span>
                    <span className="font-semibold text-slate-900 tabular-nums">{item.value}</span>
                  </div>
                ))}
              </div>

              {(overview?.browserBreakdown?.length || 0) > 0 && (
                <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
                  <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide">
                    Top Browsers
                  </div>
                  {(overview?.browserBreakdown || []).slice(0, 4).map((b) => (
                    <div key={b.name} className="flex items-center justify-between text-slate-600">
                      <span>{b.name}</span>
                      <span className="font-semibold text-slate-800 tabular-nums">{b.value}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Most Visited Pages + Currently Online */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 p-5">
              <h2 className="text-sm font-bold text-slate-900">Most Visited Pages</h2>
              <p className="text-xs text-slate-500 mb-4">
                Pages ranked by recorded visits and average time spent
              </p>

              {(overview?.mostVisitedPages?.length || 0) === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  No page visits recorded yet.
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={(overview?.mostVisitedPages || []).slice(0, 7)}
                        layout="vertical"
                        margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                        <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <YAxis
                          type="category"
                          dataKey="pageName"
                          width={120}
                          tick={{ fontSize: 11, fill: '#334155' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={{ borderRadius: '10px', fontSize: '12px' }} />
                        <Bar dataKey="views" name="Page Views" fill="#2563eb" radius={[0, 6, 6, 0]} barSize={18} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="overflow-x-auto border-t border-slate-100 pt-3">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-slate-500 border-b border-slate-200">
                          <th className="py-2 pr-4 font-semibold">Page</th>
                          <th className="py-2 px-3 font-semibold text-right">Views</th>
                          <th className="py-2 px-3 font-semibold text-right">Unique Visitors</th>
                          <th className="py-2 pl-3 font-semibold text-right">Avg Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(overview?.mostVisitedPages || []).map((p) => (
                          <tr key={`${p.pageName}-${p.pageUrl}`} className="hover:bg-slate-50">
                            <td className="py-2 pr-4">
                              <div className="font-semibold text-slate-900">{p.pageName}</div>
                              <div className="text-[11px] text-slate-400 font-mono">{p.pageUrl}</div>
                            </td>
                            <td className="py-2 px-3 text-right font-semibold text-slate-800 tabular-nums">{p.views}</td>
                            <td className="py-2 px-3 text-right text-slate-600 tabular-nums">{p.uniqueVisitors}</td>
                            <td className="py-2 pl-3 text-right text-slate-600 tabular-nums">{formatDuration(p.avgTimeSpentSeconds)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Live Online Panel + Referral Sources */}
            <div className="space-y-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-bold text-slate-900">Currently Online</h2>
                  <span className="text-xs font-semibold text-emerald-700 tabular-nums">
                    {overview?.onlineList?.length || 0} active
                  </span>
                </div>

                {(overview?.onlineList?.length || 0) === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">No visitors currently online.</p>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto light-scrollbar">
                    {overview?.onlineList.map((v) => (
                      <button
                        key={v.visitorId}
                        type="button"
                        onClick={() => openVisitorDetail(v.visitorId)}
                        className="w-full py-2.5 text-left flex items-center justify-between gap-2 hover:bg-slate-50 px-1.5 rounded-lg transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                            <span>{v.userName || 'Guest Visitor'}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {v.email || v.visitorId} · {v.deviceType} · {v.browserName}
                          </div>
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h2 className="text-sm font-bold text-slate-900 mb-3">Referral Sources</h2>
                {(overview?.referralBreakdown?.length || 0) === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">No referral data recorded.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {overview?.referralBreakdown.map((r) => (
                      <div key={r.name} className="flex items-center justify-between">
                        <span className="text-slate-700 truncate pr-2">{r.name}</span>
                        <span className="font-semibold text-slate-900 tabular-nums">{r.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recent User Activity Preview */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Recent CRM Activity</h2>
                <p className="text-xs text-slate-500">Latest real user interactions recorded in database</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('activities')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                View full log →
              </button>
            </div>
            {(overview?.recentActivities?.length || 0) === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No activities recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-4 font-semibold">Timestamp</th>
                      <th className="py-2 px-3 font-semibold">User</th>
                      <th className="py-2 px-3 font-semibold">Module</th>
                      <th className="py-2 px-3 font-semibold">Action</th>
                      <th className="py-2 pl-3 font-semibold text-right">Record ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview?.recentActivities.map((act) => (
                      <tr key={act.id} className="hover:bg-slate-50">
                        <td className="py-2 pr-4 text-slate-500 whitespace-nowrap font-mono text-[11px]">
                          {formatDateTime(act.eventTimestamp)}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                          {act.userName || 'System'}
                        </td>
                        <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{act.moduleName}</td>
                        <td className="py-2 px-3 text-slate-700">{act.actionName}</td>
                        <td className="py-2 pl-3 text-right font-mono text-slate-500">
                          {act.recordId || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: VISITOR MANAGEMENT TABLE                                  */}
      {/* ================================================================ */}
      {activeTab === 'visitors' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col md:flex-row gap-3 items-center justify-between text-xs">
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, visitor ID, device..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              <select
                value={visitorTypeFilter}
                onChange={(e) => setVisitorTypeFilter(e.target.value as any)}
                className="px-3 py-2 border border-slate-300 rounded-xl bg-white text-xs text-slate-700"
              >
                <option value="all">All Visitor Types</option>
                <option value="Registered User">Registered Users</option>
                <option value="Guest">Guest Visitors</option>
              </select>

              <select
                value={visitorStatusFilter}
                onChange={(e) => setVisitorStatusFilter(e.target.value as any)}
                className="px-3 py-2 border border-slate-300 rounded-xl bg-white text-xs text-slate-700"
              >
                <option value="all">All Statuses</option>
                <option value="online">Online Now</option>
                <option value="offline">Offline</option>
              </select>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Visitor Name</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Visitor Type</th>
                    <th className="py-3 px-4">Device</th>
                    <th className="py-3 px-4">First Visit</th>
                    <th className="py-3 px-4">Last Visit</th>
                    <th className="py-3 px-4 text-right">Total Visits</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                        Loading website visitors...
                      </td>
                    </tr>
                  ) : visitors.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        No visitor records match your filters.
                      </td>
                    </tr>
                  ) : (
                    visitors.map((v) => (
                      <tr
                        key={v.visitorId}
                        onClick={() => openVisitorDetail(v.visitorId)}
                        className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">
                            {v.userName || 'Guest Visitor'}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {v.visitorId}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 font-mono text-[11px]">
                          {v.email || '—'}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-700 whitespace-nowrap">
                          {v.visitorType}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 text-slate-800 font-medium">
                            {getDeviceIcon(v.deviceType)}
                            <span>{v.deviceType}</span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {v.browserName} · {v.operatingSystem}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-slate-600 font-mono text-[11px]">
                          {formatDateTime(v.firstVisitAt)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-slate-600 font-mono text-[11px]">
                          {formatDateTime(v.lastVisitAt)}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-900 tabular-nums">
                          {v.totalVisits}
                          <div className="text-[10px] font-normal text-slate-400">
                            {v.totalPageViews || 0} views
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                v.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                              }`}
                            />
                            <span className={v.isOnline ? 'text-emerald-700' : 'text-slate-500'}>
                              {v.isOnline ? 'Online' : 'Offline'}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: LOGIN / LOGOUT HISTORY                                    */}
      {/* ================================================================ */}
      {activeTab === 'logins' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col md:flex-row gap-3 items-center justify-between text-xs">
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user, email, IP address..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <select
              value={loginStatusFilter}
              onChange={(e) => setLoginStatusFilter(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-xl bg-white text-xs text-slate-700"
            >
              <option value="all">All Login Statuses</option>
              <option value="Active">Active</option>
              <option value="Logged Out">Logged Out</option>
              <option value="Expired">Expired</option>
              <option value="Revoked">Revoked</option>
              <option value="Failed">Failed</option>
            </select>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Login Time</th>
                    <th className="py-3 px-4">Logout Time</th>
                    <th className="py-3 px-4 text-right">Duration</th>
                    <th className="py-3 px-4">Provider</th>
                    <th className="py-3 px-4">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                        Loading login history...
                      </td>
                    </tr>
                  ) : loginRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        No login history records found.
                      </td>
                    </tr>
                  ) : (
                    loginRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {row.userName}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                          {row.email}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-semibold">
                          <span
                            className={
                              row.loginStatus === 'Active'
                                ? 'text-emerald-700'
                                : row.loginStatus === 'Failed' || row.loginStatus === 'Revoked'
                                ? 'text-rose-600'
                                : row.loginStatus === 'Expired'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                            }
                          >
                            {row.loginStatus}
                          </span>
                          {row.failureReason && (
                            <div className="text-[10px] font-normal text-rose-500">{row.failureReason}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {formatDateTime(row.loginAt)}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {row.logoutAt ? formatDateTime(row.logoutAt) : row.loginStatus === 'Active' ? 'Active' : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                          {formatDuration(row.sessionDurationSeconds)}
                        </td>
                        <td className="py-3 px-4 text-slate-600 capitalize whitespace-nowrap">
                          {row.authProvider.replace('_', ' ')}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {row.ipAddress || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 4: PAGE VISITS                                               */}
      {/* ================================================================ */}
      {activeTab === 'pages' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 flex items-center text-xs">
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search page name, URL, visitor, user..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Page Name</th>
                    <th className="py-3 px-4">Page URL</th>
                    <th className="py-3 px-4">Visitor / User</th>
                    <th className="py-3 px-4">Visited At</th>
                    <th className="py-3 px-4 text-right">Time Spent</th>
                    <th className="py-3 px-4">Session ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                        Loading page visit logs...
                      </td>
                    </tr>
                  ) : pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        No page visits recorded.
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {p.pageName}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                          {p.pageUrl}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800">{p.userName || 'Guest Visitor'}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{p.email || p.visitorId}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {formatDateTime(p.visitedAt)}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                          {formatDuration(p.timeSpentSeconds)}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-400">
                          {p.sessionId}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 5: ACTIVITY LOG                                              */}
      {/* ================================================================ */}
      {activeTab === 'activities' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col md:flex-row gap-3 items-center justify-between text-xs">
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search action, user, record ID..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              <select
                value={activityEventFilter}
                onChange={(e) => setActivityEventFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-xl bg-white text-xs text-slate-700"
              >
                <option value="all">All Actions</option>
                <option value="Create">Create</option>
                <option value="Update">Update</option>
                <option value="Delete">Delete</option>
                <option value="Report">Report</option>
                <option value="Export">Export</option>
                <option value="Login">Login</option>
                <option value="Logout">Logout</option>
                <option value="Page View">Page View</option>
              </select>

              <select
                value={activityModuleFilter}
                onChange={(e) => setActivityModuleFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-xl bg-white text-xs text-slate-700"
              >
                <option value="all">All Modules</option>
                <option value="Leads">Leads</option>
                <option value="Site Visits">Site Visits</option>
                <option value="Enquiries">Enquiries</option>
                <option value="Quotations">Quotations</option>
                <option value="Follow-ups">Follow-ups</option>
                <option value="Calls">Calls</option>
                <option value="Reports">Reports</option>
                <option value="Users">Users</option>
                <option value="Settings">Settings</option>
                <option value="Authentication">Authentication</option>
              </select>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Module</th>
                    <th className="py-3 px-4">Event</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4 text-right">Record ID</th>
                    <th className="py-3 px-4">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                        Loading activity logs...
                      </td>
                    </tr>
                  ) : activityRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        No activity logs found matching filters.
                      </td>
                    </tr>
                  ) : (
                    activityRows.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {formatDateTime(a.eventTimestamp)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{a.userName || `User #${a.userId}`}</div>
                          <div className="text-[11px] text-slate-400">{a.email || a.userRole}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 font-medium whitespace-nowrap">
                          {a.moduleName}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {a.eventType}
                        </td>
                        <td className="py-3 px-4 text-slate-800">{a.actionName}</td>
                        <td className="py-3 px-4 text-right font-mono text-slate-500">
                          {a.recordId || '—'}
                        </td>
                        <td className="py-3 px-4 font-semibold whitespace-nowrap">
                          <span className={a.result === 'Success' ? 'text-emerald-700' : 'text-rose-600'}>
                            {a.result}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* INDIVIDUAL VISITOR DETAIL DRAWER                                 */}
      {/* ================================================================ */}
      {selectedVisitorId && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex justify-end"
          onClick={() => setSelectedVisitorId(null)}
        >
          <div
            className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col animate-slide-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  {visitorDetail?.visitor.userName || 'Guest Visitor'}
                </h2>
                <div className="text-xs text-slate-500 mt-0.5 font-mono truncate">
                  {visitorDetail?.visitor.email || selectedVisitorId}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedVisitorId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close visitor details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading || !visitorDetail ? (
              <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
                <RefreshCw className="w-5 h-5 animate-spin mr-2 text-blue-600" />
                Loading visitor activity...
              </div>
            ) : (
              <>
                <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs shrink-0">
                  <div>
                    <div className="text-slate-400">Type</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{visitorDetail.visitor.visitorType}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Status</div>
                    <div className={`font-semibold mt-0.5 ${visitorDetail.visitor.isOnline ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {visitorDetail.visitor.isOnline ? 'Online' : 'Offline'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Device</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {visitorDetail.visitor.deviceType} · {visitorDetail.visitor.browserName}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Total Visits</div>
                    <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                      {visitorDetail.visitor.totalVisits} · {visitorDetail.visitor.referralSource || 'Direct'}
                    </div>
                  </div>
                </div>

                <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-4 text-xs font-semibold shrink-0">
                  {[
                    { id: 'sessions', label: `Sessions (${visitorDetail.sessions.length})` },
                    { id: 'logins', label: `Login History (${visitorDetail.loginHistory.length})` },
                    { id: 'pages', label: `Pages (${visitorDetail.pageViews.length})` },
                    { id: 'activities', label: `Activities (${visitorDetail.activities.length})` },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDrawerTab(t.id as DrawerTab)}
                      className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
                        drawerTab === t.id
                          ? 'border-blue-600 text-blue-700'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="flex-1 overflow-y-auto p-6 light-scrollbar text-xs space-y-3">
                  {drawerTab === 'sessions' &&
                    (visitorDetail.sessions.length === 0 ? (
                      <p className="text-slate-400 text-center py-8">No sessions recorded.</p>
                    ) : (
                      visitorDetail.sessions.map((s) => (
                        <div key={s.id} className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900">
                              {s.status} · {formatDuration(s.durationSeconds)}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">{s.pageViewsCount} views</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Started {formatDateTime(s.startedAt)} · Last active {formatDateTime(s.lastActivityAt)}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {s.deviceType} · {s.browserName} · {s.operatingSystem} · {s.ipAddress || 'unknown IP'}
                          </div>
                        </div>
                      ))
                    ))}

                  {drawerTab === 'logins' &&
                    (visitorDetail.loginHistory.length === 0 ? (
                      <p className="text-slate-400 text-center py-8">No login/logout history for this visitor.</p>
                    ) : (
                      visitorDetail.loginHistory.map((l) => (
                        <div key={l.id} className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900">{l.loginStatus}</span>
                            <span className="text-slate-500 tabular-nums">{formatDuration(l.sessionDurationSeconds)}</span>
                          </div>
                          <div className="text-[11px] text-slate-600">
                            Login: {formatDateTime(l.loginAt)}
                            {l.logoutAt ? ` · Logout: ${formatDateTime(l.logoutAt)}` : ''}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {l.authProvider} · IP {l.ipAddress || '—'}
                          </div>
                        </div>
                      ))
                    ))}

                  {drawerTab === 'pages' &&
                    (visitorDetail.pageViews.length === 0 ? (
                      <p className="text-slate-400 text-center py-8">No page visits recorded.</p>
                    ) : (
                      visitorDetail.pageViews.map((pv) => (
                        <div key={pv.id} className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{pv.pageName}</div>
                            <div className="text-[11px] text-slate-400 font-mono truncate">
                              {pv.pageUrl} · {formatDateTime(pv.visitedAt)}
                            </div>
                          </div>
                          <div className="text-right font-semibold text-slate-700 shrink-0 tabular-nums">
                            <Clock className="w-3 h-3 inline mr-1 text-slate-400" />
                            {formatDuration(pv.timeSpentSeconds)}
                          </div>
                        </div>
                      ))
                    ))}

                  {drawerTab === 'activities' &&
                    (visitorDetail.activities.length === 0 ? (
                      <p className="text-slate-400 text-center py-8">No CRM actions recorded.</p>
                    ) : (
                      visitorDetail.activities.map((act) => (
                        <div key={act.id} className="p-3 rounded-xl border border-slate-200 bg-white space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900">{act.actionName}</span>
                            <span className="text-[11px] text-slate-400 font-mono">{formatDateTime(act.eventTimestamp)}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {act.moduleName} · {act.eventType}
                            {act.recordId ? ` · Record #${act.recordId}` : ''} · {act.result}
                          </div>
                        </div>
                      ))
                    ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
