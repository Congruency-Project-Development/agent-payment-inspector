import { validateInteraction } from "@congruency-project/agent-payment-inspector-validator";
import { bindInputControls, clearInputMemory, collectInputs } from "./input.js";
import { clearRenderedResult, displayConclusion, focusElement } from "./render.js";
import { downloadExport, previewExport } from "./export.js";

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new TypeError("application_control_unavailable");
  return element as T;
}

const form = byId<HTMLFormElement>("validation-form");
const evaluationTime = byId<HTMLInputElement>("evaluation-time");
const errorSummary = byId<HTMLElement>("error-summary");
const errorMessage = byId<HTMLParagraphElement>("error-message");
const status = byId<HTMLParagraphElement>("status");
const preview = byId<HTMLTextAreaElement>("export-preview");
const confirmation = byId<HTMLInputElement>("confirm-export");
const download = byId<HTMLButtonElement>("download-export");
let currentExport = "";

function showError(message: string): void {
  errorMessage.textContent = message;
  errorSummary.hidden = false;
  focusElement("error-summary");
}

function clearError(): void {
  errorSummary.hidden = true;
  errorMessage.textContent = "";
}

async function validate(): Promise<void> {
  clearError();
  currentExport = "";
  preview.value = "";
  confirmation.checked = false;
  download.disabled = true;
  try {
    const suppliedTime = evaluationTime.value;
    const result = await validateInteraction(
      collectInputs(),
      suppliedTime.length > 0 ? { evaluationTime: suppliedTime } : {},
    );
    currentExport = await previewExport(result);
    preview.value = currentExport;
    displayConclusion(result);
    if (suppliedTime.length === 0) {
      showError("Evaluation time was not supplied. The result is CANNOT DETERMINE; provide an explicit RFC 3339 time to evaluate expiry.");
      status.textContent = "Validation complete with missing evaluation time.";
    } else {
      status.textContent = `Validation complete: ${result.conclusion === "CANNOT_DETERMINE" ? "CANNOT DETERMINE" : result.conclusion}.`;
      focusElement("results-heading");
    }
  } catch {
    clearRenderedResult();
    showError("The evidence could not be processed. Check the input and resource limits, then try again. Imported content was not retained in the error output.");
    status.textContent = "Validation could not be completed.";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void validate();
});

bindInputControls(() => {
  showError("The selected file could not be read or exceeds 1 MiB. Choose a local JSON file within the limit.");
  status.textContent = "File input was not accepted.";
});

confirmation.addEventListener("change", () => {
  download.disabled = !confirmation.checked || currentExport.length === 0;
});

download.addEventListener("click", () => {
  if (!confirmation.checked || currentExport.length === 0) return;
  downloadExport(currentExport);
  status.textContent = "Confirmed export downloaded locally.";
  focusElement("export-heading");
});

byId<HTMLButtonElement>("reset").addEventListener("click", () => {
  clearInputMemory();
  HTMLFormElement.prototype.reset.call(form);
  clearRenderedResult();
  clearError();
  currentExport = "";
  preview.value = "";
  confirmation.checked = false;
  download.disabled = true;
  status.textContent = "Reset complete; imported content and application state were cleared.";
  focusElement("page-heading");
});
