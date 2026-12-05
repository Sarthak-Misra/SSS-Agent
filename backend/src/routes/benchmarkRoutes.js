import express from 'express';
import { BenchmarkController } from '../controllers/benchmarkController.js';

const router = express.Router();

// Lifecycle
router.post('/', BenchmarkController.startBenchmark);
router.get('/', BenchmarkController.listBenchmarks);
router.get('/:id', BenchmarkController.getBenchmark);
router.get('/:id/progress', BenchmarkController.streamProgress);
router.post('/:id/cancel', BenchmarkController.cancelBenchmark);

// Results & rankings
router.get('/:id/results', BenchmarkController.getResults);
router.get('/:id/rankings', BenchmarkController.getRankings);

// Cross-agent failure analysis
router.get('/:id/failure-analysis', BenchmarkController.getFailureAnalysis);

// Reports
router.get('/:id/report', BenchmarkController.getReport);

export default router;
