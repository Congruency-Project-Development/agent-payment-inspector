import type { InteractionInspection, SourceLabel } from "@congruency-project/agent-payment-inspector-core";
import { comparisonJson, requirementKey, supportedOffers } from "./relationships.js";
import type { ReplayIndicator, Stage2Finding } from "./contracts.js";
import { addFinding } from "./evidence.js";

export interface ReplayEvaluation {
  readonly indicators: readonly ReplayIndicator[];
  readonly findings: readonly Stage2Finding[];
  readonly findingChecks: Readonly<Record<string, readonly string[]>>;
  readonly limitations: readonly string[];
}

function addReplayFinding(
  findings: Stage2Finding[],
  findingChecks: Record<string, string[]>,
  ruleId: string,
  messageKey: string,
  source: SourceLabel | null,
  pointer: string | null,
): void {
  addFinding({ findings, findingChecks }, ["replay_scope"], {
    findingId: `replay-${source ?? "interaction"}-${ruleId}-${pointer ?? "null"}`,
    ruleId,
    messageKey,
    effect: "NONE",
    source,
    pointer,
    evidence: source === null || pointer === null ? [] : [{ source, pointer }],
  });
}

export function evaluateReplay(inspection: InteractionInspection): ReplayEvaluation {
  const indicators: ReplayIndicator[] = [];
  const findings: Stage2Finding[] = [];
  const findingChecks: Record<string, string[]> = {};
  const limitations = new Set<string>(["historical_replay_not_evaluated"]);
  const paymentRequired = inspection.documents.find((document) => (
    document.source === "payment_requirements" && document.classification.kind === "x402.payment_required"
  ));
  // Each group of identical offers gives one indicator, so the output stays linear in the number of offers.
  const groups = new Map<string, string[]>();
  for (const offer of supportedOffers(paymentRequired)) {
    const key = requirementKey(offer.value);
    if (key === null) continue;
    const pointers = groups.get(key);
    if (pointers === undefined) groups.set(key, [offer.pointer]);
    else pointers.push(offer.pointer);
  }
  for (const pointers of groups.values()) {
    const [first] = pointers;
    if (first === undefined || pointers.length < 2) continue;
    indicators.push({
      kind: "exact_duplicate_requirement",
      scope: "supplied_interaction_only",
      status: "PRESENT",
      evidence: pointers.map((pointer) => ({ source: "payment_requirements" as const, pointer })),
    });
    addReplayFinding(findings, findingChecks, "APO-DUP-001", "exact_duplicate_requirement", "payment_requirements", first);
    limitations.add("exact_duplicate_requirement");
  }

  const candidates = inspection.documents.flatMap((document, inputIndex) => {
    if (document.candidate === undefined) return [];
    if (document.classification.state !== "supported" && document.classification.state !== "partially_supported") return [];
    return [{ source: document.source, inputIndex, candidate: document.candidate }];
  });
  for (let left = 0; left < candidates.length; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const first = candidates[left];
      const second = candidates[right];
      if (first === undefined || second === undefined || first.source === second.source) continue;
      if (comparisonJson(first.candidate) !== comparisonJson(second.candidate)) continue;
      const evidence = [
        { source: first.source, pointer: "" },
        { source: second.source, pointer: "" },
      ];
      indicators.push({
        kind: "exact_duplicate_candidate",
        scope: "supplied_interaction_only",
        status: "PRESENT",
        evidence,
      });
      addReplayFinding(findings, findingChecks, "APO-DUP-002", "exact_duplicate_candidate", first.source, "");
      limitations.add("exact_duplicate_candidate");
    }
  }
  indicators.push({
    kind: "historical_replay_not_evaluated",
    scope: "historical_unavailable",
    status: "UNKNOWN",
    evidence: [],
  });
  addReplayFinding(findings, findingChecks, "APO-REP-001", "historical_replay_not_evaluated", null, null);
  return { indicators, findings, findingChecks, limitations: [...limitations].sort() };
}
