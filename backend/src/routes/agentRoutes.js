import express from 'express';
import { AgentController } from '../controllers/agentController.js';

const router = express.Router();

router.get('/', AgentController.listAgents);
router.get('/duplicates', AgentController.findDuplicateAgents);
router.post('/', AgentController.createAgent);
router.post('/github', AgentController.onboardGitHubAgent);
router.get('/github/:id', AgentController.getGitHubAgentStatus);
router.delete('/workspace/:workspaceId', AgentController.cleanupWorkspace);
router.post('/analyze', AgentController.analyzeAgent);
router.post('/analyze-requirements', AgentController.analyzeRequirements);
router.get('/spec/:agentId', AgentController.getAgentSpec);
router.get('/:id/requirements', AgentController.getRequirements);
router.post('/:id/submit-configuration', AgentController.submitConfiguration);
router.post('/:id/environment', AgentController.updateAgentEnvironment);
router.post('/:id/config', AgentController.updateAgentEnvironment);
router.post('/:targetId/merge', AgentController.mergeAgents);
router.post('/:id/archive', AgentController.archiveAgent);
router.post('/:id/restore', AgentController.restoreAgent);
router.get('/:id/database-changes', AgentController.getDatabaseChanges);
router.post('/:id/rollback-changes', AgentController.rollbackDatabaseChanges);
router.get('/:id/auth-config', AgentController.getAuthConfig);
router.post('/:id/auth-config', AgentController.saveAuthConfig);
router.post('/:id/auto-provision-auth', AgentController.autoProvisionAuthAccounts);
router.get('/:id/isolated-test-db', AgentController.getIsolatedTestDb);
router.post('/:id/isolated-test-db', AgentController.provisionIsolatedTestDb);

export default router;
