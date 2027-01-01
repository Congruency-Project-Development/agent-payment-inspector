#!/usr/bin/env node

import {
  createRedactedExport,
  serializeDiagnosticExport,
  validateInteraction,
} from "@congruency-project/agent-payment-inspector-validator";

import { CliFailure, parseArguments } from "./args.js";
import { readInputs, writeExclusiveExport } from "./io.js";
import { formatText } from "./text.js";

declare const process: {
  readonly argv: string[];
  exitCode?: number;
  readonly stdout: { write(value: string): boolean };
  readonly stderr: { write(value: string): boolean };
};

function conclusionExitCode(conclusion: "VALID" | "INVALID" | "CANNOT_DETERMINE"): 0 | 2 | 3 {
  if (conclusion === "VALID") return 0;
  return conclusion === "INVALID" ? 2 : 3;
}

export async function runCli(argv: readonly string[]): Promise<number> {
  try {
    const options = parseArguments(argv);
    const inputs = readInputs(options.inputs);
    const result = await validateInteraction(inputs, options.evaluationTime === undefined ? {} : { evaluationTime: options.evaluationTime });
    const diagnostic = await createRedactedExport(result);
    const serialized = serializeDiagnosticExport(diagnostic);
    const exitCode = conclusionExitCode(result.conclusion);

    if (options.writeExport !== undefined) {
      if (diagnostic.exportSha256 !== options.confirmSha256) throw new CliFailure("export_digest_mismatch");
      writeExclusiveExport(options.writeExport, serialized);
    } else {
      process.stdout.write(options.format === "json" ? serialized : formatText(diagnostic));
    }
    return exitCode;
  } catch (error) {
    if (error instanceof CliFailure) {
      process.stderr.write(`error: ${error.message}\n`);
      return error.exitCode;
    }
    process.stderr.write("error: processing_failed\n");
    return 5;
  }
}

process.exitCode = await runCli(process.argv.slice(2));
