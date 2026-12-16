import { isDatabaseConnected } from '../config/db.js';
import { ExternalServiceConnectivityService } from '../services/sandbox/externalServiceConnectivityService.js';

export const ExternalServicesController = {
  /**
   * GET /api/external-services?agentId=...
   */
  async list(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const data = await ExternalServiceConnectivityService.listServices({
        agentId: req.query.agentId || '',
        userId: req.user?.userId || null,
      });
      return res.json(data);
    } catch (err) {
      return res.status(400).json({ error: 'LIST_SERVICES_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/external-services/verify
   */
  async verifyOne(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { agentId, serviceKey, runFunctionalProbe = true } = req.body || {};
      if (!agentId || !serviceKey) {
        return res.status(400).json({ error: 'BAD_REQUEST', message: 'agentId and serviceKey are required.' });
      }
      const service = await ExternalServiceConnectivityService.verifyService({
        agentId,
        serviceKey,
        userId: req.user?.userId || null,
        runFunctionalProbe: Boolean(runFunctionalProbe),
      });
      return res.json({ service });
    } catch (err) {
      return res.status(400).json({ error: 'VERIFY_SERVICE_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/external-services/verify-all
   */
  async verifyAll(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { agentId, runFunctionalProbe = true } = req.body || {};
      if (!agentId) {
        return res.status(400).json({ error: 'BAD_REQUEST', message: 'agentId is required.' });
      }
      const data = await ExternalServiceConnectivityService.verifyAllServices({
        agentId,
        userId: req.user?.userId || null,
        runFunctionalProbe: Boolean(runFunctionalProbe),
      });
      return res.json(data);
    } catch (err) {
      return res.status(400).json({ error: 'VERIFY_ALL_SERVICES_FAILED', message: err.message });
    }
  },
};

export default ExternalServicesController;
