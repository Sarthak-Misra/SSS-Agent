import express from 'express';
import { AgentController } from '../controllers/agentController.js';

const router = express.Router();

router.get('/', AgentController.listAgents);
router.post('/', AgentController.createAgent);
router.post('/analyze', AgentController.analyzeAgent);
router.get('/spec/:agentId', AgentController.getAgentSpec);

export default router;
