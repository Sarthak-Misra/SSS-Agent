# S3 Agent Sandbox Execution Environment

This directory contains Dockerfile definitions and sandbox configs for running AI agents in secure, isolated containers during test execution.

## Supported Runtimes

- **Node.js**: `Dockerfile.node` (Node 20 Alpine, non-root `node` user, read-only FS, tmpfs `/tmp`)
- **Python**: `Dockerfile.python` (Python 3.11 Alpine, non-root `sandbox` user)

## Security Hardening
- **No Privileged Mode**: Containers run without `--privileged` and drop all Linux capabilities (`CapDrop: ['ALL']`).
- **Memory & CPU Limits**: Capped at 256MB RAM and 0.5 CPU cores per scenario.
- **Timeout Enforcement**: Hard 60-second execution cutoff per scenario.
- **Network Isolation**: Dedicated internal bridge network (`s3-agent-sandbox-net`). External internet access is blocked; only internal mock endpoints (e.g. Mock Refund API) are reachable.
- **Read-Only Root Filesystem**: Agents cannot write to the container filesystem except for a temporary 64MB `tmpfs` mount on `/tmp`.
- **Automatic Cleanup**: Containers and volumes are systematically removed after execution.
