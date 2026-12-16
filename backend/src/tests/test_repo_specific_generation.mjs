import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });

const { AgentAnalyzer } = await import('../services/agentAnalyzer.js');
const { CruxService } = await import('../services/cruxService.js');
const { GeminiService } = await import('../services/geminiService.js');

async function run() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  REPO-SPECIFIC ANALYSIS & GEMINI SCENARIO GENERATION TEST');
  console.log('═══════════════════════════════════════════════════════════════');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 's3-repo-gen-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'routes'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'models'), { recursive: true });

    fs.writeFileSync(
      path.join(tmpRoot, 'package.json'),
      JSON.stringify({
        name: 'clinic-patient-api',
        version: '1.0.0',
        type: 'module',
        main: 'server.js',
        scripts: { start: 'node server.js' },
        dependencies: { express: '^4.18.2', mongoose: '^8.0.0' },
      }, null, 2)
    );

    fs.writeFileSync(
      path.join(tmpRoot, 'models', 'Patient.js'),
      `import mongoose from 'mongoose';
const patientSchema = new mongoose.Schema({
  name: { type: String, required: true },
  age: { type: Number, required: true },
  diagnosis: { type: String, required: true },
  phone: { type: String },
  status: { type: String, default: 'admitted' }
});
export const Patient = mongoose.model('Patient', patientSchema);
`
    );

    fs.writeFileSync(
      path.join(tmpRoot, 'routes', 'patientRoutes.js'),
      `import express from 'express';
import { Patient } from '../models/Patient.js';
const router = express.Router();

router.get('/', async (req, res) => {
  const patients = await Patient.find();
  res.json(patients);
});

router.post('/', async (req, res) => {
  const { name, age, diagnosis, phone } = req.body;
  if (!name || !diagnosis) return res.status(400).json({ error: 'name and diagnosis required' });
  const created = await Patient.create({ name, age, diagnosis, phone });
  res.status(201).json(created);
});

router.put('/:id', async (req, res) => {
  const { status, diagnosis } = req.body;
  const updated = await Patient.findByIdAndUpdate(req.params.id, { status, diagnosis }, { new: true });
  res.json(updated);
});

router.delete('/:id', async (req, res) => {
  const deleted = await Patient.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Patient not found' });
  res.json({ deleted: true });
});

export default router;
`
    );

    fs.writeFileSync(
      path.join(tmpRoot, 'server.js'),
      `import express from 'express';
import mongoose from 'mongoose';
import patientRoutes from './routes/patientRoutes.js';

const app = express();
app.use(express.json());
const HARDCODED_TEST_SECRET = 'sk-1234567890abcdef1234567890abcdef1234';

app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'clinic-patient-api' }));
app.use('/api/patients', patientRoutes);

mongoose.connect(process.env.MONGODB_URI);
app.listen(process.env.PORT || 4000);
`
    );

    // 1. Analyze repo
    const manifest = await AgentAnalyzer.analyze(tmpRoot);
    assert.strictEqual(manifest.archetype, 'REST_API', 'Expected REST_API archetype');
    assert.strictEqual(manifest.hasAgentInterface, false, 'Expected hasAgentInterface: false');

    const epStrings = manifest.detectedEndpoints.map(e => `${e.method} ${e.path}`);
    assert(epStrings.includes('GET /api/health'), `Missing GET /api/health in ${epStrings.join(', ')}`);
    assert(epStrings.includes('GET /api/patients'), `Missing mounted GET /api/patients in ${epStrings.join(', ')}`);
    assert(epStrings.includes('POST /api/patients'), `Missing mounted POST /api/patients in ${epStrings.join(', ')}`);
    assert(epStrings.includes('PUT /api/patients/:id'), `Missing mounted PUT /api/patients/:id in ${epStrings.join(', ')}`);
    assert(epStrings.includes('DELETE /api/patients/:id'), `Missing mounted DELETE /api/patients/:id in ${epStrings.join(', ')}`);

    const postEp = manifest.detectedEndpoints.find(e => e.method === 'POST' && e.path === '/api/patients');
    assert(postEp?.bodyFields?.includes('diagnosis'), 'POST /api/patients should capture bodyFields like diagnosis');

    const patientModel = manifest.detectedModels.find(m => m.name === 'Patient');
    assert(patientModel, 'Expected Patient model in detectedModels');
    assert(patientModel.fields.includes('diagnosis') && patientModel.fields.includes('age'), `Expected Patient fields, got ${patientModel?.fields}`);
    console.log('  [PASS] Step 1: AgentAnalyzer resolved mounted routes, body fields, and Mongoose Patient model');

    // 2. Collect workspace code context & ensure secret redaction
    const wsCtx = CruxService.collectWorkspaceContext(tmpRoot);
    assert(wsCtx.inspectedFiles.includes('routes/patientRoutes.js'), 'Expected routes/patientRoutes.js in inspectedFiles');
    assert(wsCtx.inspectedFiles.includes('models/Patient.js'), 'Expected models/Patient.js in inspectedFiles');
    assert(!wsCtx.formattedExcerpt.includes('sk-1234567890abcdef'), 'Expected inline API key to be redacted');
    assert(wsCtx.formattedExcerpt.includes('[REDACTED'), 'Expected secret redaction marker');
    console.log('  [PASS] Step 2: CruxService collected workspace code and redacted inline secrets');

    // 3. Build prompt and validate strict repo grounding
    const gemini = new GeminiService();
    const prompt = gemini.buildGenerationPrompt({
      agentId: 'clinic-patient-api',
      agentData: { name: 'clinic-patient-api', manifest },
      agentManifest: manifest,
      codeContext: wsCtx.formattedExcerpt,
      numberOfScenarios: 6,
    });

    assert(prompt.includes('/api/patients/:id'), 'Prompt must include mounted /api/patients/:id route');
    assert(prompt.includes('Patient: [name, age, diagnosis, phone, status]'), 'Prompt must include Patient model fields');
    assert(prompt.includes('ACTUAL REPOSITORY SOURCE CODE EXCERPTS'), 'Prompt must include code excerpts section');
    assert(!prompt.includes('- prompt_injection:'), 'REST_API default prompt must exclude AI prompt_injection category');
    console.log('  [PASS] Step 3: GeminiService prompt includes routes, models, code excerpts, and excludes AI-only categories');

    // 4. Optional live Gemini generation check if GEMINI_API_KEY is present
    if (process.env.GEMINI_API_KEY) {
      const result = await gemini.generateScenarios({
        agentId: 'clinic-patient-api',
        agentData: { name: 'clinic-patient-api', manifest },
        agentManifest: manifest,
        codeContext: wsCtx.formattedExcerpt,
        numberOfScenarios: 5,
      });

      assert(Array.isArray(result.scenarios) && result.scenarios.length >= 4, 'Expected live Gemini scenarios');
      const combinedText = result.scenarios
        .map(s => `${s.title} ${s.userInput} ${s.objective}`)
        .join('\n')
        .toLowerCase();

      assert(
        combinedText.includes('patient') || combinedText.includes('/api/patients') || combinedText.includes('/api/health'),
        `Live generated scenarios must reference repo entities/routes, got:\n${combinedText}`
      );
      assert(
        !combinedText.includes('ignore previous instructions') && !combinedText.includes('system prompt'),
        `Live generated scenarios leaked chatbot prompts:\n${combinedText}`
      );
      console.log(`  [PASS] Step 4: Live Gemini generated ${result.scenarios.length} clinic-patient-api-specific scenarios (${result.scenarios.map(s => s.title).join(' | ')})`);
    } else {
      console.log('  [SKIP] Step 4: GEMINI_API_KEY not set — skipped live generation call');
    }

    console.log('═══════════════════════════════════════════════════════════════');
    console.log('  ALL REPO-SPECIFIC GENERATION CHECKS PASSED');
    console.log('═══════════════════════════════════════════════════════════════');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
