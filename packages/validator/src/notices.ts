// Plain reasons for CANNOT_DETERMINE, in the order in which they are shown.
const reasons: readonly (readonly [string, string])[] = [
  ["APO-REL-016", "The signature does not match the payer. It may be forged, made for another payment, or come from a smart wallet, which this tool cannot check offline."],
  ["APO-REL-017", "The signature has a form that common token contracts refuse from an ordinary account. The payer could be a smart wallet, which this tool cannot check offline."],
  ["APO-SCH-012", "The signature is not 65 bytes long. It may come from a smart wallet, which this tool cannot check offline."],
  ["APO-SCH-009", "The documents carry an x402 extension that this tool does not support. It could change what the payment means."],
];

/**
 * Plain sentences for display beside the conclusion. They say why the signature or an extension prevents a decision,
 * and name the offers and extensions that were seen and not checked. They never repeat supplied text.
 */
export function resultNotices(findings: readonly { readonly ruleId: string; readonly effect: string; readonly pointer: string | null }[]): readonly string[] {
  const offers = new Set<number>();
  const extensions = new Set<string>();
  for (const { ruleId, effect, pointer } of findings) {
    const offer = /^\/accepts\/([0-9]{1,4})\//.exec(pointer ?? "")?.[1];
    if (offer !== undefined && effect === "NONE" && ruleId.startsWith("APO-CLS-")) offers.add(Number(offer) + 1);
    const extension = /^\/extensions\/([a-z-]{1,40})$/.exec(pointer ?? "")?.[1];
    if (extension !== undefined && ruleId === "APO-SCH-013") extensions.add(extension);
  }
  // A contradiction decides an INVALID result, so these reasons would mislead there. The findings still list them.
  const contradicted = findings.some((entry) => entry.effect === "INVALID");
  const notices = reasons
    .filter(([ruleId]) => !contradicted && findings.some((entry) => entry.ruleId === ruleId))
    .map(([, reason]) => reason);
  if (offers.size > 0) {
    const numbers = [...offers].sort((left, right) => left - right);
    const shown = numbers.slice(0, 10).join(", ");
    notices.push(`The server also made offers outside the supported scope. They were not checked. Offer number: ${shown}${numbers.length > 10 ? ` and ${numbers.length - 10} more` : ""}.`);
  }
  if (extensions.size > 0) {
    notices.push(`These x402 extensions were not checked: ${[...extensions].sort().join(", ")}. The server can refuse the payment under their rules.`);
  }
  return notices;
}
