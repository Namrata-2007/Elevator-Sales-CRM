import React, { useEffect, useState } from 'react';
import {
  Printer,
  X,
  Building2,
  ShieldCheck,
  Calendar,
  MapPin,
  Mail,
  Phone,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { AmcContract, CompanySettings } from '../../types/crm.ts';
import { api, formatCurrency, formatDate, formatDateTime } from '../../lib/api.ts';
import { formatTime12hLabel } from '../../lib/dateTime.ts';

interface AmcReceiptModalProps {
  contract: AmcContract;
  company?: CompanySettings | null;
  onClose: () => void;
}

export const AmcReceiptModal: React.FC<AmcReceiptModalProps> = ({
  contract,
  company: companyProp,
  onClose,
}) => {
  const [company, setCompany] = useState<CompanySettings | null>(companyProp || null);

  useEffect(() => {
    if (companyProp) {
      setCompany(companyProp);
      return;
    }
    api
      .getPublicCompany()
      .then((res) => setCompany(res))
      .catch(() => {
        setCompany({
          companyName: 'Skyward Elevators Pvt. Ltd.',
          tagline: 'Elevating Safety, Engineering & Performance',
          address: 'Unit 402, Skyward Commercial Hub, Baner Road, Baner, Pune - 411045, Maharashtra',
          contactEmail: 'sales@skywardelevators.in',
          contactPhone: '+91 20 6720 4500',
          taxId: 'GSTIN: 27AABCS1234F1Z5',
          currency: 'INR',
        });
      });
  }, [companyProp]);

  const handlePrint = () => {
    document.body.classList.add('printing-receipt');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-receipt');
    }, 300);
  };

  const completedVisits = contract.scheduledServices.filter((v) => v.status === 'Completed').length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="max-w-3xl w-full my-6">
        <div className="printable-receipt bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
          {/* Toolbar (hidden when printing) */}
          <div className="no-print flex items-center justify-between gap-3 px-6 py-3.5 bg-slate-50 border-b border-slate-200">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <ShieldCheck className="w-4 h-4 text-blue-600" />
              AMC Certificate & Receipt
              <span className="text-xs font-mono text-slate-500">({contract.amcCode})</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print AMC Receipt
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close AMC receipt"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            {/* Brand Header */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Building2 className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                    {company?.companyName || 'Skyward Elevators Pvt. Ltd.'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {company?.tagline || 'Elevating Safety, Engineering & Performance'}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                    {company?.address && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> {company.address}
                      </span>
                    )}
                    {company?.contactEmail && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="w-3 h-3" /> {company.contactEmail}
                      </span>
                    )}
                    {company?.contactPhone && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3" /> {company.contactPhone}
                      </span>
                    )}
                  </div>
                  {company?.taxId && (
                    <div className="text-[11px] font-mono text-slate-600 mt-1">
                      {company.taxId}
                      {company.taxId.includes('27') ? ' (State Code: 27 — Maharashtra)' : ''}
                    </div>
                  )}
                </div>
              </div>

              <div className="sm:text-right shrink-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600">
                  Annual Maintenance Contract
                </div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {contract.amcCode}
                </div>
                <div className="mt-1.5 flex sm:justify-end gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-semibold">
                    {contract.contractType}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold">
                    {contract.status}
                  </span>
                </div>
              </div>
            </div>

            {/* Client & Validity Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Client & Site Details
                </div>
                <div className="text-sm font-bold text-slate-900">{contract.buildingName}</div>
                <div className="text-slate-700 font-medium">{contract.clientName}</div>
                <div className="text-slate-600">{contract.siteAddress}</div>
                <div className="pt-1.5 text-slate-600">
                  Contact: <strong className="text-slate-800">{contract.contactPerson}</strong>
                </div>
                <div className="text-slate-600">
                  {contract.phone} · {contract.email}
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Contract Coverage & Specs
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Validity Period</span>
                  <span className="font-semibold text-slate-900 inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-blue-600" />
                    {formatDate(contract.startDate)} – {formatDate(contract.endDate)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Service Frequency</span>
                  <span className="font-semibold text-slate-900">
                    {contract.serviceFrequency} ({contract.scheduledServices.length} visits)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Elevator Units</span>
                  <span className="font-semibold text-slate-900">
                    {contract.elevatorDetails.units}× {contract.elevatorDetails.elevatorType}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Floors / Capacity</span>
                  <span className="font-semibold text-slate-900">
                    {contract.elevatorDetails.floors} Floors · {contract.elevatorDetails.capacity}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Visits Completed</span>
                  <span className="font-semibold text-emerald-700">
                    {completedVisits} / {contract.scheduledServices.length}
                  </span>
                </div>
              </div>
            </div>

            {/* Financial Summary */}
            <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
              <div className="bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between font-semibold">
                <span>AMC Fee Breakdown</span>
                <span>Payment Status: {contract.paymentStatus}</span>
              </div>
              <div className="p-4 space-y-2">
                <div className="flex justify-between text-slate-700">
                  <span>
                    Annual {contract.contractType} Maintenance Fee ({contract.elevatorDetails.units}{' '}
                    unit{contract.elevatorDetails.units > 1 ? 's' : ''})
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatCurrency(contract.annualValue)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>GST (Maharashtra — Place of Supply: Pune)</span>
                  <span className="font-medium tabular-nums">
                    {formatCurrency(contract.gstAmount)}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex justify-between text-sm font-bold text-slate-900">
                  <span>Total Contract Value</span>
                  <span className="tabular-nums">{formatCurrency(contract.totalAmount)}</span>
                </div>
              </div>
            </div>

            {/* Scheduled Service Calendar */}
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Preventive Maintenance Schedule
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 text-[11px]">
                {contract.scheduledServices.map((visit, idx) => (
                  <div
                    key={`${visit.visitDate}-${idx}`}
                    className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-1 ${
                      visit.status === 'Completed'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : visit.status === 'Missed'
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div>
                      <div className="font-medium tabular-nums">{formatDate(visit.visitDate)}</div>
                      <div className="text-[10px] font-mono opacity-80">
                        {formatTime12hLabel(visit.visitTime, contract.defaultServiceTime || '10:00 AM')} IST
                      </div>
                    </div>
                    {visit.status === 'Completed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Terms Footer */}
            <div className="pt-4 border-t border-slate-200 text-[11px] text-slate-500 leading-relaxed space-y-1">
              <p>
                <strong className="text-slate-700">Coverage Scope:</strong>{' '}
                {contract.contractType === 'Comprehensive'
                  ? 'Comprehensive AMC includes scheduled preventive maintenance, breakdown attendance, labor, and replacement of covered spare parts.'
                  : 'Non-Comprehensive AMC includes scheduled preventive maintenance inspections, lubrication, adjustments, and labor. Replacement spare parts are billed separately upon approval.'}
              </p>
              <p>
                This is a system-generated AMC Certificate & Payment Receipt. Please quote{' '}
                <strong className="font-mono text-slate-700">{contract.amcCode}</strong> for all
                service calls or renewal requests.
              </p>
              <p className="font-mono text-[10px] text-slate-400 pt-1">
                Created: {formatDateTime(contract.createdAt)} · Last Updated:{' '}
                {formatDateTime(contract.updatedAt || contract.createdAt)}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
