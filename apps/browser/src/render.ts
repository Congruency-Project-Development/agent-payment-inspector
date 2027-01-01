import { resultNotices, type Stage2ValidationResult } from "@congruency-project/agent-payment-inspector-validator";

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new TypeError("render_target_unavailable");
  return found;
}

function item(text: string): HTMLLIElement {
  const node = document.createElement("li");
  node.textContent = text;
  return node;
}

function list(id: string, rows: readonly string[], emptyText: string): void {
  element(id).replaceChildren(...(rows.length > 0 ? rows.map(item) : [item(emptyText)]));
}

export function displayConclusion(result: Stage2ValidationResult): void {
  element("conclusion").textContent = result.conclusion === "CANNOT_DETERMINE"
    ? "CANNOT DETERMINE"
    : result.conclusion;
  element("server-resource-notice").hidden = !result.missingEvidence.some((evidence) => evidence.category === "server_resource");
  const notices = resultNotices(result.findings);
  element("result-notices").replaceChildren(...notices.map(item));
  element("result-notices").hidden = notices.length === 0;
  list("checks", result.checks.map((check) => `${check.checkId}: ${check.status} (${check.category})`), "No checks available.");
  list(
    "schema-findings",
    result.findings.filter((finding) => finding.ruleId.startsWith("APO-SCH-"))
      .map((finding) => `${finding.ruleId}: ${finding.messageKey}; effect ${finding.effect}; source ${finding.source ?? "interaction"}`),
    "No schema findings.",
  );
  list(
    "relationship-findings",
    result.findings.filter((finding) => finding.ruleId.startsWith("APO-REL-"))
      .map((finding) => `${finding.ruleId}: ${finding.messageKey}; effect ${finding.effect}; source ${finding.source ?? "interaction"}`),
    "No relationship findings.",
  );
  list(
    "missing-evidence",
    result.missingEvidence.map((evidence) => `${evidence.category}: ${evidence.consequence}; blocks VALID: ${evidence.blocksValid ? "yes" : "no"}`),
    "No missing-evidence indicators.",
  );
  list(
    "replay-indicators",
    result.replayIndicators.map((indicator) => `${indicator.kind}: ${indicator.status}; scope ${indicator.scope}`),
    "No replay indicators.",
  );
  list(
    "timeline",
    result.timeline.map((entry) => `${entry.source}: ${entry.category}; order ${entry.order.kind}; timestamp ${entry.unixSeconds === null ? "unknown" : "known"}`),
    "No timeline entries.",
  );
  list("limitations", result.limitations, "No additional limitations.");
  element("results").hidden = false;
}

export function clearRenderedResult(): void {
  element("results").hidden = true;
  for (const id of ["result-notices", "checks", "schema-findings", "relationship-findings", "missing-evidence", "replay-indicators", "timeline", "limitations"]) {
    element(id).replaceChildren();
  }
  element("conclusion").textContent = "";
  element("server-resource-notice").hidden = true;
}

export function focusElement(id: string): void {
  element(id).focus();
}
