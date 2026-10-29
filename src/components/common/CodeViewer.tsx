import React, { useState } from 'react';
import { Copy, Check } from 'lucide-react';

interface CodeViewerProps {
  code: string;
  language?: string;
  title?: string;
  maxHeight?: string;
  showLineNumbers?: boolean;
  className?: string;
}

export const CodeViewer: React.FC<CodeViewerProps> = ({
  code,
  language = 'json',
  title,
  maxHeight = 'max-h-72',
  showLineNumbers = true,
  className = '',
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const lines = code.trim().split('\n');

  return (
    <div className={`overflow-hidden rounded-lg border border-[#202B40] bg-[#070A12] font-mono text-xs ${className}`}>
      {(title || language) && (
        <div className="flex items-center justify-between border-b border-[#202B40] bg-[#0C111C] px-3.5 py-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#202B40]" />
            <span className="font-sans text-xs font-medium text-[#F5F7FF]">{title || language.toUpperCase()}</span>
          </div>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1.5 rounded px-2 py-1 text-[11px] text-[#94A3B8] hover:bg-[#172033] hover:text-[#F5F7FF] transition-colors"
            title="Copy to clipboard"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#34D399]" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      )}

      <div className={`overflow-x-auto p-3.5 leading-relaxed text-[#F5F7FF] ${maxHeight}`}>
        {showLineNumbers ? (
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-[#172033]/40">
                  <td className="w-8 select-none pr-3 text-right text-[11px] text-[#64748B] font-mono">
                    {idx + 1}
                  </td>
                  <td className="whitespace-pre font-mono text-[12px] text-[#F5F7FF]">
                    {line}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <pre className="whitespace-pre-wrap font-mono text-[12px]">{code}</pre>
        )}
      </div>
    </div>
  );
};
