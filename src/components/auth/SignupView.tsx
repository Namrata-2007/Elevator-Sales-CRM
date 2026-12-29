import React, { useMemo, useState } from 'react';
import {
  Building2,
  User as UserIcon,
  Mail,
  Phone,
  Briefcase,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Shield,
  ArrowRight,
  ArrowLeft,
  Check,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';

interface SignupViewProps {
  onBackToLogin: (prefillEmail?: string) => void;
}

const DESIGNATION_OPTIONS = [
  {
    value: 'Sales Executive (Employee)',
    label: 'Sales Executive (Employee)',
    hint: 'Internal CRM leads, visits & quotations',
  },
  {
    value: 'Company Employee',
    label: 'Company Employee',
    hint: 'Internal CRM leads & client project tracking',
  },
  {
    value: 'Field Sales Representative',
    label: 'Field Sales Representative',
    hint: 'Site visits, leads & follow-ups',
  },
  {
    value: 'Business Development Executive',
    label: 'Business Development Executive',
    hint: 'Pipeline & enquiry tracking',
  },
  {
    value: 'Builder / Client / Customer',
    label: 'Builder / Client / Customer',
    hint: 'Isolated Client Portal & printable receipts',
  },
];

export const SignupView: React.FC<SignupViewProps> = ({ onBackToLogin }) => {
  const { register, isAuthenticating, clearAuthError } = useAuth();
  const { showToast } = useToast();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [designation, setDesignation] = useState('Sales Executive (Employee)');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [createdSuccess, setCreatedSuccess] = useState<string | null>(null);

  const passwordChecks = useMemo(() => {
    return {
      minLength: password.length >= 8,
      uppercase: /[A-Z]/.test(password),
      lowercase: /[a-z]/.test(password),
      number: /[0-9]/.test(password),
    };
  }, [password]);

  const strengthScore = Object.values(passwordChecks).filter(Boolean).length;
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;

  const validate = (): boolean => {
    const errors: Record<string, string> = {};
    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();
    const phoneDigits = phone.replace(/\D/g, '');

    if (trimmedName.length < 2) {
      errors.name = 'Full name must be at least 2 characters.';
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = 'Please enter a valid email address.';
    }
    if (!phone.trim() || phoneDigits.length < 7 || phoneDigits.length > 15) {
      errors.phone = 'Please enter a valid phone number (7 to 15 digits).';
    }
    if (!passwordChecks.minLength || !passwordChecks.uppercase || !passwordChecks.lowercase || !passwordChecks.number) {
      errors.password = 'Password must be 8+ characters with uppercase, lowercase, and a number.';
    }
    if (!confirmPassword) {
      errors.confirmPassword = 'Please confirm your password.';
    } else if (password !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormError(Object.values(errors)[0]);
      return false;
    }
    return true;
  };

  const handleClearFieldError = (field: string) => {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
    if (formError) setFormError(null);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting || isAuthenticating) return;

    setFormError(null);
    clearAuthError();

    if (!validate()) return;

    setSubmitting(true);
    try {
      const res = await register({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        password,
        confirmPassword,
        designation,
        rememberMe,
      });
      setCreatedSuccess(res.message || 'Account created successfully! Entering your workspace...');
      showToast('Account created successfully! Welcome to Skyward Elevators CRM.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Unable to create your account. Please try again.';
      setFormError(msg);
      if (msg.toLowerCase().includes('already exists')) {
        setFieldErrors((prev) => ({ ...prev, email: msg }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isBusy = submitting || isAuthenticating;

  const strengthLabel =
    strengthScore <= 1 ? 'Weak' : strengthScore === 2 ? 'Fair' : strengthScore === 3 ? 'Good' : 'Strong';
  const strengthColor =
    strengthScore <= 1
      ? 'bg-rose-500'
      : strengthScore === 2
      ? 'bg-amber-500'
      : strengthScore === 3
      ? 'bg-blue-500'
      : 'bg-emerald-500';

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 font-sans">
      <div className="max-w-lg w-full">
        <div className="bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden">
          {/* Header */}
          <div className="p-6 text-center bg-slate-50 border-b border-slate-200">
            <div className="w-12 h-12 mx-auto rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-sm mb-3">
              <Building2 className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Create Your CRM Account
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Skyward Elevators Enterprise Portal · Pune, Maharashtra
            </p>
          </div>

          <div className="p-6 sm:p-7 space-y-5">
            {createdSuccess && (
              <div
                role="status"
                className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-xs text-emerald-900"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="font-semibold">Account Created</div>
                  <div>{createdSuccess}</div>
                </div>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                aria-live="assertive"
                className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-900"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="flex-1 space-y-1">
                  <div className="font-semibold text-rose-950">Could not create account</div>
                  <div className="text-rose-800 leading-relaxed break-words">{formError}</div>
                  {formError.toLowerCase().includes('already exists') && (
                    <button
                      type="button"
                      onClick={() => onBackToLogin(email.trim())}
                      className="text-xs font-semibold text-rose-950 underline hover:text-blue-700 cursor-pointer"
                    >
                      Sign in with this email instead
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setFormError(null)}
                  className="text-rose-400 hover:text-rose-700 p-0.5"
                  aria-label="Dismiss error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="signup-name" className="block font-semibold text-slate-700 mb-1.5">
                    Full Name <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="signup-name"
                      type="text"
                      autoComplete="name"
                      autoFocus
                      required
                      disabled={isBusy}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        handleClearFieldError('name');
                      }}
                      placeholder="Rohan Kulkarni"
                      className={`w-full pl-9 pr-3 py-2.5 border rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs sm:text-sm text-slate-900 bg-white disabled:bg-slate-50 ${
                        fieldErrors.name ? 'border-rose-400' : 'border-slate-300'
                      }`}
                    />
                  </div>
                  {fieldErrors.name && (
                    <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.name}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="signup-phone" className="block font-semibold text-slate-700 mb-1.5">
                    Phone Number <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="signup-phone"
                      type="tel"
                      autoComplete="tel"
                      required
                      disabled={isBusy}
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        handleClearFieldError('phone');
                      }}
                      placeholder="+91 98765 43210"
                      className={`w-full pl-9 pr-3 py-2.5 border rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs sm:text-sm text-slate-900 bg-white disabled:bg-slate-50 ${
                        fieldErrors.phone ? 'border-rose-400' : 'border-slate-300'
                      }`}
                    />
                  </div>
                  {fieldErrors.phone && (
                    <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.phone}</p>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="signup-email" className="block font-semibold text-slate-700 mb-1.5">
                  Email Address <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    required
                    disabled={isBusy}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      handleClearFieldError('email');
                    }}
                    placeholder="rohan@company.com"
                    className={`w-full pl-9 pr-3 py-2.5 border rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs sm:text-sm text-slate-900 bg-white disabled:bg-slate-50 ${
                      fieldErrors.email ? 'border-rose-400' : 'border-slate-300'
                    }`}
                  />
                </div>
                {fieldErrors.email && (
                  <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.email}</p>
                )}
              </div>

              <div>
                <label htmlFor="signup-designation" className="block font-semibold text-slate-700 mb-1.5">
                  Job Role / Designation
                </label>
                <div className="relative">
                  <Briefcase className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="signup-designation"
                    disabled={isBusy}
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs sm:text-sm text-slate-900 bg-white disabled:bg-slate-50"
                  >
                    {DESIGNATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {DESIGNATION_OPTIONS.find((o) => o.value === designation)?.hint}. Elevated roles (Manager/Admin) are assigned only by an administrator.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="signup-password" className="block font-semibold text-slate-700 mb-1.5">
                    Password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="signup-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      disabled={isBusy}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        handleClearFieldError('password');
                      }}
                      placeholder="Create a password"
                      className={`w-full pl-9 pr-10 py-2.5 border rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs sm:text-sm text-slate-900 bg-white disabled:bg-slate-50 ${
                        fieldErrors.password ? 'border-rose-400' : 'border-slate-300'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="signup-confirm-password" className="block font-semibold text-slate-700 mb-1.5">
                    Confirm Password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="signup-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      disabled={isBusy}
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        handleClearFieldError('confirmPassword');
                      }}
                      placeholder="Re-enter password"
                      className={`w-full pl-9 pr-10 py-2.5 border rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs sm:text-sm text-slate-900 bg-white disabled:bg-slate-50 ${
                        fieldErrors.confirmPassword
                          ? 'border-rose-400'
                          : passwordsMatch
                          ? 'border-emerald-400'
                          : 'border-slate-300'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {fieldErrors.confirmPassword && (
                    <p className="text-[11px] text-rose-600 mt-1">{fieldErrors.confirmPassword}</p>
                  )}
                  {!fieldErrors.confirmPassword && passwordsMatch && (
                    <p className="text-[11px] text-emerald-600 mt-1 flex items-center gap-1">
                      <Check className="w-3 h-3" /> Passwords match
                    </p>
                  )}
                </div>
              </div>

              {/* Password strength & requirements */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-600">Password strength</span>
                  <span className="font-semibold text-slate-700">
                    {password.length > 0 ? strengthLabel : 'Required'}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className={`h-1.5 rounded-full transition-colors ${
                        password.length > 0 && idx < strengthScore ? strengthColor : 'bg-slate-200'
                      }`}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 text-[11px]">
                  <div className={`flex items-center gap-1.5 ${passwordChecks.minLength ? 'text-emerald-700' : 'text-slate-500'}`}>
                    <Check className={`w-3 h-3 ${passwordChecks.minLength ? 'opacity-100' : 'opacity-30'}`} />
                    <span>At least 8 characters</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${passwordChecks.uppercase ? 'text-emerald-700' : 'text-slate-500'}`}>
                    <Check className={`w-3 h-3 ${passwordChecks.uppercase ? 'opacity-100' : 'opacity-30'}`} />
                    <span>One uppercase letter</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${passwordChecks.lowercase ? 'text-emerald-700' : 'text-slate-500'}`}>
                    <Check className={`w-3 h-3 ${passwordChecks.lowercase ? 'opacity-100' : 'opacity-30'}`} />
                    <span>One lowercase letter</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${passwordChecks.number ? 'text-emerald-700' : 'text-slate-500'}`}>
                    <Check className={`w-3 h-3 ${passwordChecks.number ? 'opacity-100' : 'opacity-30'}`} />
                    <span>One number (0–9)</span>
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  disabled={isBusy}
                  className="w-4 h-4 text-blue-600 rounded border-slate-300 cursor-pointer focus:ring-blue-600"
                />
                <span className="text-slate-600 text-xs font-medium">Keep me signed in on this device</span>
              </label>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold rounded-xl text-xs sm:text-sm shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Creating Account...</span>
                  </>
                ) : (
                  <>
                    <span>Create Account</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 text-center">
              <button
                type="button"
                onClick={() => onBackToLogin()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Already have an account? Sign In</span>
              </button>
            </div>
          </div>

          {/* Security footer */}
          <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex items-start gap-2">
            <Shield className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
            <p>
              Passwords are encrypted with salted scrypt hashing before storage. Public accounts start with standard non-privileged access.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
