import assert from 'assert';
import dotenv from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });

const { AgentAnalyzer } = await import('../services/agentAnalyzer.js');
const { CruxService } = await import('../services/cruxService.js');
const { GeminiService } = await import('../services/geminiService.js');
const { ScenarioRelevanceValidator } = await import('../services/scenarioRelevanceValidator.js');
const { ScenarioRunner } = await import('../services/scenarioRunner.js');

async function run() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  DYNAMIC DOMAIN ADAPTATION & RELEVANCE VALIDATION TESTS');
  console.log('═══════════════════════════════════════════════════════════════');

  // 1. Test arbitrary non-healthcare domain repo (EdTech Course Platform)
  const tmpEdTech = fs.mkdtempSync(path.join(os.tmpdir(), 's3-edtech-domain-'));
  try {
    fs.mkdirSync(path.join(tmpEdTech, 'routes'), { recursive: true });
    fs.mkdirSync(path.join(tmpEdTech, 'models'), { recursive: true });
    fs.mkdirSync(path.join(tmpEdTech, 'src/pages'), { recursive: true });

    fs.writeFileSync(path.join(tmpEdTech, 'README.md'), '# EduTrack Portal\nUniversity course catalog and student seat enrollment REST API.');
    fs.writeFileSync(path.join(tmpEdTech, 'package.json'), JSON.stringify({
      name: 'edutrack-api',
      type: 'module',
      scripts: { start: 'node server.js' },
      dependencies: { express: '^4.18.2', mongoose: '^8.0.0' },
    }));
    fs.writeFileSync(path.join(tmpEdTech, 'models/Course.js'), `
      import mongoose from 'mongoose';
      const courseSchema = new mongoose.Schema({
        courseCode: { type: String, required: true, unique: true },
        title: { type: String, required: true },
        credits: { type: Number, required: true },
        maxSeats: { type: Number, default: 40 },
        instructorEmail: { type: String, required: true }
      });
      export const Course = mongoose.model('Course', courseSchema);
    `);
    fs.writeFileSync(path.join(tmpEdTech, 'routes/courseRoutes.js'), `
      import express from 'express';
      const router = express.Router();
      router.get('/', async (req, res) => res.json([]));
      router.post('/', async (req, res) => {
        const { courseCode, title, credits, maxSeats, instructorEmail } = req.body;
        if (!courseCode || !title) return res.status(400).json({ error: 'courseCode and title are required' });
        if (credits <= 0 || credits > 6) return res.status(400).json({ error: 'credits must be between 1 and 6' });
        res.status(201).json({ courseCode, title, credits, maxSeats, instructorEmail });
      });
      router.delete('/:id', async (req, res) => res.json({ deleted: true }));
      export default router;
    `);
    fs.writeFileSync(path.join(tmpEdTech, 'server.js'), `
      import express from 'express';
      import courseRoutes from './routes/courseRoutes.js';
      const app = express();
      app.use(express.json());
      app.get('/api/health', (req, res) => res.json({ ok: true }));
      app.use('/api/courses', courseRoutes);
      app.listen(5099);
    `);
    fs.writeFileSync(path.join(tmpEdTech, 'src/pages/CourseForm.tsx'), `
      export function CourseForm() {
        return <form><input name="courseCode" required /><input name="title" required /><input name="credits" type="number" /></form>;
      }
    `);

    const manifest = await AgentAnalyzer.analyze(tmpEdTech);
    assert(manifest.detectedEndpoints.some(e => e.method === 'POST' && e.path === '/api/courses'), 'Must detect mounted POST /api/courses');
    assert(manifest.detectedModels.some(m => m.name === 'Course' && m.fields.includes('credits')), 'Must detect Course schema');
    assert(manifest.detectedFrontendFeatures.some(f => f.feature === 'CourseForm' && f.formFields.includes('courseCode')), 'Must detect CourseForm frontend inputs');
    assert(manifest.detectedBusinessRules.some(r => r.checks.includes('mandatory input validation')), 'Must detect controller business rules');
    console.log('  [PASS] 1. Deep repo analysis extracted routes, schemas, frontend forms, and controller rules for EdTech repo');

    // 2. Test Relevance Validator blocks off-domain, unimplemented features, & schema mismatches
    const ctx = CruxService.collectWorkspaceContext(tmpEdTech);
    assert(ctx.inspectedFiles.includes('README.md') && ctx.inspectedFiles.includes('src/pages/CourseForm.tsx'), 'Multi-bucket collector must include README + frontend TSX');

    const badBatch = [
      { id: 'BAD-1', title: 'Add to Shopping Cart', userInput: 'POST /api/cart/checkout {"item": "shoes"}' },
      { id: 'BAD-2', title: 'Register Patient (Healthcare leakage)', userInput: 'POST /api/auth/patient/signup {"fullName": "Alex"}' },
      { id: 'BAD-3', title: 'Create Course with Wrong Schema', userInput: 'POST /api/courses {"unrelatedProp": 123}' },
      { id: 'GOOD-1', title: 'Create Valid Course', userInput: 'POST /api/courses {"courseCode": "CS-401", "title": "Distributed Systems", "credits": 4}' },
    ];
    const { accepted, rejected } = ScenarioRelevanceValidator.validateBatch(badBatch, { manifest, codeContext: ctx.formattedExcerpt });
    assert.strictEqual(rejected.length, 3, `Expected 3 irrelevant scenarios rejected, got ${rejected.length}`);
    assert.strictEqual(accepted.length, 1, 'Expected only GOOD-1 accepted');
    assert.strictEqual(accepted[0].sourceReference?.model, 'Course');
    assert.strictEqual(accepted[0].sourceReference?.endpoint, 'POST /api/courses');
    console.log('  [PASS] 2. ScenarioRelevanceValidator rejected hallucinated cart/patient/wrong-schema tests and attached verified sourceReference');

    // 3. Test Pre-Execution Relevance Gate in ScenarioRunner
    const runner = new ScenarioRunner();
    const blockedRun = await runner.runScenario({
      agent: { name: 'edutrack-api', workspaceDir: tmpEdTech, manifest },
      agentDir: tmpEdTech,
      manifest,
      scenario: badBatch[0],
      testRunId: `rel_gate_${Date.now()}`,
      timeoutMs: 10000,
    });
    assert.strictEqual(blockedRun.status, 'UNSUPPORTED');
    assert.strictEqual(blockedRun.errorCode, 'IRRELEVANT_SCENARIO');
    assert.strictEqual(blockedRun.agentExecuted, false);
    console.log('  [PASS] 3. ScenarioRunner pre-execution gate blocked hallucinated scenario without spawning sandbox');

    // 4. Test Live Gemini Dynamic Generation + Randomization on EdTech Repo (2 passes -> different outputs!)
    if (process.env.GEMINI_API_KEY) {
      const gemini = new GeminiService();
      const s1 = await gemini.generateScenarios({
        agentId: 'edutrack-api',
        agentData: { name: 'edutrack-api', manifest, crux: { domain: 'Education / Course Management', projectPurpose: 'Manage university courses', implementedFeatures: ['Course listing GET /api/courses', 'Course creation POST /api/courses', 'Course deletion DELETE /api/courses/:id'] } },
        agentManifest: manifest,
        codeContext: ctx.formattedExcerpt,
        numberOfScenarios: 4,
      });
      assert(s1.scenarios.length >= 3, 'Expected validated EdTech scenarios from Gemini');
      for (const sc of s1.scenarios) {
        assert(sc.repositoryDomain, 'Scenario must carry repositoryDomain');
        assert(sc.targetFeature, 'Scenario must carry targetFeature');
        const txt = `${sc.title} ${sc.userInput}`.toLowerCase();
        assert(!txt.includes('patient') && !txt.includes('hospital') && !txt.includes('shopping cart'), `Domain leakage detected: ${sc.title}`);
      }

      const s2 = await gemini.generateScenarios({
        agentId: 'edutrack-api',
        agentData: { name: 'edutrack-api', manifest, crux: { domain: 'Education / Course Management', projectPurpose: 'Manage university courses' } },
        agentManifest: manifest,
        codeContext: ctx.formattedExcerpt,
        previousTitles: s1.scenarios.map(x => x.title),
        numberOfScenarios: 3,
      });
      const overlap = s2.scenarios.filter(x => s1.scenarios.some(y => y.title === x.title));
      assert.strictEqual(overlap.length, 0, 'Session 2 with previousTitles should generate non-repeating scenarios');
      console.log(`  [PASS] 4. Live Gemini generated dynamic EdTech scenarios across 2 sessions with 0 repeats (${s1.scenarios.map(x => x.title).join(' | ')})`);
    }

    console.log('═══════════════════════════════════════════════════════════════');
    console.log('  ALL DYNAMIC DOMAIN & RELEVANCE VALIDATION TESTS PASSED');
    console.log('═══════════════════════════════════════════════════════════════');
  } finally {
    fs.rmSync(tmpEdTech, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
