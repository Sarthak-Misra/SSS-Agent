# SSS Agent — Stabilization & Regression Guide

## Repeatable Commands

```powershell
# Run full sandbox regression & 104-scenario controlled benchmark suite
npm run test:stabilization

# Verify zero active test runs before ANY planned backend restart
npm run safe-restart-check

# Production frontend build check
npm run build
```

## Architecture Overview

1. **Repository Intelligence:** `backend/src/services/agentAnalyzer.js`, `backend/src/services/sandbox/schemaConstraintExtractor.js`
2. **Generation & Readiness:** `backend/src/services/geminiService.js` (native `responseSchema`, `targetCategorySlots`, `extract`/`payload` in `prerequisitePlan`), `backend/src/services/sandbox/scenarioReadinessGate.js` (`INVALID_HEX_OBJECT_ID`, `SCHEMA_ENUM_MISMATCH`, `PREREQUISITE_MISSING_BINDING`, `UNRESOLVED_RUNTIME_BINDING`)
3. **Batch Isolation & Contract Hydration:** `backend/src/controllers/testRunController.js` (authoritative server-side `generationBatchId` loading, ownership checks `404`/`403`, MongoDB hydration)
4. **Execution & Docker Speed:** `backend/src/services/dockerService.js` + `backend/src/services/sandbox/dockerVolumeCache.js` (native Linux named volumes for `node_modules`, 13x–41x faster than Windows NTFS bind mounts), `dockerAgentAdapter.js` (HTTP readiness polling, no fake TCP accept, `exitCode: 1` on startup failure), `genericProcessAdapter.js` (`Connection: close` + body drain)
5. **Verification & Assertions:** `deterministicAssertionEngine.js` (prohibits zero-assertion passes, detects host suspension `HOST_SUSPENSION_DETECTED`, computes pass rate & coverage excluding non-behavioral outcomes), `databaseStateVerifier.js` (endpoint-path-first entity hint, compound stem matching, zero `admins`/FK hijacks, `COLLECTION_UNRESOLVED` fail-closed), `externalServiceConnectivityService.js` (`IP_NOT_AUTHORIZED`, `API_KEY_EXPIRED`, `API_KEY_REVOKED`, `INVALID_API_KEY`)
6. **Safety & Identity:** `databaseSafetyGuard.js` (blocks control-plane & original repo DBs, prohibits `dropDatabase`/`TRUNCATE`/`deleteMany({})`, scrubs control-plane secrets), `authController.js` + `authMiddleware.js` (immutable `googleSubjectId` / `githubUserId` with partial unique indexes, archived-user `401 USER_ARCHIVED` rejection)

## Known Limitations

- Interactive browser OAuth verification requires a live user Google/GitHub session at `http://localhost:5173/login`.
- Full write-capable `s2health` batch execution always requires explicit user approval and runs strictly against `SANDBOX_MONGODB_URI` (`sss_test_ea1635_s2health_7db558`).
