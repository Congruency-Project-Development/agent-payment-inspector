import { inspectInteraction, resolveResourceLimits } from "@congruency-project/agent-payment-inspector-core";
import type { InputDocument, InteractionInspection } from "@congruency-project/agent-payment-inspector-core";
import type { InputDescriptor, Stage2ValidationResult, ValidationOptions } from "./contracts.js";
import { suppliedSha256 } from "./digest.js";
import { resolveStage2ResourceLimits } from "./lexemes.js";
import { createStage2EvidenceResult } from "./schema.js";

export async function validateInteraction(
  inputs: readonly InputDocument[],
  options: ValidationOptions = {},
): Promise<Stage2ValidationResult> {
  resolveResourceLimits(options.stage1Limits);
  resolveStage2ResourceLimits(options.limits);
  const inspection = inspectInteraction(inputs, options.stage1Limits);
  const descriptors: InputDescriptor[] = [];
  for (const input of inputs) {
    descriptors.push({
      source: input.source,
      encoding: input.encoding,
      ...(input.header === undefined ? {} : { header: input.header }),
      suppliedSha256: await suppliedSha256(input.bytes),
    });
  }
  return validateInspectedInteraction(inspection, descriptors, options);
}

export function validateInspectedInteraction(
  inspection: InteractionInspection,
  descriptors: readonly InputDescriptor[],
  options: ValidationOptions = {},
): Stage2ValidationResult {
  resolveResourceLimits(options.stage1Limits);
  resolveStage2ResourceLimits(options.limits);
  return createStage2EvidenceResult(inspection, descriptors, options);
}
