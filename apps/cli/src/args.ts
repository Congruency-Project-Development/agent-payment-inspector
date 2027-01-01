export const SOURCE_LABELS = [
  "resource_request",
  "payment_requirements",
  "payment_authorisation",
  "facilitator_response",
  "settlement_response",
  "fulfilment_response",
] as const;

export type SourceLabel = (typeof SOURCE_LABELS)[number];

export interface InputArgument {
  readonly source: SourceLabel;
  readonly path: string;
}

export interface CliOptions {
  readonly inputs: readonly InputArgument[];
  readonly evaluationTime?: string;
  readonly format: "json" | "text";
  readonly writeExport?: string;
  readonly confirmSha256?: string;
}

export class CliFailure extends Error {
  readonly exitCode: 4 | 5;

  constructor(message: string, exitCode: 4 | 5 = 4) {
    super(message);
    this.exitCode = exitCode;
  }
}

function requiredValue(argv: readonly string[], index: number): string {
  const value = argv[index + 1];
  if (value === undefined || value.length === 0) throw new CliFailure("missing_argument_value");
  return value;
}

export function parseArguments(argv: readonly string[]): CliOptions {
  if (argv[0] !== "validate") throw new CliFailure("invalid_command");
  const inputs: InputArgument[] = [];
  let evaluationTime: string | undefined;
  let format: "json" | "text" = "json";
  let writeExport: string | undefined;
  let confirmSha256: string | undefined;
  const seenSingletons = new Set<string>();

  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag !== "--input") {
      if (seenSingletons.has(flag)) throw new CliFailure("duplicate_argument");
      seenSingletons.add(flag);
    }
    if (flag === "--input") {
      const value = requiredValue(argv, index);
      const separator = value.indexOf("=");
      const source = value.slice(0, separator);
      const inputPath = value.slice(separator + 1);
      if (separator <= 0 || inputPath.length === 0 || !SOURCE_LABELS.includes(source as SourceLabel)) {
        throw new CliFailure("invalid_input_argument");
      }
      inputs.push({ source: source as SourceLabel, path: inputPath });
      index += 1;
    } else if (flag === "--evaluation-time") {
      evaluationTime = requiredValue(argv, index);
      index += 1;
    } else if (flag === "--format") {
      const value = requiredValue(argv, index);
      if (value !== "json" && value !== "text") throw new CliFailure("invalid_format");
      format = value;
      index += 1;
    } else if (flag === "--write-export") {
      writeExport = requiredValue(argv, index);
      index += 1;
    } else if (flag === "--confirm-sha256") {
      confirmSha256 = requiredValue(argv, index);
      if (!/^[0-9a-f]{64}$/.test(confirmSha256)) throw new CliFailure("invalid_export_digest");
      index += 1;
    } else {
      throw new CliFailure("invalid_argument");
    }
  }

  if (inputs.length === 0) throw new CliFailure("missing_input");
  if (inputs.length > SOURCE_LABELS.length) throw new CliFailure("too_many_inputs");
  if (new Set(inputs.map((input) => input.source)).size !== inputs.length) throw new CliFailure("duplicate_input_source");
  if (inputs.filter((input) => input.path === "-").length > 1) throw new CliFailure("multiple_stdin_inputs");
  if ((writeExport === undefined) !== (confirmSha256 === undefined)) throw new CliFailure("export_confirmation_required");
  if (writeExport !== undefined && format === "text") throw new CliFailure("export_requires_json");

  return {
    inputs,
    ...(evaluationTime === undefined ? {} : { evaluationTime }),
    format,
    ...(writeExport === undefined ? {} : { writeExport }),
    ...(confirmSha256 === undefined ? {} : { confirmSha256 }),
  };
}
