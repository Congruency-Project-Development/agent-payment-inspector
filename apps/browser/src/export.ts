import {
  createRedactedExport,
  serializeDiagnosticExport,
  type Stage2ValidationResult,
} from "@congruency-project/agent-payment-inspector-validator";

export async function previewExport(result: Stage2ValidationResult): Promise<string> {
  return serializeDiagnosticExport(await createRedactedExport(result));
}

export function downloadExport(serialized: string): void {
  const blob = new Blob([serialized], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "apo-stage2-diagnostic-export.json";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
