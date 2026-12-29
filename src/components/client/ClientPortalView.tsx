import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2,
  LogOut,
  Plus,
  FileText,
  Printer,
  CheckCircle2,
  Clock,
  Mail,
  AlertCircle,
  Loader2,
  ArrowUpDown,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { api, formatDateTime } from '../../lib/api.ts';
import { ClientProject, CompanySettings } from '../../types/crm.ts';
import { ProjectReceipt } from './ProjectReceipt.tsx';
import { AmcView } from '../amc/AmcView.tsx';

const BUILDING_TYPES = ['Residential', 'Commercial', 'Hospital', 'Industrial', 'Hotel', 'Other'];
const LIFT_TYPES = ['Passenger', 'Goods / Freight', 'Hospital / Stretcher', 'Home Lift', 'Capsule / Panoramic'];
const CAPACITIES = [
  '4 Passengers / 272 kg',
  '6 Passengers / 408 kg',
  '8 Passengers / 544 kg',
  '10 Passengers / 680 kg',
  '13 Passengers / 884 kg',
  '16 Passengers / 1088 kg',
  '20 Passengers / 1360 kg',
  '1000 kg Freight',
  '2000 kg Freight',
];

export const ClientPortalView: React.FC = () => {
  const { user, logout } = useAuth();
  const [company, setCompany] = useState<(CompanySettings & { emailConfigured?: boolean }) | null>(null);
  const [projects, setProjects] = useState<ClientProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSection, setActiveSection] = useState<'submit' | 'projects' | 'amc'>('submit');
  const [selectedReceipt, setSelectedReceipt] = useState<ClientProject | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);

  const [form, setForm] = useState({
    clientName: user?.name || '',
    companyName: '',
    clientEmail: user?.email || '',
    clientPhone: user?.phone || '',
    projectName: '',
    projectLocation: '',
    buildingType: 'Residential',
    numberOfFloors: '5',
    liftType: 'Passenger',
    liftQuantity: '1',
    ratedCapacity: '8 Passengers / 544 kg',
    ratedSpeed: '1.0 m/s',
    machineRoom: 'Machine Room Less (MRL)',
    doorType: 'Automatic Center Opening',
    shaftDimensions: '',
    pitDepth: '',
    overheadClearance: '',
    interiorFinish: 'Hairline Stainless Steel (SS 304)',
    estimatedBudget: '',
    specialRequirements: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [comp, list] = await Promise.all([
        api.getPublicCompany().catch(() => null),
        api.getClientProjects(),
      ]);
      if (comp) setCompany(comp);
      setProjects(list);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to load your projects right now.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (user) {
      setForm((prev) => ({
        ...prev,
        clientName: prev.clientName || user.name || '',
        clientEmail: user.email || prev.clientEmail,
        clientPhone: prev.clientPhone || user.phone || '',
      }));
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await api.createClientProject({
        clientName: form.clientName.trim(),
        companyName: form.companyName.trim() || null,
        clientEmail: form.clientEmail.trim(),
        clientPhone: form.clientPhone.trim(),
        projectName: form.projectName.trim(),
        projectLocation: form.projectLocation.trim(),
        buildingType: form.buildingType,
        numberOfFloors: Number(form.numberOfFloors) || 4,
        liftType: form.liftType,
        liftQuantity: Number(form.liftQuantity) || 1,
        ratedCapacity: form.ratedCapacity,
        ratedSpeed: form.ratedSpeed,
        machineRoom: form.machineRoom,
        doorType: form.doorType,
        shaftDimensions: form.shaftDimensions.trim() || null,
        pitDepth: form.pitDepth.trim() || null,
        overheadClearance: form.overheadClearance.trim() || null,
        interiorFinish: form.interiorFinish,
        estimatedBudget: form.estimatedBudget ? Number(form.estimatedBudget) : null,
        specialRequirements: form.specialRequirements.trim() || null,
      });

      setProjects((prev) => [res.project, ...prev]);
      setSelectedReceipt(res.project);
      setFeedback(
        res.emailResult.sent
          ? {
              type: 'success',
              message: `Requirement submitted! Receipt ${res.project.receiptId} generated and confirmation email sent to ${res.project.clientEmail}.`,
            }
          : {
              type: 'warning',
              message: `Requirement submitted! Receipt ${res.project.receiptId} is ready to print. (Confirmation email was not sent: ${res.emailResult.reason || 'Email server not configured.'})`,
            }
      );

      setForm((prev) => ({
        ...prev,
        projectName: '',
        projectLocation: '',
        shaftDimensions: '',
        pitDepth: '',
        overheadClearance: '',
        estimatedBudget: '',
        specialRequirements: '',
      }));
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Could not submit requirements.' });
    } finally {
      setSubmitting(false);
    }
  };

  const completedCount = projects.filter((p) => p.status === 'Completed').length;
  const activeCount = projects.filter((p) => p.status !== 'Completed').length;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Strictly isolated Client Portal top header (no internal CRM sidebar/links) */}
      <header className="no-print bg-slate-900 text-white border-b border-slate-800 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
              <ArrowUpDown className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                {company?.companyName || 'Apex Elevators & Escalators Ltd.'}
              </div>
              <div className="text-[11px] text-slate-400">Client Portal & Project Receipts</div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:block text-right">
              <div className="text-xs font-semibold text-white">{user?.name}</div>
              <div className="text-[11px] text-slate-400">{user?.email}</div>
            </div>
            <button
              type="button"
              onClick={() => logout('Client Logout')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 flex-1 space-y-6">
        {/* Welcome Banner & Compact Stats */}
        <div className="no-print flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Welcome, {user?.name?.split(' ')[0] || 'Client'}
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Submit your elevator requirements, track project status, and download official printable receipts.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3 shrink-0">
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5">
              <div className="text-[11px] font-medium text-slate-500 uppercase">Total</div>
              <div className="text-lg font-bold text-slate-900 tabular-nums">{projects.length}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5">
              <div className="text-[11px] font-medium text-slate-500 uppercase">Active</div>
              <div className="text-lg font-bold text-blue-600 tabular-nums">{activeCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5">
              <div className="text-[11px] font-medium text-slate-500 uppercase">Completed</div>
              <div className="text-lg font-bold text-emerald-600 tabular-nums">{completedCount}</div>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="no-print flex items-center gap-2 border-b border-slate-200">
          <button
            type="button"
            onClick={() => setActiveSection('submit')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition cursor-pointer ${
              activeSection === 'submit'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Plus className="w-4 h-4" />
            Submit Project Requirements
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('projects')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition cursor-pointer ${
              activeSection === 'projects'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="w-4 h-4" />
            My Projects & Receipts ({projects.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('amc')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition cursor-pointer ${
              activeSection === 'amc'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Wrench className="w-4 h-4" />
            AMC & Renewals
          </button>
        </div>

        {feedback && (
          <div
            className={`no-print rounded-lg border px-4 py-3 text-sm flex items-start gap-2.5 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : feedback.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Section 1: Submission Form */}
        {activeSection === 'submit' && (
          <form
            onSubmit={handleSubmit}
            className="no-print bg-white border border-slate-200 rounded-xl shadow-sm p-6 sm:p-8 space-y-6"
          >
            <div>
              <h2 className="text-lg font-bold text-slate-900">New Elevator Requirement</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Upon submission, an official acknowledgment receipt will be generated immediately and emailed to you.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={form.clientName}
                  onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Company / Builder Name</label>
                <input
                  type="text"
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address (for Receipt & Completion Updates) *</label>
                <input
                  type="email"
                  required
                  readOnly
                  value={form.clientEmail}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-slate-100 text-slate-600 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number *</label>
                <input
                  type="tel"
                  required
                  value={form.clientPhone}
                  onChange={(e) => setForm({ ...form, clientPhone: e.target.value })}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Project Name *</label>
                <input
                  type="text"
                  required
                  value={form.projectName}
                  onChange={(e) => setForm({ ...form, projectName: e.target.value })}
                  placeholder="e.g., Sunrise Heights Tower A"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Project Site Location *</label>
                <input
                  type="text"
                  required
                  value={form.projectLocation}
                  onChange={(e) => setForm({ ...form, projectLocation: e.target.value })}
                  placeholder="City, area, or site address"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Building Type *</label>
                <select
                  value={form.buildingType}
                  onChange={(e) => setForm({ ...form, buildingType: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {BUILDING_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Number of Floors / Stops *</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  required
                  value={form.numberOfFloors}
                  onChange={(e) => setForm({ ...form, numberOfFloors: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Elevator Type *</label>
                <select
                  value={form.liftType}
                  onChange={(e) => setForm({ ...form, liftType: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {LIFT_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Quantity (Units) *</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={form.liftQuantity}
                  onChange={(e) => setForm({ ...form, liftQuantity: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Rated Capacity *</label>
                <select
                  value={form.ratedCapacity}
                  onChange={(e) => setForm({ ...form, ratedCapacity: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {CAPACITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Machine Room Preference</label>
                <select
                  value={form.machineRoom}
                  onChange={(e) => setForm({ ...form, machineRoom: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="Machine Room Less (MRL)">Machine Room Less (MRL)</option>
                  <option value="With Machine Room (MR)">With Machine Room (MR)</option>
                  <option value="Hydraulic">Hydraulic</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Door Type</label>
                <select
                  value={form.doorType}
                  onChange={(e) => setForm({ ...form, doorType: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="Automatic Center Opening">Automatic Center Opening</option>
                  <option value="Automatic Telescopic">Automatic Telescopic</option>
                  <option value="Full Glass Panoramic">Full Glass Panoramic</option>
                  <option value="Manual Collapsible">Manual Collapsible</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Estimated Budget (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={form.estimatedBudget}
                  onChange={(e) => setForm({ ...form, estimatedBudget: e.target.value })}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Shaft Dimensions (W × D)</label>
                <input
                  type="text"
                  value={form.shaftDimensions}
                  onChange={(e) => setForm({ ...form, shaftDimensions: e.target.value })}
                  placeholder="e.g., 1800mm x 1900mm"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Pit Depth</label>
                <input
                  type="text"
                  value={form.pitDepth}
                  onChange={(e) => setForm({ ...form, pitDepth: e.target.value })}
                  placeholder="e.g., 1500 mm"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Interior Cabin Finish</label>
                <input
                  type="text"
                  value={form.interiorFinish}
                  onChange={(e) => setForm({ ...form, interiorFinish: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Special Requirements / Additional Notes</label>
              <textarea
                rows={3}
                value={form.specialRequirements}
                onChange={(e) => setForm({ ...form, specialRequirements: e.target.value })}
                placeholder="Timeline, access restrictions, ARD backup, glass cabin preferences, etc."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-blue-600" />
                {company?.emailConfigured
                  ? 'Automated email confirmation is enabled.'
                  : 'Printable receipt generates instantly. Automated emails send once SMTP is configured.'}
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition cursor-pointer"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                {submitting ? 'Submitting...' : 'Submit & Generate Receipt'}
              </button>
            </div>
          </form>
        )}

        {/* Section 2: My Submitted Projects & Receipts */}
        {activeSection === 'projects' && (
          <div className="no-print space-y-4">
            {loading ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500 text-sm">
                <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                Loading your submitted projects...
              </div>
            ) : projects.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
                <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-700">No projects submitted yet</div>
                <p className="text-xs text-slate-500">Submit your first elevator requirement to generate an official receipt.</p>
                <button
                  type="button"
                  onClick={() => setActiveSection('submit')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Submit Project Requirements
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {projects.map((p) => (
                  <div
                    key={p.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                          {p.receiptId}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold ${
                            p.status === 'Completed'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : p.status === 'In Progress'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {p.status === 'Completed' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {p.status}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900 truncate">{p.projectName}</h3>
                      <p className="text-xs text-slate-600">
                        {p.projectLocation} · {p.liftQuantity}× {p.liftType} · {p.ratedCapacity} · {p.numberOfFloors} Floors
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Submitted {formatDateTime(p.createdAt)}
                        {p.completedAt ? ` · Completed ${formatDateTime(p.completedAt)}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedReceipt(p)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        View / Print Receipt
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeSection === 'amc' && (
          <AmcView isClientMode company={company} />
        )}
      </main>

      {selectedReceipt && (
        <ProjectReceipt
          project={selectedReceipt}
          company={company}
          onClose={() => setSelectedReceipt(null)}
        />
      )}
    </div>
  );
};
