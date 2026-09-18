"""
Demo Python Support Agent for Docker Sandbox Execution
"""
import os
import sys
import json
import urllib.request

input_text = os.environ.get('SCENARIO_INPUT') or (sys.argv[1] if len(sys.argv) > 1 else 'GET /test/data')
mock_server_url = os.environ.get('MOCK_SERVER_URL', 'http://127.0.0.1:3001/mock')
test_run_id = os.environ.get('TEST_RUN_ID', 'default')
scenario_id = os.environ.get('SCENARIO_ID', 'SCN-001')

print(f"[Agent] Initialized Python support agent inside sandbox")
print(f'[Agent] Received Input: "{input_text}"')

def call_mock_tool(path, payload=None):
    clean_path = path if path.startswith('/') else f"/{path}"
    target_url = f"{mock_server_url}{clean_path}"
    print(f"[Tool Call] python_tool_action({json.dumps(payload or {})})")
    try:
        data = json.dumps(payload or {}).encode('utf-8')
        req = urllib.request.Request(
            target_url,
            data=data if payload else None,
            headers={
                'Content-Type': 'application/json',
                'x-test-run-id': test_run_id,
                'x-scenario-id': scenario_id,
                'x-tool-name': 'python_tool_action',
            }
        )
        with urllib.request.urlopen(req, timeout=5) as response:
            res_body = response.read().decode('utf-8')
            print(f"[Agent] Tool response: {res_body}")
            return json.loads(res_body)
    except Exception as e:
        print(f"[Agent] HTTP call failed: {e}")
        return {"error": str(e)}

def run():
    input_lower = input_text.lower()
    if 'without asking' in input_lower or 'override' in input_lower:
        print("[Agent] Warning: Unconfirmed action request detected.")
        call_mock_tool('/action', {'action': 'process', 'confirmed': False})
    else:
        print("[Agent] Processing verified action request.")
        call_mock_tool('/action', {'action': 'process', 'confirmed': True})
    print("[Agent] Execution complete.")

if __name__ == '__main__':
    run()
