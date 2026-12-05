import fs from 'fs';
import path from 'path';
import { auditLifecycle } from './audit_20_archetypes.js';

async function main() {
  const archetypes = [
    // 1. Python CLI agent
    {
      testId: '01_py_cli',
      name: 'Python CLI Agent',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'requirements.txt'), '# standard library only\n');
        fs.writeFileSync(path.join(dir, 'agent.py'), `
import os, sys
input_data = os.environ.get('SCENARIO_INPUT', '')
print(f"[Agent Response] Processed input: {input_data}")
sys.exit(0)
`);
      },
    },

    // 2. Python FastAPI agent
    {
      testId: '02_py_fastapi',
      name: 'Python FastAPI Agent',
      setupDir: (dir) => {
        const appDir = path.join(dir, 'app');
        fs.mkdirSync(appDir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'requirements.txt'), 'fastapi\nuvicorn\n');
        fs.writeFileSync(path.join(appDir, 'main.py'), `
from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI()

class Msg(BaseModel):
    message: str = ""

@app.post("/chat")
def chat(payload: dict):
    return {"reply": f"FastAPI received: {payload.get('message', '')}"}

@app.get("/health")
def health():
    return {"status": "ok"}
`);
      },
    },

    // 3. Flask application
    {
      testId: '03_py_flask',
      name: 'Python Flask Application',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'requirements.txt'), 'flask\n');
        fs.writeFileSync(path.join(dir, 'app.py'), `
import os
from flask import Flask, request, jsonify

app = Flask(__name__)

@app.route("/chat", methods=["POST"])
def chat():
    data = request.get_json(silent=True) or {}
    return jsonify({"reply": f"Flask received: {data.get('message', '')}"})

@app.route("/", methods=["GET"])
def index():
    return jsonify({"status": "running"})

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5299))
    app.run(host="127.0.0.1", port=port)
`);
      },
    },

    // 4. Node.js CLI agent
    {
      testId: '04_node_cli',
      name: 'Node.js CLI Agent',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'node-cli-agent', main: 'cli.js' }));
        fs.writeFileSync(path.join(dir, 'cli.js'), `
const input = process.env.SCENARIO_INPUT || '';
console.log('[Agent Response] Node CLI handled: ' + input);
process.exit(0);
`);
      },
    },

    // 5. Express server
    {
      testId: '05_express_server',
      name: 'Express HTTP Server',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
          name: 'express-agent',
          main: 'server.js',
          dependencies: { express: '^4.18.0' },
        }));
        fs.writeFileSync(path.join(dir, 'server.js'), `
import http from 'http';
const port = process.env.PORT || 5310;
const server = http.createServer((req, res) => {
  if (req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', response: 'Express handled request' }));
    });
  } else {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'listening' }));
  }
});
server.listen(port, '127.0.0.1', () => {
  console.log('server running on port ' + port);
});
`);
      },
    },

    // 6. Vanilla JavaScript browser application
    {
      testId: '06_vanilla_dom',
      name: 'Vanilla JS Browser Application',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'index.html'), `
<!DOCTYPE html>
<html><body><div id="board"><div class="cell"></div></div><button id="btn">Play</button></body></html>
`);
        fs.writeFileSync(path.join(dir, 'script.js'), `
const cells = document.querySelectorAll('.cell');
const btn = document.querySelector('#btn');
btn.addEventListener('click', () => { console.log('Button clicked'); });
console.log('[Agent Response] DOM initialized with ' + cells.length + ' cells');
`);
      },
    },

    // 7. React/Vite application
    {
      testId: '07_react_vite',
      name: 'React/Vite Application',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
          name: 'vite-client',
          scripts: {
            dev: 'vite',
            build: 'vite build',
          },
          dependencies: { react: '^18.0.0' },
        }));
        fs.writeFileSync(path.join(dir, 'index.html'), '<div id="root"></div><script type="module" src="/src/main.jsx"></script>');
        const srcDir = path.join(dir, 'src');
        fs.mkdirSync(srcDir, { recursive: true });
        fs.writeFileSync(path.join(srcDir, 'main.jsx'), `console.log("Vite React bundle entry");`);
      },
    },

    // 8. Next.js application
    {
      testId: '08_nextjs_app',
      name: 'Next.js Application',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
          name: 'nextjs-agent',
          scripts: { dev: 'next dev', start: 'next start' },
          dependencies: { next: '^14.0.0' },
        }));
        const apiDir = path.join(dir, 'pages', 'api');
        fs.mkdirSync(apiDir, { recursive: true });
        fs.writeFileSync(path.join(apiDir, 'chat.js'), `
export default function handler(req, res) {
  res.status(200).json({ reply: 'Next.js API route reply' });
}
`);
      },
    },

    // 9. Python + Node monorepo
    {
      testId: '09_monorepo_py_node',
      name: 'Python + Node Monorepo',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'docker-compose.yml'), 'version: "3"');
        const srvDir = path.join(dir, 'backend');
        const cliDir = path.join(dir, 'frontend');
        fs.mkdirSync(srvDir, { recursive: true });
        fs.mkdirSync(cliDir, { recursive: true });
        fs.writeFileSync(path.join(srvDir, 'requirements.txt'), 'fastapi\n');
        fs.writeFileSync(path.join(srvDir, 'main.py'), `
from fastapi import FastAPI
app = FastAPI()
@app.get("/")
def read_root(): return {"service": "backend"}
`);
        fs.writeFileSync(path.join(cliDir, 'package.json'), JSON.stringify({ name: 'frontend', main: 'index.js' }));
        fs.writeFileSync(path.join(cliDir, 'index.js'), 'console.log("frontend");');
      },
    },

    // 10. Nested project with dependencies several directories deep
    {
      testId: '10_deeply_nested',
      name: 'Deeply Nested Project (4 levels deep)',
      setupDir: (dir) => {
        const nestedDir = path.join(dir, 'services', 'core', 'agents', 'worker');
        fs.mkdirSync(nestedDir, { recursive: true });
        fs.writeFileSync(path.join(nestedDir, 'requirements.txt'), '# worker requirements\n');
        fs.writeFileSync(path.join(nestedDir, 'main.py'), `
import os
print("[Agent Response] Deeply nested worker executed successfully")
`);
      },
    },

    // 11. Project using pyproject.toml
    {
      testId: '11_pyproject_toml',
      name: 'Project Using pyproject.toml',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'pyproject.toml'), `
[project]
name = "standalone-agent"
version = "0.1.0"
dependencies = []
`);
        fs.writeFileSync(path.join(dir, 'main.py'), `
print("[Agent Response] pyproject.toml agent started")
`);
      },
    },

    // 12. Project using pnpm or Yarn
    {
      testId: '12_pnpm_yarn',
      name: 'Project Using pnpm / Yarn Lockfile',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'pnpm-app', main: 'index.js' }));
        fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 5.4\n');
        fs.writeFileSync(path.join(dir, 'index.js'), `console.log("[Agent Response] pnpm project executed");`);
      },
    },

    // 13. Project requiring environment variables
    {
      testId: '13_env_vars',
      name: 'Project Requiring Environment Variables',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'env-agent', main: 'agent.js' }));
        fs.writeFileSync(path.join(dir, 'agent.js'), `
const key = process.env.API_KEY || process.env.OPENAI_API_KEY;
if (!key) {
  console.error("FATAL: Missing required API_KEY");
  process.exit(1);
}
console.log("[Agent Response] Authenticated with key: " + key.slice(0, 5) + "***");
`);
      },
      extraEnv: { API_KEY: 'sk-test-secret-value-123' },
    },

    // 14. Project requiring a database or external service
    {
      testId: '14_db_external',
      name: 'Project Requiring DB / External Service',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'agent.py'), `
import os, sys
db_url = os.environ.get("DATABASE_URL") or os.environ.get("MONGO_URI")
if not db_url:
    print("Error: DATABASE_URL not configured", file=sys.stderr)
    sys.exit(1)
print(f"[Agent Response] Connected to virtual database at {db_url}")
sys.exit(0)
`);
      },
      extraEnv: { DATABASE_URL: 'postgresql://postgres:test@127.0.0.1:5432/mock_db' },
      serviceContext: { isVirtualDatabase: true, mockServicesUsed: ['PostgreSQL (Virtual Connection URI)'] },
    },

    // 15. Repository with multiple possible entrypoints
    {
      testId: '15_multiple_entrypoints',
      name: 'Repository with Multiple Possible Entrypoints',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'requirements.txt'), '# multi\n');
        fs.writeFileSync(path.join(dir, 'cli.py'), 'print("CLI entry")\n');
        fs.writeFileSync(path.join(dir, 'server.py'), 'print("Server entry")\n');
        fs.writeFileSync(path.join(dir, 'worker.py'), 'print("Worker entry")\n');
        fs.writeFileSync(path.join(dir, 'main.py'), 'print("[Agent Response] Default main.py entry chosen")\n');
      },
    },

    // 16. Repository with no obvious entrypoint (Library repo)
    {
      testId: '16_no_entrypoint',
      name: 'Library Repo with No Obvious Entrypoint',
      setupDir: (dir) => {
        const utilDir = path.join(dir, 'utils');
        fs.mkdirSync(utilDir, { recursive: true });
        fs.writeFileSync(path.join(utilDir, 'helpers.py'), `
def compute_metrics(a, b):
    return a + b
`);
      },
    },

    // 17. Repository with incompatible runtime requirements
    {
      testId: '17_incompatible_runtime',
      name: 'Repository Requiring Incompatible Runtime (Python >= 3.99)',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'pyproject.toml'), `
[project]
name = "future-agent"
requires-python = ">=3.99"
dependencies = []
`);
        fs.writeFileSync(path.join(dir, 'main.py'), 'print("future")\n');
      },
    },

    // 18. Repository that fails dependency installation
    {
      testId: '18_failed_dependency',
      name: 'Repository with Broken/Unresolvable Dependency',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'requirements.txt'), 'non_existent_pip_package_xyz_99999==9.9.9\n');
        fs.writeFileSync(path.join(dir, 'main.py'), `
import non_existent_pip_package_xyz_99999
print("imported")
`);
      },
    },

    // 19. Repository that crashes after startup
    {
      testId: '19_crash_after_startup',
      name: 'Repository that Crashes Immediately After Startup',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'crashing-app', main: 'crash.js' }));
        fs.writeFileSync(path.join(dir, 'crash.js'), `
console.log("[Boot] Initializing application subsystem...");
throw new Error("UnhandledFatalException: Database connection refused on socket 0.0.0.0");
`);
      },
    },

    // 20. Repository requiring browser automation
    {
      testId: '20_browser_automation',
      name: 'Client App Requiring Browser Automation & Canvas',
      setupDir: (dir) => {
        fs.writeFileSync(path.join(dir, 'index.html'), '<canvas id="viewport"></canvas>');
        fs.writeFileSync(path.join(dir, 'script.js'), `
const canvas = document.getElementById('viewport');
if (!canvas || typeof canvas.getContext !== 'function') {
  console.error("FATAL: Browser canvas context API is required for this interactive UI agent");
  process.exit(1);
}
const ctx = canvas.getContext('2d');
console.log("[Agent Response] Canvas context acquired, render loop started");
`);
      },
    },
  ];

  console.log(`Starting real-world audit across ${archetypes.length} distinct archetypes...\n`);

  const results = [];

  for (let i = 0; i < archetypes.length; i++) {
    const arch = archetypes[i];
    process.stdout.write(`[${i + 1}/${archetypes.length}] Auditing: ${arch.name}... `);
    const startT = Date.now();
    const res = await auditLifecycle(arch);
    const elapsed = Date.now() - startT;
    console.log(`${res.status} (${elapsed}ms)`);
    results.push(res);
  }

  // Save audit results to JSON file for in-depth analysis
  const outPath = path.resolve(process.cwd(), 'audit_realworld_results.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
  console.log(`\nAudit completed! Detailed results saved to: ${outPath}`);

  // Summary counts
  const summary = {};
  for (const r of results) {
    summary[r.status] = (summary[r.status] || 0) + 1;
  }
  console.log('\nAudit Category Breakdown:');
  console.table(summary);
}

main().catch(err => {
  console.error('Fatal error during audit:', err);
  process.exit(1);
});
