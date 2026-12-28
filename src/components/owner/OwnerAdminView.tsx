import React, { useEffect, useState, useCallback } from 'react';
import {
  ShieldCheck,
  Users,
  UserPlus,
  KeyRound,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertCircle,
  X,
  Briefcase,
  Activity,
  ExternalLink,
} from 'lucide-react';
import { api, formatDateTime } from '../../lib/api.ts';
import {
  OwnerEmployeeSummary,
  UserRole,
  getRoleDisplayLabel,
  isClientRole,
} from '../../types/crm.ts';

interface OwnerAdminViewProps {
  onNavigate?: (tab: string) => void;
}

const ASSIGNABLE_ROLES: { value: UserRole; label: string }[] = [
  { value: 'employee', label: 'Company Employee' },
  { value: 'executive', label: 'Sales Executive' },
  { value: 'manager', label: 'Sales Manager' },
  { value: 'telecaller', label: 'Telecaller' },
  { value: 'engineer', label: 'Site Engineer' },
  { value: 'commercial', label: 'Commercial Team' },
  { value: 'director', label: 'Director' },
  { value: 'owner', label: 'Owner' },
  { value: 'admin', label: 'Owner / Admin' },
  { value: 'client', label: 'Client (Portal Only)' },
];

export const OwnerAdminView: React.FC<OwnerAdminViewProps> = ({ onNavigate }) => {
  const [accounts, setAccounts] = useState<OwnerEmployeeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<'employees' | 'clients' | 'all'>('employees');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    role: 'employee' as UserRole,
    department: 'Sales',
    region: 'Bengaluru HQ',
  });
  const [creating, setCreating] = useState(false);

  const [resetTarget, setResetTarget] = useState<OwnerEmployeeSummary | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.getOwnerEmployees();
      setAccounts(list);
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to load company accounts.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const filteredAccounts = accounts.filter((a) => {
    if (filterType === 'employees') return !isClientRole(a.role);
    if (filterType === 'clients') return isClientRole(a.role);
    return true;
  });

  const employeeCount = accounts.filter((a) => !isClientRole(a.role)).length;
  const clientCount = accounts.filter((a) => isClientRole(a.role)).length;
  const activeOnline = accounts.filter((a) => a.activeSessionsCount > 0).length;
  const totalLeadsAssigned = accounts.reduce((acc, a) => acc + a.assignedLeadsCount, 0);

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setBanner(null);
    try {
      await api.createUser({
        name: createForm.name.trim(),
        email: createForm.email.trim(),
        phone: createForm.phone.trim() || undefined,
        password: createForm.password || undefined,
        role: createForm.role,
        department: createForm.department,
        region: createForm.region,
      });
      setShowCreateModal(false);
      setCreateForm({
        name: '',
        email: '',
        phone: '',
        password: '',
        role: 'employee',
        department: 'Sales',
        region: 'Bengaluru HQ',
      });
      setBanner({ type: 'success', message: 'Employee account created successfully.' });
      await loadAccounts();
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to create employee account.' });
    } finally {
      setCreating(false);
    }
  };

  const handleRoleChange = async (id: number, role: UserRole) => {
    setBanner(null);
    try {
      await api.updateUser(id, { role });
      setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, role } : a)));
      setBanner({ type: 'success', message: `Updated account role to ${getRoleDisplayLabel(role)}.` });
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to update role.' });
    }
  };

  const handleToggleActive = async (account: OwnerEmployeeSummary) => {
    setBanner(null);
    try {
      await api.updateUser(account.id, { isActive: !account.isActive });
      setAccounts((prev) =>
        prev.map((a) => (a.id === account.id ? { ...a, isActive: !a.isActive } : a))
      );
      setBanner({
        type: 'success',
        message: `${account.name} has been ${!account.isActive ? 'activated' : 'deactivated'}.`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to update account status.' });
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetting(true);
    setBanner(null);
    try {
      const res = await api.resetEmployeePassword(resetTarget.id, newPassword);
      setResetTarget(null);
      setNewPassword('');
      setBanner({ type: 'success', message: res.message });
      await loadAccounts();
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to update password.' });
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-600" />
            Owner Admin Panel
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Monitor company employee workflows, manage staff accounts and roles, and securely reset account passwords.
            Passwords are always encrypted on the server and never displayed in plaintext.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer shrink-0"
        >
          <UserPlus className="w-4 h-4" />
          Add Employee Account
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Company Employees</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{employeeCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Active Sessions Now</div>
          <div className="text-2xl font-bold text-emerald-600 mt-1 tabular-nums">{activeOnline}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Assigned Leads</div>
          <div className="text-2xl font-bold text-blue-600 mt-1 tabular-nums">{totalLeadsAssigned}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Isolated Client Accounts</div>
          <div className="text-2xl font-bold text-slate-700 mt-1 tabular-nums">{clientCount}</div>
        </div>
      </div>

      {/* Quick Employee Workflow Monitoring Shortcuts */}
      {onNavigate && (
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
            Monitor Employee Operations & Pages
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[
              { id: 'leads', label: 'All Employee Leads', icon: Briefcase },
              { id: 'client-projects', label: 'Client Projects', icon: Users },
              { id: 'monitoring', label: 'Session Monitoring', icon: Activity },
              { id: 'analytics', label: 'Visitor Analytics', icon: ShieldCheck },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <item.icon className="w-3.5 h-3.5 text-blue-600" />
                  {item.label}
                </span>
                <ExternalLink className="w-3 h-3 text-slate-400" />
              </button>
            ))}
          </div>
        </div>
      )}

      {banner && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-start gap-2.5 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span>{banner.message}</span>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        {[
          { key: 'employees', label: `Employees (${employeeCount})` },
          { key: 'clients', label: `Clients (${clientCount})` },
          { key: 'all', label: `All Accounts (${accounts.length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilterType(tab.key as any)}
            className={`px-4 py-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
              filterType === tab.key
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-12 text-center text-sm text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
            Loading accounts...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Account</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Sign-In & Security</th>
                  <th className="px-4 py-3">Workload</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAccounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50/70 transition">
                    <td className="px-4 py-3 align-top">
                      <div className="font-semibold text-slate-900">{acc.name}</div>
                      <div className="text-xs text-slate-600">{acc.email}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        ID: {acc.uid}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <select
                        value={acc.role}
                        onChange={(e) => handleRoleChange(acc.id, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        {ASSIGNABLE_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                      <div className="text-[11px] text-slate-400 mt-1">
                        {acc.department} · {acc.region}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-xs">
                      <div className="font-medium text-slate-800">{acc.signInMethod}</div>
                      <div className="text-[11px] text-slate-500">
                        Password: {acc.hasPassword ? 'Configured (encrypted)' : 'Not set'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Last login: {acc.lastLoginAt ? formatDateTime(acc.lastLoginAt) : 'Never'}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-xs text-slate-700">
                      <div>Leads: <strong>{acc.assignedLeadsCount}</strong></div>
                      <div>Completed: <strong>{acc.completedProjectsCount}</strong></div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold border ${
                          acc.isActive
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}
                      >
                        {acc.isActive ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <XCircle className="w-3 h-3" />
                        )}
                        {acc.isActive ? 'Active' : 'Inactive'}
                      </span>
                      {acc.activeSessionsCount > 0 && (
                        <div className="text-[11px] text-emerald-600 font-medium mt-1">
                          {acc.activeSessionsCount} online session(s)
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(acc);
                            setNewPassword('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Reset Password
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(acc)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                            acc.isActive
                              ? 'border-red-200 text-red-700 hover:bg-red-50'
                              : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          {acc.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Employee Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <form
            onSubmit={handleCreateEmployee}
            className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Create Employee Account</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={createForm.name}
                  onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address *</label>
                <input
                  type="email"
                  required
                  value={createForm.email}
                  onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                <input
                  type="tel"
                  value={createForm.phone}
                  onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Temporary Password (optional, min 8 chars)</label>
                <input
                  type="password"
                  minLength={8}
                  value={createForm.password}
                  onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                  placeholder="Leave blank for Google SSO only"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                  <select
                    value={createForm.role}
                    onChange={(e) => setCreateForm({ ...createForm, role: e.target.value as UserRole })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>{r.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                  <input
                    type="text"
                    value={createForm.department}
                    onChange={(e) => setCreateForm({ ...createForm, department: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 bg-slate-50 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Create Account
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Secure Password Reset Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <form
            onSubmit={handleResetPassword}
            className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900">Set / Reset Password</h2>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-600">
                Set a new encrypted password for <strong>{resetTarget.name}</strong> ({resetTarget.email}). This clears any temporary lockout.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  New Password (8+ chars, upper, lower, number) *
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new strong password"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 bg-slate-50 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {resetting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Update Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
