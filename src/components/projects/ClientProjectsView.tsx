import React, { useEffect, useState, useCallback } from 'react';
import {
  FileText,
  CheckCircle2,
  Clock,
  Search,
  Printer,
  Mail,
  Loader2,
  AlertCircle,
  PlayCircle,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { api, formatDateTime } from '../../lib/api.ts';
import { ClientProject, CompanySettings, isOwnerRole } from '../../types/crm.ts';
import { ProjectReceipt } from '../client/ProjectReceipt.tsx';
import { ConfirmModal } from '../common/ConfirmModal.tsx';

export const ClientProjectsView: React.FC = () => {
  const { user } = useAuth();
  const [projects, setProjects] = useState<ClientProject[]>([]);
  const [company, setCompany] = useState<(CompanySettings & { emailConfigured?: boolean }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedReceipt, setSelectedReceipt] = useState<ClientProject | null>(null);
  const [confirmComplete, setConfirmComplete] = useState<ClientProject | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ClientProject | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (statusFilter !== 'all') params.status = statusFilter;
      if (search.trim()) params.search = search.trim();
      const [list, comp] = await Promise.all([
        api.getClientProjects(params),
        api.getPublicCompany().catch(() => null),
      ]);
      setProjects(list);
      if (comp) setCompany(comp);
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to load client projects.' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadProjects();
    }, 200);
    return () => clearTimeout(t);
  }, [loadProjects]);

  const handleMarkInProgress = async (project: ClientProject) => {
    setBusyId(project.id);
    setBanner(null);
    try {
      const updated = await api.updateClientProject(project.id, { status: 'In Progress' });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
      setBanner({
        type: 'success',
        message: `Project ${project.receiptId} moved to In Progress.`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to update status.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteProject = async () => {
    if (!confirmComplete) return;
    const target = confirmComplete;
    setConfirmComplete(null);
    setBusyId(target.id);
    setBanner(null);
    try {
      const res = await api.completeClientProject(target.id);
      setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)));
      setBanner(
        res.emailResult.sent
          ? {
              type: 'success',
              message: `Project ${res.project.receiptId} marked as Completed and completion email sent to ${res.project.clientEmail}.`,
            }
          : {
              type: 'warning',
              message: `Project ${res.project.receiptId} marked as Completed. (Completion email not sent: ${res.emailResult.reason || 'SMTP not configured.'})`,
            }
      );
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to mark project as completed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    setBusyId(target.id);
    try {
      await api.deleteClientProject(target.id);
      setProjects((prev) => prev.filter((p) => p.id !== target.id));
      setBanner({ type: 'success', message: `Deleted project ${target.receiptId}.` });
    } catch (err: any) {
      setBanner({ type: 'error', message: err?.message || 'Failed to delete project.' });
    } finally {
      setBusyId(null);
    }
  };

  const submittedCount = projects.filter((p) => p.status === 'Submitted').length;
  const inProgressCount = projects.filter((p) => p.status === 'In Progress').length;
  const completedCount = projects.filter((p) => p.status === 'Completed').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Client Projects & Receipts</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Track submitted client requirements, print official receipts, and mark projects as completed to trigger automated client emails.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium ${
              company?.emailConfigured
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-700'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            {company?.emailConfigured ? 'SMTP Email Active' : 'SMTP Not Configured'}
          </span>
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Projects</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{projects.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Submitted</div>
          <div className="text-2xl font-bold text-blue-600 mt-1 tabular-nums">{submittedCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">In Progress</div>
          <div className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">{inProgressCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Completed</div>
          <div className="text-2xl font-bold text-emerald-600 mt-1 tabular-nums">{completedCount}</div>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-start gap-2.5 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : banner.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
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

      {/* Search & Status Filter */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by receipt ID, project, client name, or email..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="all">All Statuses</option>
          <option value="Submitted">Submitted</option>
          <option value="In Progress">In Progress</option>
          <option value="Completed">Completed</option>
        </select>
      </div>

      {/* Projects Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-12 text-center text-sm text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
            Loading client projects...
          </div>
        ) : projects.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            No client projects found matching your filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Receipt</th>
                  <th className="px-4 py-3">Client</th>
                  <th className="px-4 py-3">Project & Specs</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Email Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {projects.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70 transition">
                    <td className="px-4 py-3 align-top">
                      <div className="font-mono font-bold text-slate-900">{p.receiptId}</div>
                      <div className="text-[11px] text-slate-400">{formatDateTime(p.createdAt)}</div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="font-semibold text-slate-900">{p.clientName}</div>
                      <div className="text-xs text-slate-600">{p.clientEmail}</div>
                      <div className="text-xs text-slate-400">{p.clientPhone}</div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="font-semibold text-slate-900">{p.projectName}</div>
                      <div className="text-xs text-slate-600">{p.projectLocation}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {p.liftQuantity}× {p.liftType} · {p.ratedCapacity} · {p.numberOfFloors} Floors
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                          p.status === 'Completed'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : p.status === 'In Progress'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {p.status === 'Completed' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {p.status}
                      </span>
                      {p.completedByName && (
                        <div className="text-[11px] text-slate-400 mt-1">
                          By {p.completedByName}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-xs">
                      <div className={p.confirmationEmailSent ? 'text-emerald-700' : 'text-slate-400'}>
                        Confirm: {p.confirmationEmailSent ? 'Sent' : 'Not sent'}
                      </div>
                      {p.status === 'Completed' && (
                        <div className={p.completionEmailSent ? 'text-emerald-700 font-semibold' : 'text-amber-600'}>
                          Done mail: {p.completionEmailSent ? 'Sent' : 'Not sent'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-right">
                      <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedReceipt(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Receipt
                        </button>
                        {p.status === 'Submitted' && (
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => handleMarkInProgress(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer disabled:opacity-60"
                          >
                            <PlayCircle className="w-3.5 h-3.5" />
                            Start
                          </button>
                        )}
                        {p.status !== 'Completed' && (
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => setConfirmComplete(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                          >
                            {busyId === p.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            Mark as Completed
                          </button>
                        )}
                        {isOwnerRole(user?.role) && (
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => setConfirmDelete(p)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                            title="Delete project"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedReceipt && (
        <ProjectReceipt
          project={selectedReceipt}
          company={company}
          onClose={() => setSelectedReceipt(null)}
        />
      )}

      <ConfirmModal
        open={Boolean(confirmComplete)}
        title="Mark Project as Done / Completed"
        message={
          confirmComplete
            ? `Mark "${confirmComplete.projectName}" (${confirmComplete.receiptId}) as Completed? An automated completion confirmation email will be sent to ${confirmComplete.clientEmail}.`
            : ''
        }
        confirmLabel="Mark as Completed"
        destructive={false}
        onConfirm={handleCompleteProject}
        onCancel={() => setConfirmComplete(null)}
      />

      <ConfirmModal
        open={Boolean(confirmDelete)}
        title="Delete Client Project"
        message={
          confirmDelete
            ? `Permanently delete project "${confirmDelete.projectName}" (${confirmDelete.receiptId})? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete"
        destructive={true}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};
