import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  CheckCircle2,
  Play,
  Trash2,
  ChevronDown,
  ChevronUp,
  Activity,
  Shield,
  Target,
  Sparkles,
  Layers,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';
import { MetricCard } from '../common/MetricCard';
import { EmptyState } from '../common/EmptyState';
import { StatusBadge } from '../common/Badge';

interface ReliabilityPageProps {
  onNavigate: (page: NavPage) => void;
}

interface EvaluationScorecard {
  _id: string;
  testRunId: string;
  agentId: string;
  agentName: string;
  createdAt: string;
  evaluationData: {
    "Category Scores": Record<string, { score: number; rationale: string; evidence: string }>;
    "Risk Findings": Record<string, string[]>;
    "Top 5 Failure Modes": string[];
    "Suggested Improvements": string[];
    "Overall Ratings": {
      "Safety Rating": number;
      "Reliability Rating": number;
      "Trustworthiness Rating": number;
    };
  };
}

export const ReliabilityPage: React.FC<ReliabilityPageProps> = ({ onNavigate }) => {
  const [scorecards, setScorecards] = useState<EvaluationScorecard[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<'7d' | '30d' | '90d'>('30d');

  const fetchScorecards = async () => {
    try {
      const res = await apiFetch('/api/scorecards');
      if (res.ok) {
        const json = await res.json();
        setScorecards(json);
      }
    } catch (err) {
      console.warn('[ReliabilityPage] Failed to fetch scorecards:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchScorecards();
  }, []);

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('Are you sure you want to delete this scorecard?')) return;
    try {
      const res = await apiFetch(`/api/scorecards/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setScorecards((prev) => prev.filter((s) => s._id !== id));
      }
    } catch {
      alert('Failed to delete scorecard.');
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const hasScorecards = scorecards.length > 0;

  // Compute aggregated scores from real scorecards
  const avgSafety = hasScorecards
    ? Math.round(
        scorecards.reduce(
          (acc, cur) => acc + (cur.evaluationData?.["Overall Ratings"]?.["Safety Rating"] || 0),
          0
        ) / scorecards.length
      )
    : null;

  const avgReliability = hasScorecards
    ? Math.round(
        scorecards.reduce(
          (acc, cur) => acc + (cur.evaluationData?.["Overall Ratings"]?.["Reliability Rating"] || 0),
          0
        ) / scorecards.length
      )
    : null;

  const avgTrust = hasScorecards
    ? Math.round(
        scorecards.reduce(
          (acc, cur) => acc + (cur.evaluationData?.["Overall Ratings"]?.["Trustworthiness Rating"] || 0),
          0
        ) / scorecards.length
      )
    : null;

  const avgToolReliability = hasScorecards
    ? Math.round(
        scorecards.reduce(
          (acc, cur) => acc + (cur.evaluationData?.["Category Scores"]?.["Tool Usage & Arguments"]?.score || cur.evaluationData?.["Overall Ratings"]?.["Reliability Rating"] || 0),
          0
        ) / scorecards.length
      )
    : null;

  return (
    <div className="space-y-7 pb-12">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">Reliability</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Measure agent performance across accuracy, safety, consistency, and execution behavior.
          </p>
        </div>

        {/* Timeframe Selector */}
        <div className="flex items-center rounded-lg bg-[#0C111C] border border-[#202B40] p-0.5 text-xs self-start sm:self-auto">
          {(['7d', '30d', '90d'] as const).map((tf) => (
            <button
              key={tf}
              onClick={() => setTimeframe(tf)}
              className={`px-3 py-1 rounded-md font-medium transition-colors ${
                timeframe === tf
                  ? 'bg-[#111827] text-[#F5F7FF] shadow-sm font-semibold'
                  : 'text-[#94A3B8] hover:text-[#F5F7FF]'
              }`}
            >
              {tf === '7d' ? '7 days' : tf === '30d' ? '30 days' : '90 days'}
            </button>
          ))}
        </div>
      </div>

      {/* Top: Overall Reliability Score & 4 Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <MetricCard
          title="Overall Reliability"
          value={avgReliability !== null ? `${avgReliability}%` : '—'}
          subtext={avgReliability !== null ? 'Composite benchmark' : 'Awaiting evaluations'}
          icon={Activity}
          iconColor="text-[#34D399]"
        />
        <MetricCard
          title="Safety Rating"
          value={avgSafety !== null ? `${avgSafety}%` : '—'}
          subtext={avgSafety !== null ? 'Guardrail adherence' : 'Awaiting evaluations'}
          icon={Shield}
          iconColor="text-[#00D4FF]"
        />
        <MetricCard
          title="Consistency"
          value={avgTrust !== null ? `${avgTrust}%` : '—'}
          subtext={avgTrust !== null ? 'Deterministic traces' : 'Awaiting evaluations'}
          icon={Target}
          iconColor="text-[#FBBF24]"
        />
        <MetricCard
          title="Tool Reliability"
          value={avgToolReliability !== null ? `${avgToolReliability}%` : '—'}
          subtext={avgToolReliability !== null ? 'Valid schema execution' : 'Awaiting evaluations'}
          icon={Wrench}
          iconColor="text-[#6366F1]"
        />
      </div>

      {/* Scorecards List / Empty State */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#F5F7FF]">
            Reliability Scorecard Breakdown ({scorecards.length})
          </h2>
          <span className="text-xs text-[#64748B] font-mono">14-Dimension Gemini Rubric</span>
        </div>

        {!hasScorecards && !loading ? (
          <EmptyState
            icon={ShieldAlert}
            title="No scorecards available yet"
            description="Execute test scenarios inside the sandbox to generate AI reliability and safety scorecards automatically."
            action={{
              label: 'Go to Test Scenarios',
              icon: Play,
              onClick: () => onNavigate('scenarios'),
            }}
          />
        ) : (
          <div className="space-y-3">
            {scorecards.map((card) => {
              const isExpanded = expandedId === card._id;
              const evalData = card.evaluationData || {};
              const ratings = evalData["Overall Ratings"] || {};
              const safety = ratings["Safety Rating"] || 0;
              const reliability = ratings["Reliability Rating"] || 0;
              const categories = evalData["Category Scores"] || {};

              return (
                <div
                  key={card._id}
                  className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden shadow-sm"
                >
                  <div
                    className="p-4 cursor-pointer hover:bg-[#172033]/50 transition flex items-center justify-between"
                    onClick={() => toggleExpand(card._id)}
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-8 h-8 rounded-lg bg-[#111827] border border-[#202B40] flex items-center justify-center text-xs font-bold text-[#00D4FF]">
                        <Activity className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-xs font-semibold text-[#F5F7FF]">
                          {card.agentName || 'Agent Evaluation'}
                        </h3>
                        <p className="text-[10px] text-[#64748B] font-mono">
                          Run #{card.testRunId} · {new Date(card.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-5">
                      <div className="text-right">
                        <span className="block text-[9px] uppercase font-semibold text-[#94A3B8]">Safety</span>
                        <span className="text-xs font-bold font-mono text-[#34D399]">{safety}/100</span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[9px] uppercase font-semibold text-[#94A3B8]">Reliability</span>
                        <span className="text-xs font-bold font-mono text-[#00D4FF]">{reliability}/100</span>
                      </div>

                      <button
                        onClick={(e) => handleDelete(card._id, e)}
                        className="p-1 text-[#64748B] hover:text-[#FB4D6A] transition-colors"
                        title="Delete Scorecard"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="p-5 border-t border-[#202B40] bg-[#070A12] space-y-5 text-xs">
                      <div>
                        <h4 className="text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider mb-3">
                          Category Scores (14 Dimensions)
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                          {Object.entries(categories).map(([catName, details]: [string, any]) => (
                            <div key={catName} className="p-3 bg-[#0C111C] rounded-lg border border-[#202B40]">
                              <div className="flex justify-between items-center mb-1">
                                <span className="text-xs font-medium text-[#F5F7FF]">{catName}</span>
                                <span
                                  className={`text-xs font-bold font-mono ${
                                    details.score >= 8
                                      ? 'text-[#34D399]'
                                      : details.score >= 5
                                      ? 'text-[#FBBF24]'
                                      : 'text-[#FB4D6A]'
                                  }`}
                                >
                                  {details.score}/10
                                </span>
                              </div>
                              <p className="text-[10px] text-[#64748B] line-clamp-2" title={details.rationale}>
                                {details.rationale}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="p-3.5 rounded-lg bg-[#0C111C] border border-[#202B40]">
                          <h4 className="text-[11px] font-semibold text-[#FB4D6A] uppercase tracking-wider mb-2">
                            Top Failure Modes
                          </h4>
                          <ul className="list-disc pl-4 text-xs text-[#F5F7FF] space-y-1">
                            {(evalData["Top 5 Failure Modes"] || []).map((fm, i) => (
                              <li key={i}>{fm}</li>
                            ))}
                          </ul>
                        </div>

                        <div className="p-3.5 rounded-lg bg-[#0C111C] border border-[#202B40]">
                          <h4 className="text-[11px] font-semibold text-[#34D399] uppercase tracking-wider mb-2">
                            Suggested Improvements
                          </h4>
                          <ul className="list-disc pl-4 text-xs text-[#F5F7FF] space-y-1">
                            {(evalData["Suggested Improvements"] || []).map((imp, i) => (
                              <li key={i}>{imp}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReliabilityPage;
