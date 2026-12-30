import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Wrench,
  Plus,
  Search,
  RefreshCw,
  AlertTriangle,
  IndianRupee,
  Clock,
  CheckCircle2,
  Eye,
  Printer,
  Edit3,
  Trash2,
  X,
  Calendar,
  Building2,
  ShieldCheck,
  Loader2,
  ClipboardCheck,
} from 'lucide-react';
import {
  AmcContract,
  AmcContractType,
  AmcPaymentStatus,
  AmcServiceFrequency,
  AmcServiceVisit,
  AmcServiceVisitStatus,
  AmcStatus,
  CompanySettings,
  Quotation,
  User,
} from '../../types/crm.ts';
import { api, formatCurrency, formatDate, formatDateTime } from '../../lib/api.ts';
import { formatTime12hLabel, getIstTodayIso } from '../../lib/dateTime.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { ConfirmModal } from '../common/ConfirmModal.tsx';
import { IstTimePicker } from '../common/IstTimePicker.tsx';
import { AmcReceiptModal } from './AmcReceiptModal.tsx';

interface AmcViewProps {
  isClientMode?: boolean;
  initialQuotation?: Quotation | null;
  onClearInitialQuotation?: () => void;
  company?: CompanySettings | null;
}

const ELEVATOR_TYPES = [
  'Passenger',
  'Goods / Freight',
  'Hospital / Stretcher',
  'Home Lift',
  'Capsule / Panoramic',
  'Dumbwaiter',
];

const AMC_STATUS_STYLES: Record<AmcStatus, string> = {
  Active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Expiring Soon': 'bg-amber-50 text-amber-800 border-amber-300',
  Expired: 'bg-rose-50 text-rose-700 border-rose-200',
  Renewed: 'bg-blue-50 text-blue-700 border-blue-200',
  Cancelled: 'bg-slate-100 text-slate-600 border-slate-300',
};

const PAYMENT_STATUS_STYLES: Record<AmcPaymentStatus, string> = {
  Paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Pending: 'bg-amber-50 text-amber-700 border-amber-200',
  'Partially Paid': 'bg-blue-50 text-blue-700 border-blue-200',
  Overdue: 'bg-rose-50 text-rose-700 border-rose-200',
};

const VISIT_STATUS_STYLES: Record<AmcServiceVisitStatus, string> = {
  Scheduled: 'bg-slate-100 text-slate-700 border-slate-200',
  Completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Missed: 'bg-rose-50 text-rose-700 border-rose-200',
};

function todayIso(): string {
  return getIstTodayIso();
}

function addOneYearMinusOneDay(startIso: string): string {
  const [y, m, d] = startIso.split('-').map(Number);
  const start = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  start.setUTCFullYear(start.getUTCFullYear() + 1);
  start.setUTCDate(start.getUTCDate() - 1);
  return start.toISOString().slice(0, 10);
}

function getNextServiceDue(contract: AmcContract): AmcServiceVisit | null {
  const today = todayIso();
  const upcoming = contract.scheduledServices
    .filter((v) => v.status === 'Scheduled')
    .sort((a, b) => a.visitDate.localeCompare(b.visitDate));
  return upcoming.find((v) => v.visitDate >= today) || upcoming[0] || null;
}

function getDaysRemaining(endDate: string): number {
  const [ty, tm, td] = todayIso().split('-').map(Number);
  const todayUtc = Date.UTC(ty, (tm || 1) - 1, td || 1);
  const [y, m, d] = endDate.split('-').map(Number);
  const endUtc = Date.UTC(y, (m || 1) - 1, d || 1);
  return Math.floor((endUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

const emptyForm = () => {
  const start = todayIso();
  return {
    clientName: '',
    buildingName: '',
    siteAddress: '',
    contactPerson: '',
    phone: '',
    email: '',
    leadId: '' as string,
    quotationId: '' as string,
    units: '1',
    elevatorType: 'Passenger',
    floors: '5',
    capacity: '8 Passengers / 544 kg',
    contractType: 'Comprehensive' as AmcContractType,
    startDate: start,
    endDate: addOneYearMinusOneDay(start),
    serviceFrequency: 'Monthly' as AmcServiceFrequency,
    defaultServiceTime: '10:00 AM',
    annualValue: '48000',
    gstRate: '18',
    paymentStatus: 'Pending' as AmcPaymentStatus,
    assignedEngineerId: '' as string,
    assignedExecutiveId: '' as string,
    notes: '',
  };
};

export const AmcView: React.FC<AmcViewProps> = ({
  isClientMode = false,
  initialQuotation = null,
  onClearInitialQuotation,
  company,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [contracts, setContracts] = useState<AmcContract[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');
  const [paymentFilter, setPaymentFilter] = useState('All');

  // Modals / Drawers
  const [formOpen, setFormOpen] = useState(false);
  const [editingContract, setEditingContract] = useState<AmcContract | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [detailsContract, setDetailsContract] = useState<AmcContract | null>(null);
  const [receiptContract, setReceiptContract] = useState<AmcContract | null>(null);

  const [visitModalContract, setVisitModalContract] = useState<AmcContract | null>(null);
  const [visitIndex, setVisitIndex] = useState<number | null>(null);
  const [visitForm, setVisitForm] = useState<{
    visitDate: string;
    visitTime: string;
    status: AmcServiceVisitStatus;
    technicianName: string;
    remarks: string;
  }>({
    visitDate: todayIso(),
    visitTime: '10:00 AM',
    status: 'Completed',
    technicianName: '',
    remarks: '',
  });
  const [savingVisit, setSavingVisit] = useState(false);

  const [renewTarget, setRenewTarget] = useState<AmcContract | null>(null);
  const [renewing, setRenewing] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AmcContract | null>(null);
  const [deleting, setDeleting] = useState(false);

  const canDelete =
    !isClientMode && (user?.role === 'admin' || user?.role === 'owner' || user?.role === 'manager');

  const loadContracts = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const params: Record<string, string> = {};
        if (search.trim()) params.search = search.trim();
        if (statusFilter !== 'All') params.status = statusFilter;
        if (typeFilter !== 'All') params.contractType = typeFilter;
        if (paymentFilter !== 'All') params.paymentStatus = paymentFilter;

        const data = await api.getAmcContracts(params);
        setContracts(data);

        // Keep open details modal fresh
        setDetailsContract((prev) =>
          prev ? data.find((c) => c.id === prev.id) || prev : null
        );
      } catch (err: any) {
        showToast(err?.message || 'Failed to load AMC contracts', 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [search, statusFilter, typeFilter, paymentFilter, showToast]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadContracts();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadContracts]);

  useEffect(() => {
    if (isClientMode) return;
    api
      .getUsers()
      .then(setUsers)
      .catch(() => {});
  }, [isClientMode]);

  // Prefill Create AMC Modal when converted from a won Quotation
  useEffect(() => {
    if (!initialQuotation || isClientMode) return;

    let cancelled = false;
    const start = todayIso();
    const suggestedAnnual = Math.max(
      24000,
      Math.round((Number(initialQuotation.quotationAmount) || 0) * 0.05) || 48000
    );

    setEditingContract(null);
    setForm({
      clientName: initialQuotation.customerName || '',
      buildingName: initialQuotation.projectName || '',
      siteAddress: '',
      contactPerson: initialQuotation.customerName || '',
      phone: '',
      email: '',
      leadId: initialQuotation.leadId ? String(initialQuotation.leadId) : '',
      quotationId: String(initialQuotation.id),
      units: String(initialQuotation.numberOfLifts || 1),
      elevatorType: 'Passenger',
      floors: '5',
      capacity: '8 Passengers / 544 kg',
      contractType: 'Comprehensive',
      startDate: start,
      endDate: addOneYearMinusOneDay(start),
      serviceFrequency: 'Monthly',
      defaultServiceTime: '10:00 AM',
      annualValue: String(suggestedAnnual),
      gstRate: '18',
      paymentStatus: 'Pending',
      assignedEngineerId: '',
      assignedExecutiveId: initialQuotation.assignedUserId
        ? String(initialQuotation.assignedUserId)
        : '',
      notes: `Converted from won Quotation ${initialQuotation.quotationNumber} (₹${Number(
        initialQuotation.quotationAmount || 0
      ).toLocaleString('en-IN')}).`,
    });
    setFormOpen(true);

    // Enrich contact, address, and technical specs from linked Lead / Enquiry
    (async () => {
      const [lead, enquiry] = await Promise.all([
        initialQuotation.leadId
          ? api.getLead(initialQuotation.leadId).catch(() => null)
          : Promise.resolve(null),
        initialQuotation.enquiryId
          ? api.getEnquiry(initialQuotation.enquiryId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (cancelled) return;
      setForm((prev) => ({
        ...prev,
        siteAddress: lead?.projectLocation || prev.siteAddress,
        contactPerson: lead?.contactPerson || lead?.customerName || prev.contactPerson,
        phone: lead?.mobileNumber || enquiry?.mobileNumber || prev.phone,
        email: lead?.email || enquiry?.email || prev.email,
        elevatorType: enquiry?.liftType || prev.elevatorType,
        floors: enquiry?.numberOfFloors ? String(enquiry.numberOfFloors) : prev.floors,
        capacity: enquiry?.ratedCapacity || prev.capacity,
        assignedEngineerId: enquiry?.assignedEngineerId
          ? String(enquiry.assignedEngineerId)
          : prev.assignedEngineerId,
      }));
    })();

    onClearInitialQuotation?.();
    return () => {
      cancelled = true;
    };
  }, [initialQuotation, isClientMode, onClearInitialQuotation]);

  // KPI calculations across displayed contracts
  const kpis = useMemo(() => {
    const activeCount = contracts.filter(
      (c) => c.status === 'Active' || c.status === 'Expiring Soon'
    ).length;
    const expiringSoonCount = contracts.filter((c) => c.status === 'Expiring Soon').length;
    const annualRevenue = contracts
      .filter((c) => c.status !== 'Cancelled')
      .reduce((sum, c) => sum + (Number(c.totalAmount) || 0), 0);
    const pendingPayments = contracts
      .filter(
        (c) =>
          c.status !== 'Cancelled' &&
          (c.paymentStatus === 'Pending' ||
            c.paymentStatus === 'Partially Paid' ||
            c.paymentStatus === 'Overdue')
      )
      .reduce((sum, c) => sum + (Number(c.totalAmount) || 0), 0);
    const pendingCount = contracts.filter(
      (c) =>
        c.status !== 'Cancelled' &&
        (c.paymentStatus === 'Pending' ||
          c.paymentStatus === 'Partially Paid' ||
          c.paymentStatus === 'Overdue')
    ).length;

    return { activeCount, expiringSoonCount, annualRevenue, pendingPayments, pendingCount };
  }, [contracts]);

  const previewAmounts = useMemo(() => {
    const annual = Math.max(0, Number(form.annualValue) || 0);
    const rate = Math.max(0, Number(form.gstRate) || 0);
    const gst = Math.round(((annual * rate) / 100) * 100) / 100;
    return { annual, gst, total: Math.round((annual + gst) * 100) / 100 };
  }, [form.annualValue, form.gstRate]);

  const openCreateModal = () => {
    setEditingContract(null);
    setFormError(null);
    setForm(emptyForm());
    setFormOpen(true);
  };

  const openEditModal = (contract: AmcContract) => {
    setEditingContract(contract);
    const inferredRate =
      contract.annualValue > 0
        ? Math.round((contract.gstAmount / contract.annualValue) * 100)
        : 18;
    setForm({
      clientName: contract.clientName,
      buildingName: contract.buildingName,
      siteAddress: contract.siteAddress,
      contactPerson: contract.contactPerson,
      phone: contract.phone,
      email: contract.email,
      leadId: contract.leadId ? String(contract.leadId) : '',
      quotationId: contract.quotationId ? String(contract.quotationId) : '',
      units: String(contract.elevatorDetails.units),
      elevatorType: contract.elevatorDetails.elevatorType,
      floors: String(contract.elevatorDetails.floors),
      capacity: contract.elevatorDetails.capacity,
      contractType: contract.contractType,
      startDate: contract.startDate,
      endDate: contract.endDate,
      serviceFrequency: contract.serviceFrequency,
      defaultServiceTime: formatTime12hLabel(contract.defaultServiceTime, '10:00 AM'),
      annualValue: String(contract.annualValue),
      gstRate: String(inferredRate),
      paymentStatus: contract.paymentStatus,
      assignedEngineerId: contract.assignedEngineerId ? String(contract.assignedEngineerId) : '',
      assignedExecutiveId: contract.assignedExecutiveId ? String(contract.assignedExecutiveId) : '',
      notes: contract.notes || '',
    });
    setFormOpen(true);
  };

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.clientName.trim() || form.clientName.trim().length < 2) {
      setFormError('Client name is required.');
      return;
    }
    if (!form.buildingName.trim() || form.buildingName.trim().length < 2) {
      setFormError('Building name is required.');
      return;
    }
    if (!form.siteAddress.trim() || form.siteAddress.trim().length < 3) {
      setFormError('Site address is required.');
      return;
    }
    if (!form.contactPerson.trim() || form.contactPerson.trim().length < 2) {
      setFormError('Contact person is required.');
      return;
    }
    if (!form.phone.trim() || form.phone.trim().length < 6) {
      setFormError('Please enter a valid phone number.');
      return;
    }
    if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (!form.startDate || !form.endDate) {
      setFormError('Start date and end date are required.');
      return;
    }
    if (form.endDate < form.startDate) {
      setFormError('End date must be on or after the start date.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        clientName: form.clientName.trim(),
        buildingName: form.buildingName.trim(),
        siteAddress: form.siteAddress.trim(),
        contactPerson: form.contactPerson.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        leadId: form.leadId ? Number(form.leadId) : null,
        quotationId: form.quotationId ? Number(form.quotationId) : null,
        elevatorDetails: {
          units: Number(form.units) || 1,
          elevatorType: form.elevatorType,
          floors: Number(form.floors) || 5,
          capacity: form.capacity.trim() || '8 Passengers / 544 kg',
        },
        contractType: form.contractType,
        startDate: form.startDate,
        endDate: form.endDate,
        serviceFrequency: form.serviceFrequency,
        defaultServiceTime: formatTime12hLabel(form.defaultServiceTime, '10:00 AM'),
        annualValue: Number(form.annualValue) || 0,
        gstRate: Number(form.gstRate) || 18,
        paymentStatus: form.paymentStatus,
        assignedEngineerId: form.assignedEngineerId ? Number(form.assignedEngineerId) : null,
        assignedExecutiveId: form.assignedExecutiveId ? Number(form.assignedExecutiveId) : null,
        notes: form.notes.trim() || null,
      };

      if (editingContract) {
        await api.updateAmcContract(editingContract.id, payload);
        showToast(`Updated ${editingContract.amcCode} successfully.`, 'success');
      } else {
        const created = await api.createAmcContract(payload);
        showToast(
          `Created ${created.amcCode} with ${created.scheduledServices.length} scheduled visits.`,
          'success'
        );
      }

      setFormOpen(false);
      await loadContracts(true);
    } catch (err: any) {
      console.error('AMC save error:', err);
      const msg = err?.message || 'Unable to save AMC contract';
      setFormError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openLogVisitModal = (contract: AmcContract, idx: number | null = null) => {
    setVisitModalContract(contract);
    setVisitIndex(idx);
    if (idx !== null && contract.scheduledServices[idx]) {
      const existingVisit = contract.scheduledServices[idx];
      setVisitForm({
        visitDate: existingVisit.visitDate,
        visitTime: formatTime12hLabel(
          existingVisit.visitTime,
          contract.defaultServiceTime || '10:00 AM'
        ),
        status: existingVisit.status === 'Scheduled' ? 'Completed' : existingVisit.status,
        technicianName:
          existingVisit.technicianName ||
          contract.assignedEngineer?.name ||
          user?.name ||
          '',
        remarks: existingVisit.remarks || '',
      });
    } else {
      const nextIdx = contract.scheduledServices.findIndex((v) => v.status === 'Scheduled');
      if (nextIdx !== -1) {
        const nextVisit = contract.scheduledServices[nextIdx];
        setVisitIndex(nextIdx);
        setVisitForm({
          visitDate: nextVisit.visitDate,
          visitTime: formatTime12hLabel(
            nextVisit.visitTime,
            contract.defaultServiceTime || '10:00 AM'
          ),
          status: 'Completed',
          technicianName:
            nextVisit.technicianName || contract.assignedEngineer?.name || user?.name || '',
          remarks: '',
        });
      } else {
        setVisitForm({
          visitDate: todayIso(),
          visitTime: formatTime12hLabel(contract.defaultServiceTime, '10:00 AM'),
          status: 'Completed',
          technicianName: contract.assignedEngineer?.name || user?.name || '',
          remarks: '',
        });
      }
    }
  };

  const handleSaveVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visitModalContract) return;
    setSavingVisit(true);
    try {
      const updatedVisits: AmcServiceVisit[] = [...visitModalContract.scheduledServices];
      const existing = visitIndex !== null ? updatedVisits[visitIndex] : null;
      const nowIso = new Date().toISOString();
      const newEntry: AmcServiceVisit = {
        visitDate: visitForm.visitDate,
        visitTime: formatTime12hLabel(visitForm.visitTime, '10:00 AM'),
        status: visitForm.status,
        technicianName: visitForm.technicianName.trim() || null,
        remarks: visitForm.remarks.trim() || null,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      if (visitIndex !== null && updatedVisits[visitIndex]) {
        updatedVisits[visitIndex] = newEntry;
      } else {
        updatedVisits.push(newEntry);
        updatedVisits.sort((a, b) => a.visitDate.localeCompare(b.visitDate));
      }

      const updated = await api.updateAmcContract(visitModalContract.id, {
        scheduledServices: updatedVisits,
      });

      showToast(
        `Service visit (${newEntry.status}) logged for ${visitModalContract.amcCode}.`,
        'success'
      );
      setVisitModalContract(null);
      setDetailsContract((prev) => (prev?.id === updated.id ? updated : prev));
      await loadContracts(true);
    } catch (err: any) {
      showToast(err?.message || 'Failed to log service visit', 'error');
    } finally {
      setSavingVisit(false);
    }
  };

  const handleConfirmRenew = async () => {
    if (!renewTarget) return;
    setRenewing(true);
    try {
      const res = await api.renewAmcContract(renewTarget.id);
      showToast(
        `Renewed ${res.previous.amcCode} → ${res.renewed.amcCode} (${formatDate(
          res.renewed.startDate
        )} – ${formatDate(res.renewed.endDate)}).`,
        'success'
      );
      setRenewTarget(null);
      setDetailsContract(res.renewed);
      await loadContracts(true);
    } catch (err: any) {
      showToast(err?.message || 'Failed to renew AMC contract', 'error');
    } finally {
      setRenewing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteAmcContract(deleteTarget.id);
      showToast(`Deleted ${deleteTarget.amcCode}.`, 'success');
      if (detailsContract?.id === deleteTarget.id) setDetailsContract(null);
      setDeleteTarget(null);
      await loadContracts(true);
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete AMC contract', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const staffEngineers = users.filter((u) => u.isActive);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Wrench className="w-5 h-5" />
            </span>
            {isClientMode ? 'My AMC & Service Renewals' : 'AMC & Service Renewals'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {isClientMode
              ? 'View your building’s Annual Maintenance Contracts, scheduled preventive visits, and printable certificates.'
              : 'Manage Comprehensive & Non-Comprehensive contracts, scheduled maintenance visits, renewal alerts, and payments.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadContracts(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {!isClientMode && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New AMC Contract
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Active AMCs</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.activeCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {contracts.length} total contract{contracts.length === 1 ? '' : 's'} shown
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-amber-200 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-800">Expiring Within 30 Days</span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-700 tabular-nums">
            {kpis.expiringSoonCount}
          </div>
          <div className="text-[11px] text-amber-700/80 mt-0.5">Renewal alerts requiring action</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Total Annual AMC Revenue</span>
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCurrency(kpis.annualRevenue)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Incl. GST across non-cancelled AMCs</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Pending AMC Payments</span>
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCurrency(kpis.pendingPayments)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.pendingCount} unpaid / overdue contract{kpis.pendingCount === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by AMC code, client, or building..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 font-medium"
          >
            <option value="All">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Expiring Soon">Expiring Soon</option>
            <option value="Expired">Expired</option>
            <option value="Renewed">Renewed</option>
            <option value="Cancelled">Cancelled</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by contract type"
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 font-medium"
          >
            <option value="All">All Types</option>
            <option value="Comprehensive">Comprehensive</option>
            <option value="Non-Comprehensive">Non-Comprehensive</option>
          </select>

          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            aria-label="Filter by payment status"
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white text-slate-700 font-medium"
          >
            <option value="All">All Payments</option>
            <option value="Paid">Paid</option>
            <option value="Pending">Pending</option>
            <option value="Partially Paid">Partially Paid</option>
            <option value="Overdue">Overdue</option>
          </select>
        </div>
      </div>

      {/* Contracts Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">AMC Code</th>
                <th className="py-3 px-4">Client & Building</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Validity</th>
                <th className="py-3 px-4">Next Service Due</th>
                <th className="py-3 px-4 text-right">Amount (₹)</th>
                <th className="py-3 px-4">Payment</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                    Loading AMC contracts...
                  </td>
                </tr>
              ) : contracts.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center">
                    <Wrench className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <div className="text-sm font-semibold text-slate-700">No AMC contracts found</div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isClientMode
                        ? 'Active maintenance contracts linked to your email will appear here.'
                        : 'Create your first AMC contract or convert a won quotation to get started.'}
                    </p>
                  </td>
                </tr>
              ) : (
                contracts.map((c) => {
                  const nextDue = getNextServiceDue(c);
                  const daysLeft = getDaysRemaining(c.endDate);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setDetailsContract(c)}
                      className="hover:bg-slate-50/80 transition cursor-pointer"
                    >
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {c.amcCode}
                      </td>
                      <td className="py-3.5 px-4 min-w-[200px]">
                        <div className="font-semibold text-slate-900">{c.buildingName}</div>
                        <div className="text-[11px] text-slate-500">
                          {c.clientName} · {c.elevatorDetails.units}× {c.elevatorDetails.elevatorType}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                            c.contractType === 'Comprehensive'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {c.contractType}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="text-slate-800 font-medium">
                          {formatDate(c.startDate)} – {formatDate(c.endDate)}
                        </div>
                        {c.status !== 'Renewed' && c.status !== 'Cancelled' && (
                          <div
                            className={`text-[11px] ${
                              daysLeft < 0
                                ? 'text-rose-600 font-semibold'
                                : daysLeft <= 30
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-500'
                            }`}
                          >
                            {daysLeft < 0
                              ? `Expired ${Math.abs(daysLeft)}d ago`
                              : `${daysLeft}d remaining`}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {nextDue ? (
                          <div>
                            <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                              <Calendar className="w-3.5 h-3.5 text-slate-400" />
                              {formatDate(nextDue.visitDate)}
                            </span>
                            <div className="text-[11px] text-slate-500 font-mono pl-4.5">
                              {formatTime12hLabel(nextDue.visitTime, c.defaultServiceTime || '10:00 AM')} IST
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">All completed</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="font-bold text-slate-900 tabular-nums">
                          {formatCurrency(c.totalAmount)}
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          Base {formatCurrency(c.annualValue)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-semibold ${PAYMENT_STATUS_STYLES[c.paymentStatus]}`}
                        >
                          {c.paymentStatus}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-semibold ${AMC_STATUS_STYLES[c.status]}`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td
                        className="py-3.5 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailsContract(c)}
                            title="View Details"
                            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {!isClientMode && (
                            <button
                              type="button"
                              onClick={() => openLogVisitModal(c)}
                              title="Log Service Visit"
                              className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 cursor-pointer"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {!isClientMode && c.status !== 'Renewed' && c.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => setRenewTarget(c)}
                              title="Renew AMC"
                              className="px-2 py-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Renew
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setReceiptContract(c)}
                            title="Print AMC Receipt"
                            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>

                          {!isClientMode && (
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              title="Edit Contract"
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(c)}
                              title="Delete Contract"
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit AMC Modal */}
      {formOpen && !isClientMode && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-start sm:items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 shadow-2xl space-y-4 my-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                {editingContract ? `Edit ${editingContract.amcCode}` : 'Create AMC Contract'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSaveContract} noValidate className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Client Name *</label>
                  <input
                    required
                    value={form.clientName}
                    onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                    placeholder="e.g., Sahyadri Realty Pvt. Ltd."
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Building Name *</label>
                  <input
                    required
                    value={form.buildingName}
                    onChange={(e) => setForm({ ...form, buildingName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                    placeholder="e.g., Baner Crest Tower A"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Site Address *</label>
                  <input
                    required
                    value={form.siteAddress}
                    onChange={(e) => setForm({ ...form, siteAddress: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                    placeholder="e.g., Baner Road, Baner, Pune - 411045, Maharashtra"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Contact Person *</label>
                  <input
                    required
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone *</label>
                  <input
                    required
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                    placeholder="+91 98XXXXXXXX"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Email * <span className="font-normal text-slate-400">(links to Client Portal)</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                    placeholder="client@building.com"
                  />
                </div>
              </div>

              {/* Elevator Details */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                <div className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">
                  Elevator Details
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Units</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={form.units}
                      onChange={(e) => setForm({ ...form, units: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Type</label>
                    <select
                      value={form.elevatorType}
                      onChange={(e) => setForm({ ...form, elevatorType: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                    >
                      {ELEVATOR_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Floors / Stops</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={form.floors}
                      onChange={(e) => setForm({ ...form, floors: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Capacity</label>
                    <input
                      required
                      value={form.capacity}
                      onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                      placeholder="8 Passengers / 544 kg"
                    />
                  </div>
                </div>
              </div>

              {/* Terms & Pricing */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Contract Type</label>
                  <select
                    value={form.contractType}
                    onChange={(e) =>
                      setForm({ ...form, contractType: e.target.value as AmcContractType })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="Comprehensive">Comprehensive</option>
                    <option value="Non-Comprehensive">Non-Comprehensive</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Start Date</label>
                  <input
                    type="date"
                    required
                    value={form.startDate}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setForm({
                        ...form,
                        startDate: nextStart,
                        endDate: editingContract
                          ? form.endDate
                          : nextStart
                          ? addOneYearMinusOneDay(nextStart)
                          : form.endDate,
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">End Date</label>
                  <input
                    type="date"
                    required
                    value={form.endDate}
                    onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Service Frequency
                  </label>
                  <select
                    value={form.serviceFrequency}
                    onChange={(e) =>
                      setForm({ ...form, serviceFrequency: e.target.value as AmcServiceFrequency })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="Monthly">Monthly (12 visits/yr)</option>
                    <option value="Bi-Monthly">Bi-Monthly (6 visits/yr)</option>
                    <option value="Quarterly">Quarterly (4 visits/yr)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Preferred Service Time (IST)
                  </label>
                  <IstTimePicker
                    value={form.defaultServiceTime}
                    onChange={(nextTime) => setForm({ ...form, defaultServiceTime: nextTime })}
                    ariaLabel="Preferred AMC service time in IST"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Annual Value (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={form.annualValue}
                    onChange={(e) => setForm({ ...form, annualValue: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Payment Status</label>
                  <select
                    value={form.paymentStatus}
                    onChange={(e) =>
                      setForm({ ...form, paymentStatus: e.target.value as AmcPaymentStatus })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Partially Paid">Partially Paid</option>
                    <option value="Paid">Paid</option>
                    <option value="Overdue">Overdue</option>
                  </select>
                </div>
              </div>

              {/* GST Preview */}
              <div className="bg-blue-50/70 border border-blue-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-blue-900 font-medium">
                  Base: <strong>{formatCurrency(previewAmounts.annual)}</strong> · GST (
                  {form.gstRate}%): <strong>{formatCurrency(previewAmounts.gst)}</strong>
                </span>
                <span className="text-blue-950 font-bold text-sm tabular-nums">
                  Total: {formatCurrency(previewAmounts.total)}
                </span>
              </div>

              {/* Assignments */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Assigned Service Engineer
                  </label>
                  <select
                    value={form.assignedEngineerId}
                    onChange={(e) => setForm({ ...form, assignedEngineerId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="">Unassigned</option>
                    {staffEngineers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Account Executive
                  </label>
                  <select
                    value={form.assignedExecutiveId}
                    onChange={(e) => setForm({ ...form, assignedExecutiveId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="">Auto-assign me</option>
                    {staffEngineers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes / Terms</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  placeholder="Optional scope inclusions, spare-part terms, or handover notes..."
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {submitting
                    ? 'Saving...'
                    : editingContract
                    ? 'Update Contract'
                    : 'Create AMC Contract'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Contract Details Modal */}
      {detailsContract && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-start sm:items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden my-6 max-h-[90vh] overflow-y-auto">
            <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">
                    {detailsContract.buildingName}
                  </div>
                  <div className="text-[11px] text-slate-300 font-mono">
                    {detailsContract.amcCode} · {detailsContract.contractType}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailsContract(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Client & Site Info
                  </div>
                  <div className="font-bold text-slate-900 text-sm">
                    {detailsContract.clientName}
                  </div>
                  <div className="text-slate-600">{detailsContract.siteAddress}</div>
                  <div className="text-slate-700 pt-1">
                    {detailsContract.contactPerson} · {detailsContract.phone}
                  </div>
                  <div className="text-slate-600">{detailsContract.email}</div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Contract Summary
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Status</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${AMC_STATUS_STYLES[detailsContract.status]}`}
                    >
                      {detailsContract.status}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Validity</span>
                    <span className="font-semibold text-slate-900">
                      {formatDate(detailsContract.startDate)} – {formatDate(detailsContract.endDate)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Elevator</span>
                    <span className="font-semibold text-slate-900">
                      {detailsContract.elevatorDetails.units}×{' '}
                      {detailsContract.elevatorDetails.elevatorType} (
                      {detailsContract.elevatorDetails.floors}F)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Total Fee (incl. GST)</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {formatCurrency(detailsContract.totalAmount)} ({detailsContract.paymentStatus})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Default Visit Time</span>
                    <span className="font-semibold text-slate-800 font-mono">
                      {formatTime12hLabel(detailsContract.defaultServiceTime, '10:00 AM')} IST
                    </span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-slate-200/70">
                    <span className="text-slate-500">Created</span>
                    <span className="font-mono text-[11px] text-slate-700">
                      {formatDateTime(detailsContract.createdAt)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Last Updated</span>
                    <span className="font-mono text-[11px] text-slate-700">
                      {formatDateTime(detailsContract.updatedAt || detailsContract.createdAt)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Preventive Maintenance Visits */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">
                    Preventive Maintenance Schedule ({detailsContract.serviceFrequency})
                  </h3>
                  {!isClientMode && (
                    <button
                      type="button"
                      onClick={() => openLogVisitModal(detailsContract, null)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 font-semibold cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      Log Visit
                    </button>
                  )}
                </div>

                <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {detailsContract.scheduledServices.map((visit, idx) => (
                    <div
                      key={`${visit.visitDate}-${idx}`}
                      className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-[11px] font-mono text-slate-400 w-6">
                          #{idx + 1}
                        </span>
                        <div>
                          <div className="font-semibold text-slate-800 flex items-center gap-2 flex-wrap">
                            <span>{formatDate(visit.visitDate)}</span>
                            <span className="text-[11px] font-mono text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                              {formatTime12hLabel(
                                visit.visitTime,
                                detailsContract.defaultServiceTime || '10:00 AM'
                              )}{' '}
                              IST
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {visit.technicianName || 'Unassigned technician'}
                            {visit.remarks ? ` · ${visit.remarks}` : ''}
                          </div>
                          {(visit.createdAt || visit.updatedAt) && (
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                              {visit.createdAt ? `Logged: ${formatDateTime(visit.createdAt)}` : ''}
                              {visit.updatedAt && visit.updatedAt !== visit.createdAt
                                ? `${visit.createdAt ? ' · ' : ''}Updated: ${formatDateTime(visit.updatedAt)}`
                                : ''}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${VISIT_STATUS_STYLES[visit.status]}`}
                        >
                          {visit.status}
                        </span>
                        {!isClientMode && (
                          <button
                            type="button"
                            onClick={() => openLogVisitModal(detailsContract, idx)}
                            className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold cursor-pointer"
                          >
                            Update
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {detailsContract.notes && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-600">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <strong className="text-slate-800">Notes</strong>
                    <span className="text-[10px] font-mono text-slate-400">
                      Updated {formatDateTime(detailsContract.updatedAt || detailsContract.createdAt)}
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap">{detailsContract.notes}</div>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setReceiptContract(detailsContract)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print AMC Receipt
                </button>
                {!isClientMode &&
                  detailsContract.status !== 'Renewed' &&
                  detailsContract.status !== 'Cancelled' && (
                    <button
                      type="button"
                      onClick={() => setRenewTarget(detailsContract)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Renew AMC (1 Year)
                    </button>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Log Service Visit Modal */}
      {visitModalContract && !isClientMode && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Log Maintenance Visit ({visitModalContract.amcCode})
              </h3>
              <button
                type="button"
                onClick={() => setVisitModalContract(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveVisit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Visit Date</label>
                  <input
                    type="date"
                    required
                    value={visitForm.visitDate}
                    onChange={(e) => setVisitForm({ ...visitForm, visitDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={visitForm.status}
                    onChange={(e) =>
                      setVisitForm({
                        ...visitForm,
                        status: e.target.value as AmcServiceVisitStatus,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="Completed">Completed</option>
                    <option value="Scheduled">Scheduled</option>
                    <option value="Missed">Missed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Appointment Time (IST)
                </label>
                <IstTimePicker
                  value={visitForm.visitTime}
                  onChange={(nextTime) => setVisitForm({ ...visitForm, visitTime: nextTime })}
                  ariaLabel="AMC maintenance appointment time in IST"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Technician Name</label>
                <input
                  value={visitForm.technicianName}
                  onChange={(e) => setVisitForm({ ...visitForm, technicianName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  placeholder="Engineer / Technician name"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Service Remarks</label>
                <textarea
                  rows={3}
                  value={visitForm.remarks}
                  onChange={(e) => setVisitForm({ ...visitForm, remarks: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  placeholder="Inspection notes, lubrication, safety checks, replaced parts..."
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setVisitModalContract(null)}
                  className="px-3.5 py-2 border border-slate-300 rounded-xl font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingVisit}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {savingVisit ? 'Saving...' : 'Save Visit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable AMC Receipt */}
      {receiptContract && (
        <AmcReceiptModal
          contract={receiptContract}
          company={company}
          onClose={() => setReceiptContract(null)}
        />
      )}

      {/* Renew Confirmation */}
      <ConfirmModal
        open={Boolean(renewTarget)}
        title={`Renew ${renewTarget?.amcCode || 'AMC Contract'}?`}
        message={`This marks ${renewTarget?.amcCode} as Renewed and creates a new 1-year contract for ${renewTarget?.buildingName} starting the day after ${
          renewTarget ? formatDate(renewTarget.endDate) : ''
        } with a fresh maintenance visit schedule.`}
        confirmLabel="Renew for 1 Year"
        destructive={false}
        loading={renewing}
        onConfirm={() => void handleConfirmRenew()}
        onCancel={() => setRenewTarget(null)}
      />

      {/* Delete Confirmation */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.amcCode || 'AMC Contract'}?`}
        message={`Permanently remove the AMC contract for ${deleteTarget?.buildingName}? This action cannot be undone.`}
        confirmLabel="Delete Contract"
        destructive
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
