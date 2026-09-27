import express from 'express';
import { AgentController } from '../controllers/agentController.js';

const router = express.Router();

router.get('/', AgentController.listAgents);
router.post('/', AgentController.createAgent);
router.post('/github', AgentController.onboardGitHubAgent);
router.get('/github/:id', AgentController.getGitHubAgentStatus);
router.delete('/workspace/:workspaceId', AgentController.cleanupWorkspace);
router.post('/analyze', AgentController.analyzeAgent);
router.get('/spec/:agentId', AgentController.getAgentSpec);
router.post('/:id/environment', AgentController.updateAgentEnvironment);
router.post('/:id/config', AgentController.updateAgentEnvironment);

export default router;
