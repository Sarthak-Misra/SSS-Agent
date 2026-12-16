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
  Sliders,
  Sparkles,
  Plus,
  Trash2,
} from 'lucide-react';

export interface ConfigurationRequirement {
  key: string;
  label: string;
  description: string;
  type: 'string' | 'secret' | 'url' | 'number' | 'boolean' | 'select' | 'multiline' | 'json';
  required: boolean;
  sensitive: boolean;
  defaultValue?: any;
  currentValue?: any;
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
  customEnv?: Record<string, string>;
}

export interface CustomEnvRow {
  id: string;
  key: string;
  value: string;
  sensitive: boolean;
  showValue: boolean;
}

export interface DynamicConfigSubmitMeta {
  customEnv: Record<string, string>;
  removedKeys: string[];
}

interface DynamicConfigurationFormProps {
  schema: DynamicConfigurationSchema;
  projectName?: string;
  savedEnvironment?: Record<string, any>;
  submitLabel?: string;
  submittingLabel?: string;
  onSaveOnly?: (values: Record<string, any>, meta?: DynamicConfigSubmitMeta) => Promise<void>;
  onSubmit: (values: Record<string, any>, meta?: DynamicConfigSubmitMeta) => Promise<void>;
  onCancel: () => void;
  isSubmitting?: boolean;
}

function buildInitialFormValues(
  schema: DynamicConfigurationSchema,
  savedEnvironment?: Record<string, any>
): Record<string, any> {
  const initial: Record<string, any> = {};
  const saved = savedEnvironment || {};
  for (const req of schema.requirements || []) {
    if (saved[req.key] !== undefined && saved[req.key] !== null) {
      initial[req.key] = saved[req.key];
    } else if (req.currentValue !== undefined && req.currentValue !== null) {
      initial[req.key] = req.currentValue;
    } else if (req.defaultValue !== null && req.defaultValue !== undefined) {
      initial[req.key] = req.defaultValue;
    } else if (req.type === 'boolean') {
      initial[req.key] = false;
    } else {
      initial[req.key] = '';
    }
  }
  return initial;
}

function buildInitialCustomRows(
  schema: DynamicConfigurationSchema,
  savedEnvironment?: Record<string, any>
): CustomEnvRow[] {
  const requirementKeys = new Set((schema.requirements || []).map((r) => r.key));
  const combinedSaved: Record<string, any> = {
    ...(schema.customEnv || {}),
    ...(savedEnvironment || {}),
  };

  const rows: CustomEnvRow[] = [];
  for (const [k, v] of Object.entries(combinedSaved)) {
    if (!requirementKeys.has(k) && v !== undefined && v !== null) {
      const isSecret = /(key|secret|token|password|auth|private|cert|credential|bearer)/i.test(k);
      rows.push({
        id: `custom_${k}_${Math.random().toString(36).slice(2, 7)}`,
        key: k,
        value: String(v),
        sensitive: isSecret,
        showValue: !isSecret,
      });
    }
  }
  return rows;
}

export const DynamicConfigurationForm: React.FC<DynamicConfigurationFormProps> = ({
  schema,
  projectName = 'Repository',
  savedEnvironment,
  submitLabel = 'Save to Database & Start Testing →',
  submittingLabel = 'Saving Env & Starting S3 Testing...',
  onSaveOnly,
  onSubmit,
  onCancel,
  isSubmitting = false,
}) => {
  const [formValues, setFormValues] = useState<Record<string, any>>(() =>
    buildInitialFormValues(schema, savedEnvironment)
  );
  const [customRows, setCustomRows] = useState<CustomEnvRow[]>(() =>
    buildInitialCustomRows(schema, savedEnvironment)
  );
  const [initialSavedCustomKeys, setInitialSavedCustomKeys] = useState<string[]>(() =>
    buildInitialCustomRows(schema, savedEnvironment).map((r) => r.key)
  );

  // Track password visibility per secret field
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [customRowErrors, setCustomRowErrors] = useState<Record<string, string>>({});
  const [showAutoDetected, setShowAutoDetected] = useState(false);
  const [isSavingOnly, setIsSavingOnly] = useState(false);
  const [saveSuccessNotice, setSaveSuccessNotice] = useState<string | null>(null);

  const savedEnvJson = JSON.stringify(savedEnvironment || {});

  // Reset form values, custom rows, validation errors, and secrets visibility whenever schema/project/savedEnv changes
  React.useEffect(() => {
    const parsedSaved = JSON.parse(savedEnvJson);
    setFormValues(buildInitialFormValues(schema, parsedSaved));
    const initRows = buildInitialCustomRows(schema, parsedSaved);
    setCustomRows(initRows);
    setInitialSavedCustomKeys(initRows.map((r) => r.key));
    setValidationErrors({});
    setCustomRowErrors({});
    setShowSecrets({});
  }, [schema, projectName, savedEnvJson]);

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

  const handleAddCustomRow = (presetKey = '', presetValue = '') => {
    const isSecret = presetKey
      ? /(key|secret|token|password|auth|private|cert|credential|bearer)/i.test(presetKey)
      : false;
    setCustomRows((prev) => {
      if (presetKey && prev.some((r) => r.key.trim() === presetKey)) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          key: presetKey,
          value: presetValue,
          sensitive: isSecret,
          showValue: !isSecret,
        },
      ];
    });
  };

  const handleUpdateCustomRow = (id: string, patch: Partial<CustomEnvRow>) => {
    setCustomRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    if (customRowErrors[id]) {
      setCustomRowErrors((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const handleRemoveCustomRow = (id: string) => {
    setCustomRows((prev) => prev.filter((row) => row.id !== id));
    setCustomRowErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const validate = (): boolean => {
    const errors: Record<string, string> = {};
    const rowErrors: Record<string, string> = {};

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
          const defaultIsNonNumeric =
            req.defaultValue !== null && req.defaultValue !== undefined && isNaN(Number(req.defaultValue));
          if (!defaultIsNonNumeric && isNaN(Number(valStr))) {
            errors[req.key] = 'Must be a valid number.';
          }
        }
      }
    }

    const reqKeys = new Set((schema.requirements || []).map((r) => r.key));
    const seenCustomKeys = new Set<string>();

    for (const row of customRows) {
      const cleanKey = row.key.trim();
      const cleanVal = row.value.trim();

      if (!cleanKey && !cleanVal) continue;

      if (!cleanKey) {
        rowErrors[row.id] = 'Environment variable name is required.';
        continue;
      }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cleanKey)) {
        rowErrors[row.id] = 'Use letters, numbers, and underscores only (cannot start with a number).';
        continue;
      }
      if (reqKeys.has(cleanKey) || seenCustomKeys.has(cleanKey)) {
        rowErrors[row.id] = `Duplicate variable "${cleanKey}".`;
        continue;
      }
      if (!cleanVal) {
        rowErrors[row.id] = `Provide a value for ${cleanKey} or remove this row.`;
        continue;
      }
      seenCustomKeys.add(cleanKey);
    }

    setValidationErrors(errors);
    setCustomRowErrors(rowErrors);
    return Object.keys(errors).length === 0 && Object.keys(rowErrors).length === 0;
  };

  const collectSubmissionPayload = () => {
    const mergedValues: Record<string, any> = { ...formValues };
    const customEnv: Record<string, string> = {};
    const activeCustomKeys = new Set<string>();

    for (const row of customRows) {
      const cleanKey = row.key.trim();
      const cleanVal = row.value.trim();
      if (cleanKey && cleanVal) {
        mergedValues[cleanKey] = cleanVal;
        customEnv[cleanKey] = cleanVal;
        activeCustomKeys.add(cleanKey);
      }
    }

    const removedKeys = initialSavedCustomKeys.filter((k) => !activeCustomKeys.has(k));
    return { mergedValues, customEnv, removedKeys };
  };

  const handleSaveOnlyClick = async () => {
    if (!onSaveOnly) return;
    setSaveSuccessNotice(null);
    if (!validate()) return;
    const { mergedValues, customEnv, removedKeys } = collectSubmissionPayload();
    setIsSavingOnly(true);
    try {
      await onSaveOnly(mergedValues, { customEnv, removedKeys });
      setInitialSavedCustomKeys(Object.keys(customEnv));
      setSaveSuccessNotice('Environment credentials saved to database!');
    } finally {
      setIsSavingOnly(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveSuccessNotice(null);
    if (!validate()) return;

    const { mergedValues, customEnv, removedKeys } = collectSubmissionPayload();
    await onSubmit(mergedValues, { customEnv, removedKeys });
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
            Environment Configuration for Testing
          </h2>
        </div>
        <p className="mt-1 text-xs text-[#94A3B8]">
          S3 Agent inspected <strong className="text-[#F5F7FF]">{projectName}</strong>. Supply the required environment fields below and add any extra custom env variables if needed. Values are saved to the database before S3 Agent starts testing.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* No detected required/optional fields notice */}
        {requiredReqs.length === 0 && optionalReqs.length === 0 && (
          <div className="rounded-xl border border-[#34D399]/25 bg-[#34D399]/5 p-4 flex items-start gap-3">
            <CheckCircle2 className="h-4 w-4 text-[#34D399] mt-0.5 flex-shrink-0" />
            <div className="space-y-1">
              <div className="text-xs font-semibold text-[#34D399]">
                No mandatory environment variables detected
              </div>
              <p className="text-[11px] text-[#94A3B8]">
                This repository can run without required secrets. You can still add any custom environment variables below before S3 Agent starts testing.
              </p>
            </div>
          </div>
        )}

        {/* Required Fields Section */}
        {requiredReqs.length > 0 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#FB4D6A]">
              <ShieldAlert className="h-4 w-4" />
              <span>Required Environment Fields ({requiredReqs.length})</span>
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
                    {Boolean(savedEnvironment?.[req.key] || formValues[req.key]) && (
                      <div className="mb-1.5 inline-flex items-center gap-1 rounded bg-[#34D399]/15 border border-[#34D399]/30 px-1.5 py-0.5 text-[10px] font-semibold text-[#34D399]">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Previously Configured</span>
                      </div>
                    )}
                    {req.type === 'secret' ? (
                      <div className="relative">
                        <input
                          type={showSecrets[req.key] ? 'text' : 'password'}
                          value={formValues[req.key] || ''}
                          onChange={(e) => handleInputChange(req.key, e.target.value)}
                          placeholder={savedEnvironment?.[req.key] ? '•••••••• (saved — leave blank to keep)' : `Enter ${req.label}...`}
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

        {/* Custom Environment Variables Box */}
        <div className="rounded-xl border border-[#202B40] bg-[#0F1626]/50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#00D4FF]">
                Additional Environment Variables
              </h3>
              <p className="text-[11px] text-[#94A3B8] mt-0.5">
                Add any extra <code className="text-[#F5F7FF]">KEY=VALUE</code> pairs you want saved in the database and injected into the test sandbox.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleAddCustomRow()}
              className="px-3 py-1.5 rounded-lg bg-[#00D4FF]/10 hover:bg-[#00D4FF]/20 border border-[#00D4FF]/30 text-[#00D4FF] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors flex-shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Env Variable</span>
            </button>
          </div>

          {customRows.length > 0 && (
            <div className="space-y-2.5 pt-1">
              {customRows.map((row) => (
                <div key={row.id} className="space-y-1">
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) =>
                        handleUpdateCustomRow(row.id, { key: e.target.value.toUpperCase().replace(/\s+/g, '_') })
                      }
                      placeholder="ENV_KEY_NAME"
                      className={`sm:w-2/5 rounded-lg border bg-[#070A12] px-3 py-2 text-xs text-[#F5F7FF] placeholder-[#64748B] font-mono focus:outline-none ${
                        customRowErrors[row.id]
                          ? 'border-[#FB4D6A] focus:border-[#FB4D6A]'
                          : 'border-[#202B40] focus:border-[#00D4FF]'
                      }`}
                    />
                    <div className="relative flex-1">
                      <input
                        type={row.sensitive && !row.showValue ? 'password' : 'text'}
                        value={row.value}
                        onChange={(e) => handleUpdateCustomRow(row.id, { value: e.target.value })}
                        placeholder="Value..."
                        className={`w-full rounded-lg border bg-[#070A12] px-3 py-2 pr-9 text-xs text-[#F5F7FF] placeholder-[#64748B] font-mono focus:outline-none ${
                          customRowErrors[row.id]
                            ? 'border-[#FB4D6A] focus:border-[#FB4D6A]'
                            : 'border-[#202B40] focus:border-[#00D4FF]'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateCustomRow(row.id, {
                            sensitive: !row.sensitive || row.showValue,
                            showValue: !row.showValue,
                          })
                        }
                        title={row.showValue ? 'Mask value' : 'Reveal value'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F5F7FF] transition-colors"
                      >
                        {row.showValue ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveCustomRow(row.id)}
                      title="Remove environment variable"
                      className="p-2 rounded-lg border border-[#202B40] bg-[#070A12] text-[#94A3B8] hover:text-[#FB4D6A] hover:border-[#FB4D6A]/40 transition-colors self-end sm:self-auto"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {customRowErrors[row.id] && (
                    <p className="flex items-center gap-1.5 text-[11px] text-[#FB4D6A]">
                      <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" />
                      <span>{customRowErrors[row.id]}</span>
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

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
                  These variables are automatically provisioned or mocked in the sandbox. Click any item to override it with a custom value:
                </p>
                <div className="flex flex-wrap gap-2">
                  {autoResolved.map((ar) => (
                    <button
                      type="button"
                      key={ar.key}
                      onClick={() => handleAddCustomRow(ar.key, ar.defaultValue ? String(ar.defaultValue) : '')}
                      className="rounded bg-[#34D399]/10 hover:bg-[#34D399]/20 px-2.5 py-1 text-[11px] font-mono text-[#34D399] border border-[#34D399]/20 transition-colors"
                      title="Click to override value"
                    >
                      ✓ {ar.key} (Sandbox default)
                    </button>
                  ))}
                  {mockable.map((m) => (
                    <button
                      type="button"
                      key={m.key}
                      onClick={() => handleAddCustomRow(m.key, '')}
                      className="rounded bg-[#00D4FF]/10 hover:bg-[#00D4FF]/20 px-2.5 py-1 text-[11px] font-mono text-[#00D4FF] border border-[#00D4FF]/20 transition-colors"
                      title="Click to supply custom connection string"
                    >
                      ⚡ {m.key} (Override mock)
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {saveSuccessNotice && (
          <div className="rounded-xl border border-[#34D399]/30 bg-[#34D399]/10 p-3 text-xs text-[#34D399] flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
            <span>{saveSuccessNotice}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-[#202B40]">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting || isSavingOnly}
            className="px-4 py-2 text-xs font-semibold text-[#94A3B8] hover:text-[#F5F7FF] transition-colors"
          >
            Cancel
          </button>
          {onSaveOnly && (
            <button
              type="button"
              onClick={handleSaveOnlyClick}
              disabled={isSubmitting || isSavingOnly}
              className="px-4 py-2.5 rounded-xl border border-[#00D4FF]/40 bg-[#00D4FF]/10 hover:bg-[#00D4FF]/20 text-[#00D4FF] text-xs font-bold inline-flex items-center gap-2 transition-all disabled:opacity-50"
            >
              {isSavingOnly ? (
                <>
                  <span className="h-3.5 w-3.5 border-2 border-[#00D4FF] border-t-transparent rounded-full animate-spin" />
                  <span>Saving Credentials...</span>
                </>
              ) : (
                <span>Save Credentials</span>
              )}
            </button>
          )}
          <button
            type="submit"
            disabled={isSubmitting || isSavingOnly}
            className="px-5 py-2.5 rounded-xl bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] text-xs font-bold shadow-lg shadow-[#00D4FF]/20 inline-flex items-center gap-2 transition-all disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <span className="h-3.5 w-3.5 border-2 border-[#070A12] border-t-transparent rounded-full animate-spin" />
                <span>{submittingLabel}</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>{submitLabel}</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

export default DynamicConfigurationForm;
