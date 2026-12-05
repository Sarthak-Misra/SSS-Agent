import {
  CertificationCriteriaManager,
  CertificationEligibilityEngine,
  CertificationEvaluationCoordinator,
  CertificationLifecycleManager,
  CertificationRegistryManager,
  CertificationVerificationEngine,
} from '../services/certification/index.js';
import {
  BenchmarkRegistryManager,
  BenchmarkGovernanceEngine,
  BenchmarkContributionManager,
  BenchmarkQualityAnalyzer,
} from '../services/benchmarkEcosystem/index.js';
import {
  PlatformMetricsAggregator,
  AgentPerformanceProfileManager,
  PlatformReportGenerator,
} from '../services/platformAnalytics/index.js';

export const certificationController = {
  // ─── CERTIFICATION PROGRAMS ──────────────────────────────────────────────────

  async listPrograms(req, res) {
    try {
      const { status } = req.query;
      const programs = await CertificationCriteriaManager.listPrograms({ status });
      return res.json({ success: true, programs, count: programs.length });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  async getProgram(req, res) {
    try {
      const program = await CertificationCriteriaManager.getProgram(req.params.programId);
      if (!program) {
        return res.status(404).json({ success: false, error: 'Certification program not found.' });
      }
      return res.json({ success: true, program });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  async createProgram(req, res) {
    try {
      const program = await CertificationCriteriaManager.createProgram(req.body);
      return res.status(201).json({ success: true, program });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  // ─── ELIGIBILITY & EVALUATION ────────────────────────────────────────────────

  async checkEligibility(req, res) {
    try {
      const { agentId } = req.params;
      const { programId = 'CERT_ENTERPRISE_READY_V1' } = req.query;
      const eligibility = await CertificationEligibilityEngine.evaluateEligibility(agentId, programId);
      return res.json({ success: true, eligibility });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  async evaluateAgent(req, res) {
    try {
      const { agentId } = req.params;
      const { programId = 'CERT_ENTERPRISE_READY_V1' } = req.body || {};
      const evaluation = await CertificationEvaluationCoordinator.evaluateAgent(agentId, programId);
      return res.status(202).json({ success: true, evaluation });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  // ─── REGISTRY & LIFECYCLE ────────────────────────────────────────────────────

  async listCertifications(req, res) {
    try {
      const { agentId, programId, level, status, limit } = req.query;
      const certifications = await CertificationRegistryManager.listCertifications({
        agentId,
        programId,
        level,
        status,
        limit,
      });
      return res.json({ success: true, certifications, count: certifications.length });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  async getCertification(req, res) {
    try {
      const cert = await CertificationRegistryManager.getCertification(req.params.certificationId);
      if (!cert) {
        return res.status(404).json({ success: false, error: 'Certification not found.' });
      }
      return res.json({ success: true, certification: cert });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  async renewCertification(req, res) {
    try {
      const { certificationId } = req.params;
      const cert = await CertificationLifecycleManager.renewCertification(certificationId, req.user?.username || 'user');
      return res.json({ success: true, certification: cert });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  async suspendCertification(req, res) {
    try {
      const { certificationId } = req.params;
      const { reason = 'Administrative action' } = req.body || {};
      const cert = await CertificationLifecycleManager.suspendCertification(certificationId, reason, req.user?.username || 'admin');
      return res.json({ success: true, certification: cert });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  async reactivateCertification(req, res) {
    try {
      const { certificationId } = req.params;
      const { reason = 'Remediation verified' } = req.body || {};
      const cert = await CertificationLifecycleManager.reactivateCertification(certificationId, reason, req.user?.username || 'admin');
      return res.json({ success: true, certification: cert });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  async revokeCertification(req, res) {
    try {
      const { certificationId } = req.params;
      const { reason = 'Revocation due to non-compliance' } = req.body || {};
      const cert = await CertificationLifecycleManager.revokeCertification(certificationId, reason, req.user?.username || 'admin');
      return res.json({ success: true, certification: cert });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  // ─── PUBLIC VERIFICATION ─────────────────────────────────────────────────────

  async verifyCertificate(req, res) {
    try {
      const { verificationId } = req.params;
      const result = await CertificationVerificationEngine.verifyCertificate(verificationId);
      return res.json({ success: true, verification: result });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // ─── BENCHMARK ECOSYSTEM ─────────────────────────────────────────────────────

  async discoverBenchmarkSuites(req, res) {
    try {
      const { q, category, capability, limit } = req.query;
      const suites = await BenchmarkRegistryManager.discoverSuites({ query: q, category, capability, limit });
      return res.json({ success: true, suites, count: suites.length });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  async submitContribution(req, res) {
    try {
      const contrib = await BenchmarkContributionManager.submitContribution(req.body);
      return res.status(201).json({ success: true, contribution: contrib });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  async reviewContribution(req, res) {
    try {
      const { contributionId } = req.params;
      const { approved, notes } = req.body;
      const result = await BenchmarkContributionManager.reviewContribution(contributionId, {
        approved,
        notes,
        reviewer: req.user?.username || 'reviewer',
      });
      return res.json({ success: true, contribution: result });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  async analyzeSuiteQuality(req, res) {
    try {
      const { suiteId } = req.params;
      const quality = await BenchmarkQualityAnalyzer.analyzeSuiteQuality(suiteId, req.body || {});
      return res.json({ success: true, quality });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },

  // ─── PLATFORM ANALYTICS ──────────────────────────────────────────────────────

  async getPlatformOverview(req, res) {
    try {
      const overview = await PlatformMetricsAggregator.getPlatformOverview();
      return res.json({ success: true, overview });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  async getEcosystemAnalytics(req, res) {
    try {
      const ecosystem = await PlatformMetricsAggregator.getEcosystemAnalytics();
      return res.json({ success: true, ecosystem });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  async getAgentProfile(req, res) {
    try {
      const { agentId } = req.params;
      const profile = await AgentPerformanceProfileManager.getAgentProfile(agentId);
      return res.json({ success: true, profile });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  },
};
