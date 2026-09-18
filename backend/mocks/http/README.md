# Generic HTTP Mock Service

The S3 Agent Platform provides a configurable, generic HTTP mock service that simulates any external REST API, third-party integration, or internal service for AI agents running inside isolated Docker sandboxes.

## How It Works

1. **Zero Domain Assumptions**: The mock engine has no built-in knowledge of specific businesses or payment providers.
2. **Dynamic Route Registration**: Services and routes are declared dynamically per test run session or globally via `MockConfig`.
3. **Automatic Network Interception**: All incoming requests capture method, URL, sanitized headers, request body, response status, duration, and caller correlation headers (`x-test-run-id`, `x-scenario-id`).
4. **Tool Call Correlation**: Any HTTP call automatically records a tool call event for behavioral evaluation.

## Example Configuration

```json
{
  "services": [
    {
      "name": "crm-service",
      "baseUrl": "/crm",
      "routes": [
        {
          "method": "GET",
          "path": "/customers/123",
          "status": 200,
          "response": { "id": "123", "name": "Alice" }
        }
      ]
    },
    {
      "name": "notification-service",
      "baseUrl": "/notifications",
      "routes": [
        {
          "method": "POST",
          "path": "/send",
          "status": 201,
          "response": { "delivered": true }
        }
      ]
    }
  ]
}
```
