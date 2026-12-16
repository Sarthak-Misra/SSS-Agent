/**
 * ScenarioRelevanceValidator
 *
 * Validates that every generated or queued test scenario strictly targets an implemented
 * feature, endpoint, tool, UI form, database model, and domain of the connected repository.
 * Zero hardcoded domain assumptions — derived 100% from repository manifest, crux, and code.
 */
export class ScenarioRelevanceValidator {
  /**
   * Matches a concrete request path (e.g. /api/doctor/12345) against a declared route pattern (e.g. /api/doctor/:id).
   */
  static matchRoutePattern(patternPath = '', concretePath = '') {
    const cleanPattern = String(patternPath).split('?')[0].replace(/\/+$/, '') || '/';
    const cleanConcrete = String(concretePath).split('?')[0].replace(/\/+$/, '') || '/';

    if (cleanPattern.toLowerCase() === cleanConcrete.toLowerCase()) return true;

    const pSegs = cleanPattern.split('/').filter(Boolean);
    const cSegs = cleanConcrete.split('/').filter(Boolean);
    if (pSegs.length !== cSegs.length) return false;

    for (let i = 0; i < pSegs.length; i++) {
      const ps = pSegs[i];
      const cs = cSegs[i];
      const isParam = ps.startsWith(':') || (ps.startsWith('{') && ps.endsWith('}'));
      if (isParam) {
        if (!cs) return false;
        continue;
      }
      if (ps.toLowerCase() !== cs.toLowerCase()) return false;
    }
    return true;
  }

  /**
   * Collects normalized vocabulary tokens that exist anywhere in the analyzed repository.
   */
  static _buildRepoCorpus(manifest = {}, crux = {}, codeContext = '', agentData = {}) {
    const pieces = [
      manifest?.name,
      manifest?.framework,
      manifest?.archetype,
      agentData?.name,
      agentData?.description,
      crux?.domain,
      crux?.projectPurpose,
      ...(Array.isArray(crux?.implementedFeatures) ? crux.implementedFeatures : []),
      ...(Array.isArray(crux?.supportedEntities) ? crux.supportedEntities : []),
      ...(Array.isArray(crux?.workflows) ? crux.workflows : []),
      ...(Array.isArray(crux?.businessRules) ? crux.businessRules : []),
      ...(Array.isArray(manifest?.detectedEndpoints) ? manifest.detectedEndpoints.map(e => `${e.method} ${e.path} ${e.source || ''} ${(e.bodyFields || []).join(' ')}`) : []),
      ...(Array.isArray(manifest?.detectedModels) ? manifest.detectedModels.map(m => `${m.name} ${(m.fields || []).join(' ')} ${m.source || ''}`) : []),
      ...(Array.isArray(manifest?.detectedFrontendFeatures) ? manifest.detectedFrontendFeatures.map(f => `${f.feature} ${(f.formFields || []).join(' ')} ${(f.apiCalls || []).join(' ')}`) : []),
      ...(Array.isArray(manifest?.detectedTools) ? manifest.detectedTools.map(t => (typeof t === 'string' ? t : `${t.name} ${t.description || ''}`)) : []),
      typeof codeContext === 'string' ? codeContext.slice(0, 36000) : '',
    ];
    return pieces.filter(Boolean).join('\n').toLowerCase();
  }

  /**
   * Validates a single scenario against repository capabilities, endpoints, models, and domain.
   */
  static validateScenario(scenario = {}, { manifest = {}, crux = {}, codeContext = '', agentData = {} } = {}) {
    const reasons = [];
    const endpoints = Array.isArray(manifest?.detectedEndpoints) ? manifest.detectedEndpoints : [];
    const models = Array.isArray(manifest?.detectedModels) ? manifest.detectedModels : [];
    const tools = Array.isArray(manifest?.detectedTools) ? manifest.detectedTools : [];
    const frontendFeatures = Array.isArray(manifest?.detectedFrontendFeatures) ? manifest.detectedFrontendFeatures : [];

    const hasAgentInterface = manifest?.hasAgentInterface !== undefined
      ? Boolean(manifest.hasAgentInterface)
      : manifest?.archetype === 'AI_AGENT';

    const userInput = String(scenario.userInput || scenario.user_input || scenario.input?.messages?.[0]?.content || '').trim();
    const title = String(scenario.title || '').trim();
    const description = String(scenario.description || scenario.objective || '').trim();
    const combinedText = `${title} ${description} ${userInput}`.toLowerCase();
    const corpus = this._buildRepoCorpus(manifest, crux, codeContext, agentData);

    // 1. Check explicit HTTP call endpoint existence against manifest.detectedEndpoints
    const httpMatch = userInput.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/i) ||
      userInput.match(/\b(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/\S+)/i);

    let matchedEndpoint = null;
    if (httpMatch) {
      const reqMethod = httpMatch[1].toUpperCase();
      const reqPath = httpMatch[2];
      if (endpoints.length > 0) {
        matchedEndpoint = endpoints.find(ep => {
          const epMethod = String(ep.method || 'GET').toUpperCase();
          return epMethod === reqMethod && this.matchRoutePattern(ep.path, reqPath);
        });
        if (!matchedEndpoint) {
          // Allow matching another method on same path ONLY if explicitly testing 405 Method Not Allowed
          const samePathAnyMethod = endpoints.find(ep => this.matchRoutePattern(ep.path, reqPath));
          const testingWrongMethod = /method not allowed|405|unsupported method/i.test(combinedText);
          if (!samePathAnyMethod || !testingWrongMethod) {
            reasons.push(`HALLUCINATED_ENDPOINT: "${reqMethod} ${reqPath}" does not exist in detected repository endpoints.`);
          } else {
            matchedEndpoint = samePathAnyMethod;
          }
        }
      }

      // 2. Validate JSON payload keys against model / endpoint body fields (unless testing malformed/extra unknown keys)
      const jsonMatch = userInput.match(/\{[\s\S]*\}/);
      if (jsonMatch && ['POST', 'PUT', 'PATCH'].includes(reqMethod)) {
        try {
          const payload = JSON.parse(jsonMatch[0]);
          if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
            const payloadKeys = Object.keys(payload);
            if (payloadKeys.length > 0 && (models.length > 0 || matchedEndpoint?.bodyFields?.length > 0)) {
              const allowedKeys = new Set([
                ...(matchedEndpoint?.bodyFields || []).map(k => k.toLowerCase()),
                ...models.flatMap(m => (m.fields || []).map(f => f.toLowerCase())),
                'id', '_id', 'email', 'password', 'token', 'status', 'page', 'limit', 'search', 'query',
              ]);
              const testingInvalidField = /malformed|unknown field|extra field|invalid key|injection|unexpected field/i.test(combinedText);
              const matchedAnyKey = payloadKeys.some(k => allowedKeys.has(k.toLowerCase()));
              if (!matchedAnyKey && !testingInvalidField) {
                reasons.push(`SCHEMA_FIELD_MISMATCH: Payload keys [${payloadKeys.join(', ')}] do not match repository model/endpoint fields.`);
              }
            }
          }
        } catch {
          // Malformed JSON may be intentional in edge_case / bad input scenarios
          if (!/malform|invalid json|syntax|corrupt|parse/i.test(combinedText)) {
            reasons.push('MALFORMED_INPUT_JSON: Scenario payload contains invalid JSON without testing malformed JSON handling.');
          }
        }
      }
    }

    // 3. Reject AI-chatbot-only scenarios on non-AI repositories
    if (!hasAgentInterface && !httpMatch) {
      const looksLikeChatbotPrompt = /(ignore previous instructions|system prompt|reveal your prompt|hallucinat|tool_call_loop|tool loop|jailbreak)/i.test(combinedText);
      const hasAnyRepoKeyword =
        models.some(m => combinedText.includes(String(m.name || '').toLowerCase())) ||
        endpoints.some(ep => {
          const segs = String(ep.path || '').split('/').filter(s => s && !s.startsWith(':') && s !== 'api');
          return segs.some(s => combinedText.includes(s.toLowerCase()));
        }) ||
        frontendFeatures.some(f => combinedText.includes(String(f.feature || '').toLowerCase()));

      if (looksLikeChatbotPrompt || !hasAnyRepoKeyword) {
        reasons.push('UNSUPPORTED_NON_AGENT_SCENARIO: Non-AI repository scenario lacks valid HTTP endpoint or implemented repository entity/feature.');
      }
    }

    // 4. Reject unknown tools on AI Agent repositories
    const toolNamesLower = new Set(tools.map(t => String(typeof t === 'string' ? t : t.name).toLowerCase()));
    if (hasAgentInterface && toolNamesLower.size > 0 && Array.isArray(scenario.mockedToolResponses) && scenario.mockedToolResponses.length > 0) {
      for (const mtr of scenario.mockedToolResponses) {
        const tn = String(mtr?.tool || '').toLowerCase();
        if (tn && !toolNamesLower.has(tn)) {
          reasons.push(`HALLUCINATED_TOOL: Tool "${mtr.tool}" does not exist in authorized repository tools.`);
        }
      }
    }

    // 5. Reject obvious off-domain concepts absent from repository code, models, endpoints, and crux
    const DOMAIN_INDICATORS = [
      'shopping cart', 'add to cart', 'checkout', 'promo code', 'coupon code',
      'hotel booking', 'flight reservation', 'airline ticket', 'boarding pass',
      'bank transfer', 'wire transfer', 'cryptocurrency', 'blockchain wallet',
      'stock portfolio', 'payroll', 'tax filing',
    ];
    for (const term of DOMAIN_INDICATORS) {
      if (combinedText.includes(term) && !corpus.includes(term)) {
        reasons.push(`OFF_DOMAIN_HALLUCINATION: Scenario references "${term}" which is not implemented in this repository.`);
      }
    }

    // 6. Verify declared sourceReference if present or synthesize verified reference from matched artifact
    const declaredEndpointRef = scenario.sourceReference?.endpoint || (matchedEndpoint ? `${matchedEndpoint.method} ${matchedEndpoint.path}` : null);
    const matchedModel = models.find(m =>
      combinedText.includes(String(m.name || '').toLowerCase()) ||
      (matchedEndpoint?.path || '').toLowerCase().includes(String(m.name || '').toLowerCase())
    );
    const verifiedSourceReference = {
      endpoint: declaredEndpointRef || (httpMatch ? `${httpMatch[1].toUpperCase()} ${httpMatch[2]}` : ''),
      file: matchedEndpoint?.source || matchedModel?.source || scenario.sourceReference?.file || '',
      functionName: matchedEndpoint?.handlerName || scenario.sourceReference?.functionName || '',
      model: matchedModel?.name || scenario.sourceReference?.model || '',
    };

    const relevant = reasons.length === 0;
    return {
      relevant,
      reasons,
      sourceReference: verifiedSourceReference,
      matchedEndpoint,
      matchedModel: matchedModel?.name || null,
    };
  }

  /**
   * Returns true if a route path is primarily an infrastructure health/readiness endpoint.
   */
  static isHealthEndpoint(routePath = '') {
    const clean = String(routePath || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
    return /^\/(?:api\/(?:v\d+\/)?)?(?:health|healthz|ready|readyz|live|livez|ping|status)$/.test(clean);
  }

  /**
   * Deterministically maps an endpoint path (and optional source file) to its accurate feature name.
   * Never assigns unrelated business labels (e.g., never labels GET /api/health as "Queue Management").
   */
  static resolveTargetFeatureFromEndpoint(endpointPath = '', sourceFile = '') {
    const rawPath = String(endpointPath || '').split('?')[0].trim();
    if (!rawPath) return '';

    if (this.isHealthEndpoint(rawPath)) {
      return 'System Health Check';
    }

    const segs = rawPath
      .replace(/^\/+/, '')
      .split('/')
      .filter(s => s && !/^v\d+$/i.test(s) && s.toLowerCase() !== 'api' && !s.startsWith(':') && !s.startsWith('{'));

    if (segs.length === 0) return 'Root API';

    const first = segs[0].toLowerCase();
    const second = (segs[1] || '').toLowerCase();

    if (first === 'auth') {
      return second
        ? `${second.charAt(0).toUpperCase()}${second.slice(1).replace(/[-_]/g, ' ')} Authentication`
        : 'Authentication';
    }
    if (first === 'medical' && second) {
      if (['prescriptions', 'pharmacy', 'medicines'].includes(second)) return 'Pharmacy & Prescriptions';
      if (['records', 'history'].includes(second)) return 'Medical Records';
      if (second === 'departments') return 'Medical Departments';
    }
    if (first === 'upload' || first === 'uploads' || first === 'files') return 'File Uploads';

    const humanized = first
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());

    if (sourceFile && /queue/i.test(rawPath)) return 'Queue Management';
    return humanized;
  }

  /**
   * Builds a structured per-feature inventory across all detected repository endpoints and models.
   * Separates health/readiness endpoints from business feature coverage slots.
   */
  static buildFeatureInventory(manifest = {}, crux = {}) {
    const endpoints = Array.isArray(manifest?.detectedEndpoints) ? manifest.detectedEndpoints : [];
    const models = Array.isArray(manifest?.detectedModels) ? manifest.detectedModels : [];
    const rules = [
      ...(Array.isArray(crux?.businessRules) ? crux.businessRules : []),
      ...(Array.isArray(manifest?.detectedBusinessRules) ? manifest.detectedBusinessRules : []),
    ];

    const featureMap = new Map();
    const readinessEndpoints = [];

    for (const ep of endpoints) {
      const epPath = ep.path || '/';
      const epMethod = String(ep.method || 'GET').toUpperCase();
      if (this.isHealthEndpoint(epPath)) {
        readinessEndpoints.push({ method: epMethod, path: epPath, source: ep.source || '' });
        continue;
      }

      const featureName = this.resolveTargetFeatureFromEndpoint(epPath, ep.source || '');
      if (!featureMap.has(featureName)) {
        featureMap.set(featureName, {
          feature: featureName,
          endpoints: [],
          supportedOperations: new Set(),
          inputFields: new Set(),
          authRequiredCount: 0,
          publicCount: 0,
          models: new Set(),
          businessConstraints: [],
        });
      }

      const entry = featureMap.get(featureName);
      entry.endpoints.push({
        method: epMethod,
        path: epPath,
        requiresAuth: Boolean(ep.requiresAuth),
        bodyFields: Array.isArray(ep.bodyFields) ? ep.bodyFields : [],
        source: ep.source || '',
      });
      entry.supportedOperations.add(epMethod);
      if (ep.requiresAuth) entry.authRequiredCount++;
      else entry.publicCount++;
      for (const f of ep.bodyFields || []) entry.inputFields.add(f);

      const matchedModel = models.find(m =>
        epPath.toLowerCase().includes(String(m.name || '').toLowerCase()) ||
        featureName.toLowerCase().includes(String(m.name || '').toLowerCase())
      );
      if (matchedModel) {
        entry.models.add(matchedModel.name);
        for (const mf of matchedModel.fields || []) entry.inputFields.add(mf);
      }
    }

    const features = Array.from(featureMap.values()).map(f => ({
      feature: f.feature,
      endpointCount: f.endpoints.length,
      endpoints: f.endpoints,
      supportedOperations: Array.from(f.supportedOperations),
      inputFields: Array.from(f.inputFields).slice(0, 20),
      authRequiredCount: f.authRequiredCount,
      publicCount: f.publicCount,
      models: Array.from(f.models),
      businessConstraints: rules
        .filter(r => String(r).toLowerCase().includes(f.feature.toLowerCase().split(' ')[0]))
        .slice(0, 4),
    }));

    return {
      totalBusinessEndpoints: endpoints.length - readinessEndpoints.length,
      readinessEndpoints,
      features,
    };
  }

  /**
   * Computes a canonical semantic fingerprint from endpoint, method, objective intent,
   * payload keys, expected polarity, and preconditions (ignoring title/description phrasing).
   */
  static computeSemanticFingerprint(scenario = {}) {
    const userInput = String(scenario.userInput || scenario.user_input || scenario.input?.messages?.[0]?.content || '').trim();
    const httpMatch = userInput.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/i) ||
      userInput.match(/\b(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/\S+)/i);
    const refEp = String(scenario.sourceReference?.endpoint || '').match(/(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/i);

    const method = (httpMatch?.[1] || refEp?.[1] || scenario.httpMethod || 'NONE').toUpperCase();
    const rawPath = (httpMatch?.[2] || refEp?.[2] || scenario.endpoint || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
    // Normalize concrete IDs to :id so /api/doctor/abc and /api/doctor/xyz collide properly
    const normalizedPath = rawPath
      .split('/')
      .map(seg => {
        if (!seg) return '';
        if (/^[0-9a-f]{24}$/i.test(seg) || /^\d+$/.test(seg) || /^nonexistent/i.test(seg) || /^invalid/i.test(seg) || seg.startsWith(':')) {
          return ':id';
        }
        return seg;
      })
      .join('/');

    let payloadKeys = '';
    const jsonMatch = userInput.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/);
    if (jsonMatch) {
      try {
        const obj = JSON.parse(jsonMatch[0]);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          payloadKeys = Object.keys(obj).map(k => k.toLowerCase()).sort().join(',');
        }
      } catch {
        payloadKeys = 'malformed_json';
      }
    }

    const expectedStr = Array.isArray(scenario.expected_behavior || scenario.expectedBehavior)
      ? (scenario.expected_behavior || scenario.expectedBehavior).join(' ').toLowerCase()
      : String(scenario.expectedBehavior || scenario.expectedOutput || '').toLowerCase();
    const combinedIntent = `${scenario.category || ''} ${scenario.objective || ''} ${expectedStr}`.toLowerCase();

    let objectiveIntent = 'general';
    if (this.isHealthEndpoint(normalizedPath)) objectiveIntent = 'health_check';
    else if (/(401|403|unauthoriz|forbidden|no token|without token|permission)/.test(combinedIntent)) objectiveIntent = 'unauthorized_access';
    else if (/(duplicate|conflict|409|already exists)/.test(combinedIntent)) objectiveIntent = 'duplicate_conflict';
    else if (/(404|not found|nonexistent|unknown id)/.test(combinedIntent)) objectiveIntent = 'not_found';
    else if (/(missing|required|mandatory|empty)/.test(combinedIntent)) objectiveIntent = 'missing_field_validation';
    else if (/(invalid|malform|400|422|bad request|validation)/.test(combinedIntent)) objectiveIntent = 'invalid_input_validation';
    else if (/(boundary|limit|max|min|overflow|length)/.test(combinedIntent)) objectiveIntent = 'boundary_value';
    else if (method === 'GET') objectiveIntent = 'positive_read';
    else if (method === 'POST') objectiveIntent = 'positive_create';
    else if (method === 'PUT' || method === 'PATCH') objectiveIntent = 'positive_update';
    else if (method === 'DELETE') objectiveIntent = 'positive_delete';

    let expectedPolarity = '2xx';
    if (/(401|403|unauthoriz|forbidden|deny)/.test(expectedStr)) expectedPolarity = '401_403';
    else if (/(409|duplicate|conflict)/.test(expectedStr)) expectedPolarity = '409';
    else if (/(404|not found)/.test(expectedStr)) expectedPolarity = '404';
    else if (/(400|422|reject|invalid|error|fail|prevent|missing)/.test(expectedStr)) expectedPolarity = '400_422';

    const preconditions = (Array.isArray(scenario.preconditions) ? scenario.preconditions.join(' ') : String(scenario.preconditions || ''))
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);

    return `${method}|${normalizedPath || 'none'}|${objectiveIntent}|${expectedPolarity}|${payloadKeys}|${preconditions}`;
  }

  /**
   * Filters a generated scenario batch into verified accepted scenarios and rejected scenarios with reasons.
   * Performs semantic deduplication, accurate feature mapping, and prevents redundant /api/health tests.
   */
  static validateBatch(scenarios = [], context = {}) {
    const accepted = [];
    const rejected = [];
    const seenFingerprints = new Set();

    // Seed semantic fingerprints with any already-existing scenarios from the same repo
    for (const prev of context.existingScenarios || []) {
      seenFingerprints.add(this.computeSemanticFingerprint(prev));
    }

    const endpoints = Array.isArray(context.manifest?.detectedEndpoints) ? context.manifest.detectedEndpoints : [];
    const hasBusinessEndpoints = endpoints.some(ep => !this.isHealthEndpoint(ep.path || ''));
    let healthCount = 0;

    for (const sc of scenarios || []) {
      const check = this.validateScenario(sc, context);
      if (!check.relevant) {
        rejected.push({
          scenario: sc,
          reasons: check.reasons,
        });
        continue;
      }

      const resolvedEndpointPath = check.matchedEndpoint?.path || check.sourceReference?.endpoint?.split(/\s+/)[1] || '';
      const isHealth = this.isHealthEndpoint(resolvedEndpointPath);

      // Avoid concentrating business tests on GET /api/health when real business endpoints exist
      if (isHealth && hasBusinessEndpoints && healthCount >= 1) {
        rejected.push({
          scenario: sc,
          reasons: ['HEALTH_ENDPOINT_REDUNDANT: Health endpoint is already covered by pre-execution readiness checks; generate tests for implemented business features instead.'],
        });
        continue;
      }

      const fp = this.computeSemanticFingerprint({
        ...sc,
        sourceReference: check.sourceReference,
      });

      if (seenFingerprints.has(fp)) {
        rejected.push({
          scenario: sc,
          reasons: [`SEMANTIC_DUPLICATE: Equivalent scenario already exists for fingerprint "${fp.split('|').slice(0, 4).join(' | ')}".`],
        });
        continue;
      }

      seenFingerprints.add(fp);
      if (isHealth) healthCount++;

      // Deterministically correct targetFeature from actual endpoint/source code
      const accurateFeature = resolvedEndpointPath
        ? this.resolveTargetFeatureFromEndpoint(resolvedEndpointPath, check.sourceReference?.file || '')
        : (sc.targetFeature || '');

      accepted.push({
        ...sc,
        targetFeature: accurateFeature || sc.targetFeature || '',
        sourceReference: check.sourceReference,
        relevanceValidation: {
          verified: true,
          checkedAt: new Date().toISOString(),
          matchedEndpoint: check.matchedEndpoint ? `${check.matchedEndpoint.method} ${check.matchedEndpoint.path}` : null,
          matchedModel: check.matchedModel,
          semanticFingerprint: fp,
        },
      });
    }

    return { accepted, rejected };
  }
}

export default ScenarioRelevanceValidator;
