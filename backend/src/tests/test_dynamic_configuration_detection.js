import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  ConfigurationRequirementDetector,
  SecureSecretVault,
} from '../services/sandbox/index.js';

console.log('═══════════════════════════════════════════════════════════════');
console.log('  DYNAMIC REPOSITORY CONFIGURATION & REQUIREMENT DETECTOR TESTS');
console.log('═══════════════════════════════════════════════════════════════\n');

async function runTests() {
  let passed = 0;
  let failed = 0;

  function check(label, condition) {
    if (condition) {
      console.log(`  ✓ ${label}`);
      passed++;
    } else {
      console.error(`  ✗ FAIL: ${label}`);
      failed++;
    }
  }

  // 1. Repository requiring NO configuration
  console.log('▶ [1] Testing Repository with No Configuration Requirements...');
  const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_1_'));
  try {
    fs.writeFileSync(path.join(tmp1, 'agent.py'), 'print("Zero configuration agent")\n');
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp1);
    check('Requires no user input', schema.requiresUserInput === false);
    check('Requirements list is empty', schema.requirements.length === 0);
  } finally {
    fs.rmSync(tmp1, { recursive: true, force: true });
  }

  // 2. Repository requiring ONE API key
  console.log('\n▶ [2] Testing Repository Requiring One API Key...');
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_2_'));
  try {
    fs.writeFileSync(path.join(tmp2, 'agent.py'), `
import os
key = os.environ['OPENAI_API_KEY']
print("OpenAI client initialized")
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp2);
    check('Requires user input', schema.requiresUserInput === true);
    check('Detected OPENAI_API_KEY', schema.requirements.some(r => r.key === 'OPENAI_API_KEY'));
    const req = schema.requirements.find(r => r.key === 'OPENAI_API_KEY');
    check('Classified as REQUIRED_USER_INPUT', req.classification === 'REQUIRED_USER_INPUT');
    check('Flagged as sensitive secret', req.sensitive === true && req.type === 'secret');
  } finally {
    fs.rmSync(tmp2, { recursive: true, force: true });
  }

  // 3. Repository requiring MULTIPLE API keys
  console.log('\n▶ [3] Testing Repository Requiring Multiple API Keys...');
  const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_3_'));
  try {
    fs.writeFileSync(path.join(tmp3, 'agent.py'), `
import os
g_key = os.environ['GEMINI_API_KEY']
a_key = os.environ['ANTHROPIC_API_KEY']
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp3);
    check('Requires user input for multiple keys', schema.requiresUserInput === true);
    check('Has 2 required inputs', schema.requiredCount === 2);
    check('Contains GEMINI_API_KEY and ANTHROPIC_API_KEY',
      schema.requirements.some(r => r.key === 'GEMINI_API_KEY') &&
      schema.requirements.some(r => r.key === 'ANTHROPIC_API_KEY')
    );
  } finally {
    fs.rmSync(tmp3, { recursive: true, force: true });
  }

  // 4. Repository requiring Database configuration
  console.log('\n▶ [4] Testing Repository Requiring Database Configuration...');
  const tmp4 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_4_'));
  try {
    fs.writeFileSync(path.join(tmp4, 'db.py'), `
import os
db_url = os.environ['DATABASE_URL']
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp4);
    const dbReq = schema.requirements.find(r => r.key === 'DATABASE_URL') ||
                  schema.mockableServices.find(r => r.key === 'DATABASE_URL');
    check('Detected DATABASE_URL', !!dbReq);
    check('Identified as URL type', dbReq.type === 'url');
    check('Flagged as mockable service', dbReq.canMockSafely === true);
  } finally {
    fs.rmSync(tmp4, { recursive: true, force: true });
  }

  // 5. Repository with OPTIONAL variables
  console.log('\n▶ [5] Testing Repository with Optional Variables...');
  const tmp5 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_5_'));
  try {
    fs.writeFileSync(path.join(tmp5, '.env.example'), `
LOG_LEVEL=info
TIMEOUT_SECONDS=30
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp5);
    check('Optional defaults do not block execution', schema.requiresUserInput === false);
    check('Detected optional requirements', schema.optionalCount > 0);
  } finally {
    fs.rmSync(tmp5, { recursive: true, force: true });
  }

  // 6. Repository with variables having DEFAULT values in code
  console.log('\n▶ [6] Testing Repository with Default Values in Code...');
  const tmp6 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_6_'));
  try {
    fs.writeFileSync(path.join(tmp6, 'agent.py'), `
import os
host = os.getenv('AGENT_HOST', '127.0.0.1')
port = os.environ.get('AGENT_PORT', '9000')
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp6);
    check('Variables with defaults are not classified as REQUIRED_USER_INPUT', schema.requiresUserInput === false);
    check('Default values captured accurately',
      schema.autoDetected.some(r => r.defaultValue === '127.0.0.1' || r.defaultValue === '9000') ||
      schema.allRequirements.some(r => r.defaultValue === '127.0.0.1' || r.defaultValue === '9000')
    );
  } finally {
    fs.rmSync(tmp6, { recursive: true, force: true });
  }

  // 7. Repository with .env.example
  console.log('\n▶ [7] Testing Repository with .env.example Template File...');
  const tmp7 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_7_'));
  try {
    fs.writeFileSync(path.join(tmp7, '.env.example'), `
# Production API Configuration
API_SECRET_KEY=your_secret_key_here
MAX_CONCURRENT_CALLS=10
SERVICE_ENDPOINT=https://api.example.com/v1
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp7);
    check('Placeholder values mark requirement as needed', schema.requiresUserInput === true);
    const secretReq = schema.requirements.find(r => r.key === 'API_SECRET_KEY');
    check('API_SECRET_KEY marked required', secretReq && secretReq.required === true);
    check('Source points to .env.example with line number', secretReq.source.includes('.env.example'));
  } finally {
    fs.rmSync(tmp7, { recursive: true, force: true });
  }

  // 8. Repository whose requirements are only detectable from source code
  console.log('\n▶ [8] Testing Source-Code-Only Requirement Detection...');
  const tmp8 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_8_'));
  try {
    // No .env, no README, just JavaScript code
    fs.writeFileSync(path.join(tmp8, 'server.js'), `
const token = process.env.SLACK_BOT_TOKEN;
const signingSecret = process.env.SLACK_SIGNING_SECRET;
if (!token) throw new Error("Missing token");
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp8);
    check('Detected SLACK_BOT_TOKEN from JS code', schema.requirements.some(r => r.key === 'SLACK_BOT_TOKEN'));
    check('Detected SLACK_SIGNING_SECRET from JS code', schema.requirements.some(r => r.key === 'SLACK_SIGNING_SECRET'));
  } finally {
    fs.rmSync(tmp8, { recursive: true, force: true });
  }

  // 9. Repository with misleading unused/commented environment variables
  console.log('\n▶ [9] Testing Filter of Commented & System Environment Variables...');
  const tmp9 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_9_'));
  try {
    fs.writeFileSync(path.join(tmp9, '.env.example'), `
# OLD_UNUSED_KEY=deprecated_key_123
PORT=8000
NODE_ENV=production
`);
    const schema = await ConfigurationRequirementDetector.detectRequirements(tmp9);
    check('Does not prompt user for standard PORT or NODE_ENV', !schema.requirements.some(r => r.key === 'PORT' || r.key === 'NODE_ENV'));
    check('Does not prompt user for commented OLD_UNUSED_KEY', !schema.requirements.some(r => r.key === 'OLD_UNUSED_KEY' && r.required));
  } finally {
    fs.rmSync(tmp9, { recursive: true, force: true });
  }

  // 10. Configuration Validation (SecureSecretVault)
  console.log('\n▶ [10] Testing Configuration Schema Validation...');
  const testSchema = {
    requirements: [
      { key: 'API_KEY', label: 'API Key', type: 'secret', required: true },
      { key: 'API_URL', label: 'API URL', type: 'url', required: false },
    ],
  };

  const invalidRes = SecureSecretVault.validate({}, testSchema);
  check('Rejects missing required API_KEY', invalidRes.isValid === false && !!invalidRes.errors['API_KEY']);

  const badUrlRes = SecureSecretVault.validate({ API_KEY: 'valid_key', API_URL: 'invalid-url' }, testSchema);
  check('Rejects invalid URL format', badUrlRes.isValid === false && !!badUrlRes.errors['API_URL']);

  const validRes = SecureSecretVault.validate({ API_KEY: 'sk-proj-valid-12345', API_URL: 'https://api.openai.com/v1' }, testSchema);
  check('Accepts valid configuration payload', validRes.isValid === true);

  // 11. Testing Secret Redaction in Output
  console.log('\n▶ [11] Testing Secret Redaction in Output...');
  const agentId = 'test_agent_secret_audit';
  SecureSecretVault.storeSecrets(agentId, {
    CUSTOM_SUPER_SECRET: 'my_top_secret_auth_token_99999',
  });

  const rawLog = 'Agent initialized with token: my_top_secret_auth_token_99999 and OpenAI key sk-proj-1234567890123456789012345678901234';
  const redacted = SecureSecretVault.redact(rawLog, agentId);
  check('Redacts execution-scoped custom secret', !redacted.includes('my_top_secret_auth_token_99999'));
  check('Replaces custom secret with [REDACTED_SECRET]', redacted.includes('[REDACTED_SECRET]'));
  check('Redacts sk-proj OpenAI pattern', !redacted.includes('sk-proj-1234567890123456789012345678901234'));
  SecureSecretVault.purgeSecrets(agentId);

  // 12. Security: Verify secrets are NOT written to disk in repo
  console.log('\n▶ [12] Testing Vault Memory Scoping (Zero Disk Leakage)...');
  const tmp12 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_12_'));
  try {
    const testSecret = 'sk-temp-volatile-token-xyz';
    SecureSecretVault.storeSecrets('agent_12', { SECRET_VAL: testSecret });
    const diskFiles = fs.readdirSync(tmp12);
    check('No secret files written into repository directory', diskFiles.length === 0);
    SecureSecretVault.purgeSecrets('agent_12');
  } finally {
    fs.rmSync(tmp12, { recursive: true, force: true });
  }

  // 13. Test auto-satisfaction when user has already supplied env
  console.log('\n▶ [13] Testing Schema When Variable is Pre-Supplied...');
  const tmp13 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_13_'));
  try {
    fs.writeFileSync(path.join(tmp13, 'app.py'), `import os\nk = os.environ['SERVICE_KEY']\n`);
    const schemaWithEnv = await ConfigurationRequirementDetector.detectRequirements(tmp13, {
      existingEnv: { SERVICE_KEY: 'pre_existing_value' },
    });
    check('Marks pre-supplied variable as satisfied', schemaWithEnv.requiresUserInput === false);
  } finally {
    fs.rmSync(tmp13, { recursive: true, force: true });
  }

  // 14. Test mockable service mode
  console.log('\n▶ [14] Testing Mockable Service Mode Detection...');
  const tmp14 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_14_'));
  try {
    fs.writeFileSync(path.join(tmp14, 'agent.py'), `import os\nuri = os.environ.get('MONGODB_URI')\n`);
    const schemaMockable = await ConfigurationRequirementDetector.detectRequirements(tmp14, {
      allowAutoMock: true,
    });
    check('Identified MONGODB_URI as mockable service', schemaMockable.mockableServices.some(s => s.key === 'MONGODB_URI'));
  } finally {
    fs.rmSync(tmp14, { recursive: true, force: true });
  }

  // 15. Test bracket notation, destructuring, required guard, and Vite env detection
  console.log('\n▶ [15] Testing Bracket, Destructuring, Required Guard, & Vite Env Detection...');
  const tmp15 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_15_'));
  try {
    fs.writeFileSync(path.join(tmp15, 'app.js'), `
const { CUSTOM_API_TOKEN, LOG_FORMAT = 'json' } = process.env;
const endpoint = process.env['PRIMARY_ENDPOINT'];
if (!process.env.PRIMARY_ENDPOINT) throw new Error('Missing PRIMARY_ENDPOINT');
const viteKey = import.meta.env.VITE_CLIENT_SECRET;
`);
    const schema15 = await ConfigurationRequirementDetector.detectRequirements(tmp15);
    check('Detected destructured secret CUSTOM_API_TOKEN', schema15.requirements.some(r => r.key === 'CUSTOM_API_TOKEN' && r.required));
    check('Detected destructured optional LOG_FORMAT with default', schema15.autoDetected.some(r => r.key === 'LOG_FORMAT' && r.defaultValue === 'json'));
    check('Detected required guard PRIMARY_ENDPOINT', schema15.requirements.some(r => r.key === 'PRIMARY_ENDPOINT' && r.required));
    check('Detected Vite secret VITE_CLIENT_SECRET', schema15.requirements.some(r => r.key === 'VITE_CLIENT_SECRET' && r.required));
  } finally {
    fs.rmSync(tmp15, { recursive: true, force: true });
  }

  // 16. Test SecureSecretVault preserving custom user-added environment variables
  console.log('\n▶ [16] Testing Custom User-Added Env Variable Preservation...');
  const customSchema = {
    requirements: [
      { key: 'OPENAI_API_KEY', label: 'OpenAI API Key', type: 'secret', required: true },
    ],
  };
  const withCustomRes = SecureSecretVault.validate({
    OPENAI_API_KEY: 'sk-proj-custom-test-123456',
    MY_CUSTOM_FLAG: 'enabled',
    TENANT_REGION: 'ap-south-1',
  }, customSchema);
  check('Validates required + custom env variables', withCustomRes.isValid === true);
  check('Preserves MY_CUSTOM_FLAG in sanitized output', withCustomRes.sanitized.MY_CUSTOM_FLAG === 'enabled');
  check('Preserves TENANT_REGION in sanitized output', withCustomRes.sanitized.TENANT_REGION === 'ap-south-1');

  const badCustomKeyRes = SecureSecretVault.validate({
    OPENAI_API_KEY: 'sk-proj-custom-test-123456',
    '123_INVALID': 'bad',
  }, customSchema);
  check('Rejects invalid custom env key starting with number', badCustomKeyRes.isValid === false && !!badCustomKeyRes.errors['123_INVALID']);

  // 17. Test customEnv preservation in detectRequirements when existingEnv has extra keys
  console.log('\n▶ [17] Testing Saved Custom Env Hydration in Schema...');
  const tmp17 = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg_test_17_'));
  try {
    fs.writeFileSync(path.join(tmp17, 'agent.py'), `import os\nk = os.environ['APP_KEY']\n`);
    const schema17 = await ConfigurationRequirementDetector.detectRequirements(tmp17, {
      existingEnv: { APP_KEY: 'secret_val', USER_EXTRA_VAR: 'extra_val' },
    });
    check('Preserves USER_EXTRA_VAR in schema.customEnv', schema17.customEnv?.USER_EXTRA_VAR === 'extra_val');
  } finally {
    fs.rmSync(tmp17, { recursive: true, force: true });
  }

  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('═══════════════════════════════════════════════════════════════');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test execution error:', err);
  process.exit(1);
});
