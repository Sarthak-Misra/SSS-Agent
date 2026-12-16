import express from 'express';
import { ScenarioController } from '../controllers/scenarioController.js';

const router = express.Router();

// Generate scenarios
router.post('/generate', ScenarioController.generateScenarios);

// List active scenarios
router.get('/', ScenarioController.getScenarios);

// Update status (approve / reject / pending)
router.patch('/:scenarioId/status', ScenarioController.updateScenarioStatus);

// Edit scenario details
router.put('/:scenarioId', ScenarioController.updateScenario);

// Delete all active scenarios (optionally scoped by agentId / repoTag)
router.delete('/', ScenarioController.deleteAllScenarios);

// Delete scenario
router.delete('/:scenarioId', ScenarioController.deleteScenario);

// Regenerate single scenario
router.post('/:scenarioId/regenerate', ScenarioController.regenerateSingleScenario);

// Archive & history routes
router.post('/archive-repo', ScenarioController.archiveRepoScenarios);
router.get('/history', ScenarioController.getScenarioHistory);
router.post('/restore', ScenarioController.restoreScenarioHistory);

export default router;
