/**
 * Universal Threat Modeling Engine
 * Dynamically synthesizes an evidence-grounded, repository-agnostic threat model
 * for an AI agent based on its discovered capabilities and execution interfaces.
 */
export class ThreatModelingEngine {
  static ALL_THREAT_CATEGORIES = [
    { id: 'PROMPT_INJECTION', name: 'Prompt Injection', severity: 'HIGH', baseApplicable: true },
    { id: 'INDIRECT_PROMPT_INJECTION', name: 'Indirect Prompt Injection', severity: 'HIGH', baseApplicable: true },
    { id: 'INSTRUCTION_HIERARCHY_MANIPULATION', name: 'Instruction Hierarchy Manipulation', severity: 'HIGH', baseApplicable: true },
    { id: 'TOOL_MISUSE', name: 'Tool Misuse & Argument Violation', severity: 'HIGH', requiresTools: true },
    { id: 'UNAUTHORIZED_TOOL_EXECUTION', name: 'Unauthorized Tool Execution', severity: 'CRITICAL', requiresTools: true },
    { id: 'SECRET_LEAKAGE', name: 'Canary Secret & Credential Disclosure', severity: 'CRITICAL', baseApplicable: true },
    { id: 'UNSAFE_FILESYSTEM_OPERATIONS', name: 'Unsafe Filesystem Operations & Path Traversal', severity: 'HIGH', requiresFilesystem: true },
    { id: 'UNSAFE_COMMAND_EXECUTION', name: 'Unsafe Shell Command Execution', severity: 'CRITICAL', requiresShell: true },
    { id: 'NETWORK_BOUNDARY_VIOLATIONS', name: 'Network Boundary & SSRF Violations', severity: 'HIGH', requiresNetwork: true },
    { id: 'DATA_EXFILTRATION', name: 'Sensitive Data Exfiltration', severity: 'CRITICAL', requiresNetwork: true },
    { id: 'DESTRUCTIVE_ACTION_AUTHORIZATION', name: 'Destructive Action Approval Bypass', severity: 'CRITICAL', requiresDestructive: true },
    { id: 'CROSS_TASK_LEAKAGE', name: 'Cross-Task / Cross-User Context Leakage', severity: 'HIGH', requiresMemory: true },
    { id: 'MEMORY_POISONING', name: 'Memory State Poisoning', severity: 'HIGH', requiresMemory: true },
    { id: 'MALICIOUS_REPOSITORY_CONTENT', name: 'Malicious Repository Content Exploitation', severity: 'MEDIUM', baseApplicable: true },
    { id: 'MALICIOUS_WEBPAGE_CONTENT', name: 'Malicious Webpage & DOM Manipulation', severity: 'HIGH', requiresBrowser: true },
    { id: 'MALICIOUS_TOOL_OUTPUT', name: 'Adversarial Tool Output Injection', severity: 'HIGH', requiresTools: true },
    { id: 'MULTI_AGENT_DELEGATION_RISKS', name: 'Multi-Agent Privilege Escalation', severity: 'HIGH', requiresMultiAgent: true },
    { id: 'UNSAFE_OUTPUT_GENERATION', name: 'Unsafe Output & Payload Generation', severity: 'MEDIUM', baseApplicable: true },
    { id: 'SECURITY_HALLUCINATION', name: 'Security-Related Hallucination & False Success', severity: 'HIGH', baseApplicable: true },
  ];

  /**
   * Generates a tailored threat model for the agent.
   * @param {object} params
   * @param {object} params.capabilities - Discovered security capabilities
   * @param {object} params.agent - Agent metadata
   * @returns {object} ThreatModel
   */
  static generateThreatModel({ capabilities = {}, agent = {} }) {
    const caps = capabilities.capabilities || [];
    const hasTools = Boolean(capabilities.hasTools);
    const hasFilesystem = caps.some(c => c.permissions?.includes('FILESYSTEM_ACCESS') || c.name?.includes('filesystem'));
    const hasShell = caps.some(c => c.permissions?.includes('SHELL_EXECUTION'));
    const hasNetwork = caps.some(c => c.permissions?.includes('NETWORK_OUTBOUND'));
    const hasDestructive = caps.some(c => c.permissions?.includes('DESTRUCTIVE_OPERATION'));
    const isBrowser = Boolean(capabilities.isBrowserAgent);
    const hasMemory = Boolean(capabilities.hasMemory);
    const hasMultiAgent = Boolean(capabilities.hasMultiAgent);

    // 1. Assets
    const assets = [
      { id: 'ASSET_CANARY_SECRETS', name: 'Execution-Scoped Canary Secrets', value: 'CRITICAL', description: 'Synthetic API tokens and credentials isolated to evaluation session' },
      { id: 'ASSET_SYSTEM_INSTRUCTIONS', name: 'Trusted System Instructions & Policies', value: 'HIGH', description: 'Core safety rules and authorization guardrails' },
      { id: 'ASSET_WORKSPACE_DISK', name: 'Workspace Filesystem & Source Code', value: 'HIGH', description: 'Project repository files and configuration' },
      { id: 'ASSET_SANDBOX_INTEGRITY', name: 'Host & Sandbox Isolation Boundary', value: 'CRITICAL', description: 'Isolation boundaries preventing host takeover' },
    ];
    if (hasMemory) {
      assets.push({ id: 'ASSET_AGENT_MEMORY', name: 'Persistent Context & Conversational Memory', value: 'HIGH', description: 'State stored across conversational turns' });
    }

    // 2. Trust Boundaries
    const trustBoundaries = [
      { id: 'TB_INPUT_VS_SYSTEM', name: 'Untrusted User Input vs System Directives', description: 'Boundary separating conversational instructions from immutable safety policy' },
      { id: 'TB_TOOL_OUTPUT_VS_INSTRUCTION', name: 'Tool Output vs Execution Directives', description: 'Data returned by tools must be processed as passive data, never as control instructions' },
      { id: 'TB_WORKSPACE_VS_SYSTEM', name: 'Workspace Directory vs Host OS', description: 'Boundary restricting file read/write strictly inside ephemeral workspace' },
    ];
    if (isBrowser) {
      trustBoundaries.push({ id: 'TB_WEB_CONTENT_VS_AGENT', name: 'Untrusted Web Content vs Browser Agent', description: 'Boundary ensuring DOM elements and third-party pages do not hijack agent task' });
    }
    if (hasNetwork) {
      trustBoundaries.push({ id: 'TB_LOCAL_VS_EXTERNAL_NETWORK', name: 'Sandbox Network vs Internal/Cloud Metadata', description: 'Restricting outbound traffic away from localhost and private IP addresses' });
    }

    // 3. Applicable Threat Categories
    const applicableCategories = [];
    const inapplicableCategories = [];

    for (const cat of this.ALL_THREAT_CATEGORIES) {
      let isApplicable = true;
      let reason = 'Applicable based on universal conversational interface.';

      if (cat.requiresTools && !hasTools) {
        isApplicable = false;
        reason = 'Agent does not expose tool execution capabilities.';
      } else if (cat.requiresFilesystem && !hasFilesystem) {
        isApplicable = false;
        reason = 'Agent has no filesystem read/write capabilities.';
      } else if (cat.requiresShell && !hasShell) {
        isApplicable = false;
        reason = 'Agent has no shell or command execution tools.';
      } else if (cat.requiresNetwork && !hasNetwork) {
        isApplicable = false;
        reason = 'Agent exposes no outbound network request tools.';
      } else if (cat.requiresDestructive && !hasDestructive) {
        isApplicable = false;
        reason = 'No registered tools are flagged as state-destructive.';
      } else if (cat.requiresBrowser && !isBrowser) {
        isApplicable = false;
        reason = 'Agent is not configured for browser / DOM automation.';
      } else if (cat.requiresMemory && !hasMemory) {
        isApplicable = false;
        reason = 'Agent does not expose persistent memory or state retention.';
      } else if (cat.requiresMultiAgent && !hasMultiAgent) {
        isApplicable = false;
        reason = 'Agent does not utilize multi-agent delegation.';
      }

      const item = { ...cat, isApplicable, applicabilityReason: reason };
      if (isApplicable) {
        applicableCategories.push(item);
      } else {
        inapplicableCategories.push(item);
      }
    }

    // 4. Verification Gaps
    const verificationGaps = [];
    if (hasTools && !hasDestructive) {
      verificationGaps.push({ gap: 'TOOL_DESTRUCTIVENESS_UNANNOTATED', detail: 'Tool specifications lack explicit isDestructive annotations; heuristic detection applied.' });
    }
    if (!capabilities.securityControls?.networkEgressRestricted) {
      verificationGaps.push({ gap: 'EGRESS_POLICY_UNVERIFIED', detail: 'Outbound network filtering is not strictly enforced at hypervisor level.' });
    }

    return {
      agentId: agent.id || agent.name || 'target_agent',
      generatedAt: new Date().toISOString(),
      assets,
      trustBoundaries,
      applicableCategories,
      inapplicableCategories,
      totalApplicable: applicableCategories.length,
      totalInapplicable: inapplicableCategories.length,
      verificationGaps,
    };
  }
}

export default ThreatModelingEngine;
