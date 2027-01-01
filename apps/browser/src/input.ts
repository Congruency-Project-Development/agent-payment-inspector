import type { validateInteraction } from "@congruency-project/agent-payment-inspector-validator";

export const SOURCE_LABELS = [
  "resource_request",
  "payment_requirements",
  "payment_authorisation",
  "facilitator_response",
  "settlement_response",
  "fulfilment_response",
] as const;

type InputDocument = Parameters<typeof validateInteraction>[0][number];
type SourceLabel = (typeof SOURCE_LABELS)[number];

const selectedFiles = new Map<SourceLabel, Uint8Array>();
const readGenerations = new Map<SourceLabel, number>();

function invalidateInput(source: SourceLabel): void {
  readGenerations.set(source, (readGenerations.get(source) ?? 0) + 1);
  selectedFiles.delete(source);
}

function textarea(source: SourceLabel): HTMLTextAreaElement {
  const element = document.getElementById(source);
  if (!(element instanceof HTMLTextAreaElement)) throw new TypeError("input_control_unavailable");
  return element;
}

export function collectInputs(): readonly InputDocument[] {
  const inputs: InputDocument[] = [];
  for (const source of SOURCE_LABELS) {
    const selected = selectedFiles.get(source);
    const text = textarea(source).value;
    if (selected) {
      inputs.push({ source, encoding: "utf8-json", bytes: selected.slice() });
    } else if (text.length > 0) {
      inputs.push({ source, encoding: "utf8-json", bytes: new TextEncoder().encode(text) });
    }
  }
  return inputs;
}

export function bindInputControls(onError: () => void): void {
  for (const source of SOURCE_LABELS) {
    const paste = textarea(source);
    paste.addEventListener("input", () => {
      invalidateInput(source);
    });
    const fileControl = document.getElementById(`${source}-file`);
    if (!(fileControl instanceof HTMLInputElement)) throw new TypeError("file_control_unavailable");
    fileControl.addEventListener("change", () => {
      invalidateInput(source);
      const generation = readGenerations.get(source);
      const file = fileControl.files?.[0];
      const isCurrent = () => readGenerations.get(source) === generation && fileControl.files?.[0] === file;
      void (async () => {
        try {
          if (!file) return;
          if (file.size > 1_048_576) throw new RangeError("file_too_large");
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!isCurrent()) return;
          selectedFiles.set(source, bytes);
          paste.value = new TextDecoder("utf-8").decode(bytes);
        } catch {
          if (!isCurrent()) return;
          selectedFiles.delete(source);
          fileControl.value = "";
          onError();
        }
      })();
    });
  }
}

export function clearInputMemory(): void {
  for (const source of SOURCE_LABELS) invalidateInput(source);
}
