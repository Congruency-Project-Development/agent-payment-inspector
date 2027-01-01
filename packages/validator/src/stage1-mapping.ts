import type { Finding } from "@congruency-project/agent-payment-inspector-core";
import type { FindingEffect, Stage2Finding } from "./contracts.js";

const effects: Readonly<Record<string, FindingEffect>> = Object.freeze({
  "APO-ENV-001": "CANNOT_DETERMINE",
  "APO-ENV-002": "CANNOT_DETERMINE",
  "APO-ENV-003": "CANNOT_DETERMINE",
  "APO-ENV-004": "CANNOT_DETERMINE",
  "APO-ENV-005": "CANNOT_DETERMINE",
  "APO-ENV-006": "INVALID",
  "APO-ENV-007": "CANNOT_DETERMINE",
  "APO-BND-001": "CANNOT_DETERMINE",
  "APO-BND-002": "CANNOT_DETERMINE",
  "APO-BND-003": "CANNOT_DETERMINE",
  "APO-PRS-001": "INVALID",
  "APO-PRS-002": "INVALID",
  "APO-PRS-003": "INVALID",
  "APO-PRS-004": "INVALID",
  "APO-CLS-001": "CANNOT_DETERMINE",
  "APO-CLS-002": "CANNOT_DETERMINE",
  "APO-CLS-003": "CANNOT_DETERMINE",
  "APO-CLS-004": "CANNOT_DETERMINE",
  "APO-CLS-005": "CANNOT_DETERMINE",
  "APO-CLS-006": "CANNOT_DETERMINE",
  "APO-CLS-007": "CANNOT_DETERMINE",
  "APO-CLS-008": "CANNOT_DETERMINE",
  "APO-CLS-009": "CANNOT_DETERMINE",
  "APO-CLS-010": "NONE",
  "APO-CLS-011": "CANNOT_DETERMINE",
  "APO-CLS-012": "CANNOT_DETERMINE",
  "APO-CLS-013": "CANNOT_DETERMINE",
  "APO-OUT-001": "CANNOT_DETERMINE",
});

export function mapStage1Findings(findings: readonly Finding[]): readonly Stage2Finding[] {
  return findings.map((finding) => ({
    findingId: `stage1-${finding.source}-${finding.ruleId}-${finding.pointer ?? "null"}`,
    ruleId: finding.ruleId,
    messageKey: finding.messageKey,
    effect: effects[finding.ruleId] ?? "CANNOT_DETERMINE",
    source: finding.source,
    pointer: finding.pointer,
    evidence: finding.pointer === null ? [] : [{ source: finding.source, pointer: finding.pointer }],
  }));
}
