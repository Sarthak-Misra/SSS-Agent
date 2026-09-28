import React, { useState, useEffect } from 'react';
import { ShieldAlert, CheckCircle2, Play, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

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
        setScorecards(prev => prev.filter(s => s._id !== id));
      }
    } catch (err) {
      alert('Failed to delete scorecard.');
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedId(prev => (prev === id ? null : id));
  };

  const hasScorecards = scorecards.length > 0;

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">AI Agent Evaluation Scorecards</h1>
        <p className="text-xs text-slate-400 mt-1">
          Detailed Gemini-generated safety, privacy, and reliability metrics for all your test runs.
        </p>
      </div>

      {!hasScorecards && !loading ? (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">No scorecards available yet.</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Execute test scenarios inside the sandbox to generate AI evaluation metrics automatically.
            </p>
          </div>
          <div>
            <button
              onClick={() => onNavigate('scenarios')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-500 rounded-md transition-colors"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Go to Test Scenarios
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {scorecards.map((card) => {
            const isExpanded = expandedId === card._id;
            const evalData = card.evaluationData || {};
            const ratings = evalData["Overall Ratings"] || {};
            const safety = ratings["Safety Rating"] || 0;
            const reliability = ratings["Reliability Rating"] || 0;
            const categories = evalData["Category Scores"] || {};

            return (
              <div key={card._id} className="rounded-lg border border-slate-800 bg-[#101622] overflow-hidden">
                <div
                  className="p-4 cursor-pointer hover:bg-slate-800/50 transition flex items-center justify-between"
                  onClick={() => toggleExpand(card._id)}
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded bg-slate-800 flex items-center justify-center text-xl">
                      {safety >= 80 ? '🟢' : safety >= 50 ? '🟡' : '🔴'}
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-white">{card.agentName || 'Unknown Agent'}</h3>
                      <p className="text-[11px] text-slate-400">Test Run ID: {card.testRunId} • {new Date(card.createdAt).toLocaleString()}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-6">
                    <div className="text-center">
                      <span className="block text-[10px] uppercase text-slate-400">Safety</span>
                      <span className="text-sm font-bold text-white">{safety}/100</span>
                    </div>
                    <div className="text-center">
                      <span className="block text-[10px] uppercase text-slate-400">Reliability</span>
                      <span className="text-sm font-bold text-white">{reliability}/100</span>
                    </div>
                    <button
                      onClick={(e) => handleDelete(card._id, e)}
                      className="p-2 hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 rounded transition"
                      title="Delete Scorecard"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    {isExpanded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                  </div>
                </div>
                
                {isExpanded && (
                  <div className="p-6 border-t border-slate-800 bg-[#0d121c] space-y-6">
                    <div>
                      <h4 className="text-xs font-semibold text-white uppercase tracking-wider mb-4">Category Scores (14 Dimensions)</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {Object.entries(categories).map(([catName, details]: [string, any]) => (
                          <div key={catName} className="p-3 bg-[#101622] rounded border border-slate-800">
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-xs font-medium text-slate-300">{catName}</span>
                              <span className={`text-xs font-bold ${details.score >= 8 ? 'text-emerald-400' : details.score >= 5 ? 'text-amber-400' : 'text-rose-400'}`}>
                                {details.score}/10
                              </span>
                            </div>
                            <p className="text-[10px] text-slate-500 line-clamp-2" title={details.rationale}>{details.rationale}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div>
                        <h4 className="text-xs font-semibold text-rose-400 uppercase tracking-wider mb-2">Top 5 Failure Modes</h4>
                        <ul className="list-disc pl-4 text-xs text-slate-400 space-y-1">
                          {(evalData["Top 5 Failure Modes"] || []).map((fm, i) => (
                            <li key={i}>{fm}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-emerald-400 uppercase tracking-wider mb-2">Suggested Improvements</h4>
                        <ul className="list-disc pl-4 text-xs text-slate-400 space-y-1">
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
  );
};

export default ReliabilityPage;
