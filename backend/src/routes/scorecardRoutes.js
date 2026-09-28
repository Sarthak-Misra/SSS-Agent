import express from 'express';
import { EvaluationScorecard } from '../models/schema.js';

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const scorecards = await EvaluationScorecard.find().sort({ createdAt: -1 });
    res.json(scorecards);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const scorecard = await EvaluationScorecard.create(req.body);
    res.status(201).json(scorecard);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    await EvaluationScorecard.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
