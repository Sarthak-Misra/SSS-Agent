import React, { useState } from 'react';
import {
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Database,
  Key,
  Globe,
  Sliders,
  Sparkles,
} from 'lucide-react';

export interface ConfigurationRequirement {
  key: string;
  label: string;
  description: string;
  type: 'string' | 'secret' | 'url' | 'number' | 'boolean' | 'select' | 'multiline' | 'json';
  required: boolean;
  sensitive: boolean;
  defaultValue?: any;
  source?: string;
  classification?: string;
  canMockSafely?: boolean;
  validation?: {
    type?: string;
    minLength?: number;
    pattern?: string;
    message?: string;
  };
}

export interface DynamicConfigurationSchema {
  requiresUserInput: boolean;
  totalDetected?: number;
  requiredCount?: number;
  optionalCount?: number;
  requirements: ConfigurationRequirement[];
  autoDetected?: ConfigurationRequirement[];
  mockableServices?: ConfigurationRequirement[];
}

interface DynamicConfigurationFormProps {
  schema: DynamicConfigurationSchema;
  projectName?: string;
  onSubmit: (values: Record<string, any>) => Promise<void>;
  onCancel: () => void;
  isSubmitting?: boolean;
}

export const DynamicConfigurationForm: React.FC<DynamicConfigurationFormProps> = ({
  schema,
  projectName = 'Repository',
  onSubmit,
  onCancel,
  isSubmitting = false,
}) => {
  // Form values state initialized with default values
  const [formValues, setFormValues] = useState<Record<string, any>>(() => {
    const initial: Record<string, any> = {};
    for (const req of schema.requirements || []) {
      if (req.defaultValue !== null && req.defaultValue !== undefined) {
        initial[req.key] = req.defaultValue;
      } else if (req.type === 'boolean') {
        initial[req.key] = false;
      } else {
        initial[req.key] = '';
      }
    }
    return initial;
  });

  // Reset form values, validation errors, and secrets visibility whenever schema or project changes
  React.useEffect(() => {
    const initial: Record<string, any> = {};
    for (const req of schema.requirements || []) {
      if (req.defaultValue !== null && req.defaultValue !== undefined) {
        initial[req.key] = req.defaultValue;
      } else if (req.type === 'boolean') {
        initial[req.key] = false;
      } else {
        initial[req.key] = '';
      }
    }
    setFormValues(initial);
    setValidationErrors({});
    setShowSecrets({});
  }, [schema, projectName]);

  // Track password visibility per secret field
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [showAutoDetected, setShowAutoDetected] = useState(false);

  const toggleSecretVisibility = (key: string) => {
    setShowSecrets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleInputChange = (key: string, value: any) => {
    setFormValues((prev) => ({ ...prev, [key]: value }));
    if (validationErrors[key]) {
      setValidationErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const validate = (): boolean => {
    const errors: Record<string, string> = {};

    for (const req of schema.requirements || []) {
      const val = formValues[req.key];
      const valStr = val !== undefined && val !== null ? String(val).trim() : '';

      if (req.required && (!valStr || valStr === '')) {
        errors[req.key] = `${req.label || req.key} is required.`;
        continue;
      }

      if (valStr) {
        if (req.type === 'url') {
          const urlPattern = /^(https?|mongodb(\+srv)?|postgres(ql)?|mysql|redis(s)?):\/\/[^\s$.?#].[^\s]*$/i;
          if (!urlPattern.test(valStr)) {
            errors[req.key] = 'Must be a valid URL starting with http://, https://, or database protocol (e.g. mongodb+srv://).';
          }
        } else if (req.type === 'number') {
          if (isNaN(Number(valStr))) {
            errors[req.key] = 'Must be a valid number.';
          }
        }
      }
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    await onSubmit(formValues);
  };

  const requiredReqs = (schema.requirements || []).filter((r) => r.required);
  const optionalReqs = (schema.requirements || []).filter((r) => !r.required);
  const autoResolved = schema.autoDetected || [];
  const mockable = schema.mockableServices || [];

  return (
    <div className="rounded-2xl border border-[#202B40] bg-[#0A0E1A] p-6 shadow-2xl space-y-6">
      {/* Header */}
      <div className="border-b border-[#202B40] pb-4">
        <div className="flex items-center gap-2.5 text-[#00D4FF]">
          <Sliders className="h-5 w-5" />
          <h2 className="text-lg font-bold text-[#F5F7FF]">
            Dynamic Repository Configuration Required
          </h2>
        </div>
        <p className="mt-1 text-xs text-[#94A3B8]">
          SSS Agent analyzed <strong className="text-[#F5F7FF]">{projectName}</strong> and identified configuration values required to execute the agent in an isolated sandbox.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Required Fields Section */}
        {requiredReqs.length > 0 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#FB4D6A]">
              <ShieldAlert className="h-4 w-4" />
              <span>Mandatory Execution Inputs ({requiredReqs.length})</span>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {requiredReqs.map((req) => (
                <div
                  key={req.key}
                  className="rounded-xl border border-[#202B40] bg-[#0F1626]/70 p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <label className="text-sm font-semibold text-[#F5F7FF]">
                          {req.label}
                        </label>
                        <span className="rounded bg-[#FB4D6A]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#FB4D6A] border border-[#FB4D6A]/20">
                          REQUIRED
                        </span>
                        {req.sensitive && (
                          <span className="rounded bg-[#F59E0B]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#F59E0B] border border-[#F59E0B]/20 inline-flex items-center gap-1">
                            <Lock className="h-2.5 w-2.5" />
                            SECRET
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-[#64748B] mt-0.5">
                        {req.key}
                      </div>
                    </div>

                    {req.source && (
                      <span className="text-[10px] text-[#00D4FF] bg-[#00D4FF]/10 px-2 py-0.5 rounded font-mono border border-[#00D4FF]/20">
                        {Array.isArray(req.source) ? req.source.join(', ') : req.source}
                      </span>
                    )}
                  </div>

                  {req.description && (
                    <p className="text-xs text-[#94A3B8] leading-relaxed">
                      {req.description}
                    </p>
                  )}

                  {/* Input Element based on type */}
                  <div className="relative mt-2">
                    {req.type === 'secret' ? (
                      <div className="relative">
                        <input
                          type={showSecrets[req.key] ? 'text' : 'password'}
                          value={formValues[req.key] || ''}
                          onChange={(e) => handleInputChange(req.key, e.target.value)}
                          placeholder={`Enter ${req.label}...`}
                          className={`w-full rounded-lg border bg-[#070A12] px-3.5 py-2.5 text-xs text-[#F5F7FF] placeholder-[#64748B] font-mono focus:outline-none transition-colors pr-10 ${
                            validationErrors[req.key]
                              ? 'border-[#FB4D6A] focus:border-[#FB4D6A]'
                              : 'border-[#202B40] focus:border-[#00D4FF]'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => toggleSecretVisibility(req.key)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F5F7FF] transition-colors"
                        >
                          {showSecrets[req.key] ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    ) : req.type === 'boolean' ? (
                      <label className="inline-flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(formValues[req.key])}
                          onChange={(e) => handleInputChange(req.key, e.target.checked)}
                          className="h-4 w-4 rounded border-[#202B40] bg-[#070A12] text-[#00D4FF] focus:ring-0"
                        />
                        <span className="text-xs text-[#F5F7FF]">Enable {req.label}</span>
                      </label>
                    ) : req.type === 'multiline' ? (
                      <textarea
                        rows={3}
                        value={formValues[req.key] || ''}
                        onChange={(e) => handleInputChange(req.key, e.target.value)}
                        placeholder={`Enter ${req.label}...`}
                        className="w-full rounded-lg border border-[#202B40] bg-[#070A12] px-3.5 py-2 text-xs text-[#F5F7FF] placeholder-[#64748B] font-mono focus:border-[#00D4FF] focus:outline-none"
                      />
                    ) : (
                      <input
                        type={req.type === 'number' ? 'number' : 'text'}
                        value={formValues[req.key] || ''}
                        onChange={(e) => handleInputChange(req.key, e.target.value)}
                        placeholder={`Enter ${req.label}...`}
                        className={`w-full rounded-lg border bg-[#070A12] px-3.5 py-2.5 text-xs text-[#F5F7FF] placeholder-[#64748B] font-mono focus:outline-none transition-colors ${
                          validationErrors[req.key]
                            ? 'border-[#FB4D6A] focus:border-[#FB4D6A]'
                            : 'border-[#202B40] focus:border-[#00D4FF]'
                        }`}
                      />
                    )}

                    {validationErrors[req.key] && (
                      <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#FB4D6A]">
                        <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" />
                        <span>{validationErrors[req.key]}</span>
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Optional Fields Section */}
        {optionalReqs.length > 0 && (
          <div className="space-y-4 pt-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
              <HelpCircle className="h-4 w-4" />
              <span>Optional Parameters ({optionalReqs.length})</span>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {optionalReqs.map((req) => (
                <div
                  key={req.key}
                  className="rounded-xl border border-[#202B40]/80 bg-[#0C111C]/60 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-semibold text-[#F5F7FF]">{req.label}</span>
                      <span className="ml-2 font-mono text-[10px] text-[#64748B]">{req.key}</span>
                    </div>
                    {req.defaultValue && (
                      <span className="text-[10px] text-[#34D399] bg-[#34D399]/10 px-2 py-0.5 rounded font-mono border border-[#34D399]/20">
                        Default: {String(req.defaultValue)}
                      </span>
                    )}
                  </div>
                  {req.description && (
                    <p className="text-[11px] text-[#94A3B8]">{req.description}</p>
                  )}
                  <input
                    type={req.sensitive ? 'password' : 'text'}
                    value={formValues[req.key] || ''}
                    onChange={(e) => handleInputChange(req.key, e.target.value)}
                    placeholder={req.defaultValue ? `Default: ${req.defaultValue}` : `Optional ${req.label}...`}
                    className="w-full rounded-lg border border-[#202B40] bg-[#070A12] px-3.5 py-2 text-xs text-[#F5F7FF] placeholder-[#64748B] font-mono focus:border-[#00D4FF] focus:outline-none"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Auto-Resolved & Mockable Info Accordion */}
        {(autoResolved.length > 0 || mockable.length > 0) && (
          <div className="rounded-xl border border-[#202B40]/60 bg-[#070A12]/50 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAutoDetected(!showAutoDetected)}
              className="w-full flex items-center justify-between px-4 py-3 text-xs text-[#94A3B8] hover:text-[#F5F7FF] transition-colors"
            >
              <div className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                <span>
                  Auto-Resolved & Mockable in Sandbox ({autoResolved.length + mockable.length})
                </span>
              </div>
              {showAutoDetected ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>

            {showAutoDetected && (
              <div className="border-t border-[#202B40] p-4 space-y-2 bg-[#090D18] text-xs">
                <p className="text-[11px] text-[#64748B] mb-2">
                  The following requirements are automatically provisioned or simulated in the sandbox and do not require manual input:
                </p>
                <div className="flex flex-wrap gap-2">
                  {autoResolved.map((ar) => (
                    <span
                      key={ar.key}
                      className="rounded bg-[#34D399]/10 px-2.5 py-1 text-[11px] font-mono text-[#34D399] border border-[#34D399]/20"
                    >
                      ✓ {ar.key} (Sandbox default)
                    </span>
                  ))}
                  {mockable.map((m) => (
                    <span
                      key={m.key}
                      className="rounded bg-[#00D4FF]/10 px-2.5 py-1 text-[11px] font-mono text-[#00D4FF] border border-[#00D4FF]/20"
                    >
                      ⚡ {m.key} (Virtual Sandbox Interceptor)
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#202B40]">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="px-4 py-2 text-xs font-semibold text-[#94A3B8] hover:text-[#F5F7FF] transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-5 py-2.5 rounded-xl bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] text-xs font-bold shadow-lg shadow-[#00D4FF]/20 inline-flex items-center gap-2 transition-all disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <span className="h-3.5 w-3.5 border-2 border-[#070A12] border-t-transparent rounded-full animate-spin" />
                <span>Injecting & Initializing Sandbox...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>Save & Continue to Sandbox Execution →</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

export default DynamicConfigurationForm;
