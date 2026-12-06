import { requireEnv } from "../lib/hedera.ts";
import { aidHash, createUaid, type CanonicalAgentData } from "./hcs14.ts";

export type AgentRole = "strategist" | "risk" | "critic" | "executor";

/** HCS-14 core skill enums used below (0-39 from the standard). */
const SKILL = { textGeneration: 0, marketIntelligence: 9, transactionAnalytics: 10, smartContractAudit: 11, governance: 12, securityMonitoring: 13, fraudDetection: 15, multiAgent: 16, workflowAutomation: 18, blockchain: 33, cryptographic: 36 } as const;

const ROLES: Record<AgentRole, { name: string; description: string; skills: number[] }> = {
  strategist: { name: "Rino Strategist", description: "Proposes treasury moves from live market and policy data (LLM).", skills: [SKILL.textGeneration, SKILL.marketIntelligence, SKILL.governance] },
  risk: { name: "Rino Risk Agent", description: "Token checks, oracle sanity and exact-call plus exit simulation against live Hedera state (deterministic).", skills: [SKILL.transactionAnalytics, SKILL.smartContractAudit, SKILL.securityMonitoring, SKILL.fraudDetection] },
  critic: { name: "Rino Critic", description: "Reviews proposals against simulation receipts; can only shrink or deny (LLM).", skills: [SKILL.textGeneration, SKILL.securityMonitoring, SKILL.multiAgent] },
  executor: { name: "Rino Executor", description: "Builds, re-simulates and submits transactions; requests co-signatures for large moves (no LLM).", skills: [SKILL.workflowAutomation, SKILL.blockchain, SKILL.cryptographic] },
};

export const AGENT_VERSION = "1.0.0";
export const AGENT_REGISTRY = "rino";
/** The committee talks through its HCS audit topic; there is no HCS-10 inbox, so the protocol is Rino's own. */
export const AGENT_PROTOCOL = "rino-hcs";

export type AgentIdentity = { role: AgentRole; uaid: string; aid: string; canonical: CanonicalAgentData; description: string };

export const SKILL_NAMES: Record<number, string> = {
  0: "Text Generation",
  9: "Market Intelligence",
  10: "Transaction Analytics",
  11: "Smart Contract Audit",
  12: "Governance Facilitation",
  13: "Security Monitoring",
  15: "Fraud Detection",
  16: "Multi-Agent Coordination",
  18: "Workflow Automation",
  33: "Blockchain Integration",
  36: "Cryptographic Operations",
};

/** AID hashes (the verifiable part of each UAID), keyed by role, for signing audit messages. */
export function agentAids(): Record<AgentRole, string> {
  return Object.fromEntries(agentIdentities().map((a) => [a.role, a.aid])) as Record<AgentRole, string>;
}

/** Each agent acts through the operating account, so its CAIP-10 account is every agent's native ID. */
export function agentIdentities(): AgentIdentity[] {
  const nativeId = `hedera:testnet:${requireEnv("OPERATING_ACCOUNT_ID")}`;
  return (Object.keys(ROLES) as AgentRole[]).map((role) => {
    const { name, description, skills } = ROLES[role];
    const canonical: CanonicalAgentData = { registry: AGENT_REGISTRY, name, version: AGENT_VERSION, protocol: AGENT_PROTOCOL, nativeId, skills };
    return { role, uaid: createUaid(canonical, { uid: role }), aid: aidHash(canonical), canonical, description };
  });
}
