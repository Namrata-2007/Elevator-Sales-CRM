import React, { useEffect, useState } from 'react';
import {
  Printer,
  X,
  Building2,
  CheckCircle2,
  Clock,
  Mail,
  Phone,
  MapPin,
  FileText,
  Calendar,
} from 'lucide-react';
import { ClientProject, CompanySettings } from '../../types/crm.ts';
import { api, formatDateTime, formatCurrency } from '../../lib/api.ts';

interface ProjectReceiptProps {
  project: ClientProject;
  company?: CompanySettings | null;
  onClose?: () => void;
  embedded?: boolean;
}

const STATUS_BADGE_MAP: Record<string, { bg: string; text: string; border: string; label: string }> = {
  Submitted: {
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
    label: 'Submitted',
  },
  'In Progress': {
    bg: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-200',
    label: 'In Progress',
  },
  Completed: {
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
    label: 'Completed',
  },
};

export const ProjectReceipt: React.FC<ProjectReceiptProps> = ({
  project,
  company: companyProp,
  onClose,
  embedded = false,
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

  const statusMeta = STATUS_BADGE_MAP[project.status] || STATUS_BADGE_MAP.Submitted;

  const content = (
    <div className="printable-receipt bg-white text-slate-900 rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Toolbar (hidden when printing) */}
      <div className="no-print flex items-center justify-between gap-3 px-6 py-3.5 bg-slate-50 border-b border-slate-200">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <FileText className="w-4 h-4 text-blue-600" />
          Official Project Acknowledgment Receipt
          <span className="text-xs font-mono text-slate-500">({project.receiptId})</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Download Receipt
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition cursor-pointer"
              aria-label="Close receipt"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Printable Official Receipt Body */}
      <div className="p-8 space-y-6">
        {/* Company Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b-2 border-slate-900">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  {company?.companyName || 'Skyward Elevators Pvt. Ltd.'}
                </h1>
                {company?.tagline && (
                  <p className="text-xs text-slate-500">{company.tagline}</p>
                )}
              </div>
            </div>
            <div className="pt-2 text-xs text-slate-600 space-y-0.5">
              {company?.address && (
                <p className="flex items-center gap-1.5">
                  <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                  {company.address}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                {company?.contactPhone && (
                  <span className="flex items-center gap-1.5">
                    <Phone className="w-3 h-3 text-slate-400" />
                    {company.contactPhone}
                  </span>
                )}
                {company?.contactEmail && (
                  <span className="flex items-center gap-1.5">
                    <Mail className="w-3 h-3 text-slate-400" />
                    {company.contactEmail}
                  </span>
                )}
              </div>
              {company?.taxId && (
                <p className="text-slate-500 font-mono">
                  {company.taxId}
                  {company.taxId.includes('27') ? ' (State Code: 27 — Maharashtra)' : ''}
                </p>
              )}
            </div>
          </div>

          <div className="sm:text-right space-y-1.5 shrink-0">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">
              Project Receipt
            </div>
            <div className="text-2xl font-mono font-bold text-slate-900">
              {project.receiptId}
            </div>
            <div className="text-xs text-slate-500 flex sm:justify-end items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              Submitted: {formatDateTime(project.createdAt)}
            </div>
            <div className="pt-1">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold ${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`}
              >
                {project.status === 'Completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <Clock className="w-3.5 h-3.5" />
                )}
                Status: {statusMeta.label}
              </span>
            </div>
          </div>
        </div>

        {/* Client & Project Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-lg border border-slate-200 p-4 bg-slate-50/50 space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Client Details
            </h2>
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-slate-900">{project.clientName}</p>
              {project.companyName && (
                <p className="text-slate-700">{project.companyName}</p>
              )}
              <p className="text-slate-600 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-slate-400" />
                {project.clientEmail}
              </p>
              <p className="text-slate-600 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-slate-400" />
                {project.clientPhone}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 bg-slate-50/50 space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Project Site Information
            </h2>
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-slate-900">{project.projectName}</p>
              <p className="text-slate-600 flex items-start gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                {project.projectLocation}
              </p>
              <p className="text-slate-600">
                Building Type:{' '}
                <span className="font-medium text-slate-800">{project.buildingType}</span>
              </p>
              <p className="text-slate-600">
                Floors / Stops:{' '}
                <span className="font-medium text-slate-800">
                  {project.numberOfFloors} Floors
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Elevator Technical Specifications Table */}
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
            Elevator Technical Specifications
          </h2>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm border-collapse">
              <tbody>
                {[
                  ['Elevator Type', project.liftType, 'Quantity', `${project.liftQuantity} Unit(s)`],
                  ['Rated Capacity', project.ratedCapacity, 'Rated Speed', project.ratedSpeed || '1.0 m/s'],
                  [
                    'Machine Room',
                    project.machineRoom || 'Machine Room Less (MRL)',
                    'Door Type',
                    project.doorType || 'Automatic Center Opening',
                  ],
                  [
                    'Interior Finish',
                    project.interiorFinish || 'Hairline Stainless Steel (SS 304)',
                    'Estimated Budget',
                    project.estimatedBudget
                      ? formatCurrency(project.estimatedBudget, company?.currency || 'INR')
                      : 'To be quoted',
                  ],
                  [
                    'Shaft Dimensions',
                    project.shaftDimensions || 'To be measured during site visit',
                    'Pit / Overhead',
                    project.pitDepth || project.overheadClearance
                      ? `Pit: ${project.pitDepth || 'TBD'} / OH: ${project.overheadClearance || 'TBD'}`
                      : 'Standard civil specs',
                  ],
                ].map(([k1, v1, k2, v2], idx) => (
                  <tr
                    key={idx}
                    className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}
                  >
                    <td className="px-4 py-2.5 text-xs font-semibold text-slate-500 border-b border-r border-slate-200 w-1/5">
                      {k1}
                    </td>
                    <td className="px-4 py-2.5 text-slate-900 font-medium border-b border-r border-slate-200 w-[30%]">
                      {v1}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-slate-500 border-b border-r border-slate-200 w-1/5">
                      {k2}
                    </td>
                    <td className="px-4 py-2.5 text-slate-900 font-medium border-b border-slate-200 w-[30%]">
                      {v2}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Special Requirements */}
        {project.specialRequirements && (
          <div className="rounded-lg border border-slate-200 p-4 bg-white">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Special Requirements & Notes
            </h2>
            <p className="text-sm text-slate-700 whitespace-pre-line">
              {project.specialRequirements}
            </p>
          </div>
        )}

        {/* Completion & Email Confirmation Status */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div className="rounded-lg border border-slate-200 p-3.5 text-xs space-y-1">
            <div className="font-semibold text-slate-700 uppercase tracking-wide">
              Email Notifications
            </div>
            <p className="text-slate-600">
              Confirmation Email:{' '}
              <span className={project.confirmationEmailSent ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                {project.confirmationEmailSent
                  ? `Sent (${formatDateTime(project.confirmationEmailSentAt)})`
                  : 'Pending SMTP configuration'}
              </span>
            </p>
            {project.status === 'Completed' && (
              <p className="text-slate-600">
                Completion Email:{' '}
                <span className={project.completionEmailSent ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                  {project.completionEmailSent
                    ? `Sent (${formatDateTime(project.completionEmailSentAt)})`
                    : 'Pending SMTP configuration'}
                </span>
              </p>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 p-3.5 text-xs space-y-1">
            <div className="font-semibold text-slate-700 uppercase tracking-wide">
              Project Milestone Status
            </div>
            <p className="text-slate-600">
              Current Stage:{' '}
              <span className="font-semibold text-slate-900">{project.status}</span>
            </p>
            {project.completedAt && (
              <p className="text-emerald-700">
                Completed on {formatDateTime(project.completedAt)}
                {project.completedByName ? ` by ${project.completedByName}` : ''}
              </p>
            )}
          </div>
        </div>

        {/* Footer Acknowledgement */}
        <div className="pt-6 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-4 text-xs text-slate-500">
          <div className="max-w-md leading-relaxed">
            This is a system-generated acknowledgment receipt confirming submission of your elevator project specifications. Please retain Receipt ID <strong className="text-slate-700">{project.receiptId}</strong> for all future correspondence.
          </div>
          <div className="sm:text-right">
            <div className="h-8 border-b border-slate-300 w-44 sm:ml-auto mb-1" />
            <div className="font-semibold text-slate-700">Authorized Representative</div>
            <div>{company?.companyName || 'Skyward Elevators Pvt. Ltd.'}</div>
          </div>
        </div>
      </div>
    </div>
  );

  if (embedded) return content;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-4xl my-6">{content}</div>
    </div>
  );
};
