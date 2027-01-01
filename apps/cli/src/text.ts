import { resultNotices, type DiagnosticExport } from "@congruency-project/agent-payment-inspector-validator";

const ALLOWLISTED_POINTERS = new Set([
  "", "/accepts", "/accepts/0", "/accepts/0/amount", "/accepts/12/extra/name",
  "/payload/authorization/value", "/payload/authorization/nonce", "/resource/url",
  "/accepted/maxTimeoutSeconds", "/url", "/timestamp", "/extensions", "/payload/signature",
  "/payer", "/success", "/network", "/errorReason", "/transaction",
  "/extensions/bazaar", "/extensions/builder-code", "/extensions/offer-receipt", "/extensions/payment-identifier",
]);
const OFFER_POINTER = /^\/accepts\/[0-9]{1,4}\/(?:scheme|network|extra\/(?:assetTransferMethod|paymentFlow))$/;

function identifier(value: string): string {
  return /^[A-Za-z0-9_.:-]{1,160}$/.test(value) ? value : "[redacted]";
}

function pointer(value: string | null): string {
  return value !== null && (ALLOWLISTED_POINTERS.has(value) || OFFER_POINTER.test(value)) ? value : "[redacted]";
}

export function formatText(diagnostic: DiagnosticExport): string {
  const conclusion = diagnostic.conclusion === "CANNOT_DETERMINE" ? "CANNOT DETERMINE" : diagnostic.conclusion;
  const lines = [
    `Conclusion: ${conclusion}`,
    ...(diagnostic.missingEvidence.some((missing) => missing.category === "server_resource")
      ? ["Notice: The server's resource was not supplied, so it was not checked."]
      : []),
    ...resultNotices(diagnostic.findings).map((notice) => `Notice: ${notice}`),
    "Scope: Evidence consistency and an offline signature match only; not proof of payment, settlement, fulfilment, identity, ownership, or historical non-replay.",
    `Evaluation time: ${identifier(diagnostic.evaluationTime.kind)}`,
  ];
  for (const check of diagnostic.checks) {
    lines.push(`Check: ${identifier(check.checkId)}: ${identifier(check.status)}`);
  }
  for (const finding of diagnostic.findings) {
    lines.push(`Finding: ${identifier(finding.origin)} ${identifier(finding.ruleId)} ${identifier(finding.messageKey)} ${identifier(finding.effect)} ${finding.source === null ? "[none]" : identifier(finding.source)}`);
    lines.push(`Pointer: ${pointer(finding.pointer)}`);
  }
  for (const missing of diagnostic.missingEvidence) {
    lines.push(`Missing evidence: ${identifier(missing.category)}; ${identifier(missing.consequence)}; blocks VALID: ${missing.blocksValid ? "true" : "false"}`);
  }
  for (const replay of diagnostic.replayIndicators) {
    lines.push(`Replay: ${identifier(replay.kind)} ${identifier(replay.scope)} ${identifier(replay.status)}`);
  }
  for (const entry of diagnostic.timeline) {
    lines.push(`Timeline: ${identifier(entry.source)} ${identifier(entry.category)} ${identifier(entry.orderKind)} ${identifier(entry.timestampState)}`);
  }
  for (const limitation of diagnostic.limitations) lines.push(`Limitation: ${identifier(limitation)}`);
  return `${lines.join("\n")}\n`;
}
