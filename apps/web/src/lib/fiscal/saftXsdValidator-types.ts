export type SupportedXsdVersion = "AO_SAFT_1.01";

type XsdValidationErrorCode =
  | "XSD_UNSUPPORTED_VERSION"
  | "XSD_SCHEMA_NOT_FOUND"
  | "XSD_VALIDATOR_UNAVAILABLE"
  | "XSD_VALIDATION_FAILED";

export type XmllintFailure = {
  line: number | null;
  node: string | null;
  message: string;
  raw: string;
};

export type SaftXsdValidationResult = {
  ok: true;
  validator: "xmllint";
  xsdVersion: SupportedXsdVersion;
  xsdPath: string;
  validatedAt: string;
  output: string;
};

export class SaftXsdValidationError extends Error {
  readonly code: XsdValidationErrorCode;
  readonly validator: "xmllint";
  readonly xsdVersion: string;
  readonly xsdPath: string | null;
  readonly validatedAt: string;
  readonly output: string;
  readonly failures: XmllintFailure[];

  constructor(params: {
    code: XsdValidationErrorCode;
    message: string;
    xsdVersion: string;
    xsdPath: string | null;
    validatedAt: string;
    output?: string;
    failures?: XmllintFailure[];
    cause?: unknown;
  }) {
    super(params.message);
    this.name = "SaftXsdValidationError";
    this.code = params.code;
    this.validator = "xmllint";
    this.xsdVersion = params.xsdVersion;
    this.xsdPath = params.xsdPath;
    this.validatedAt = params.validatedAt;
    this.output = params.output ?? "";
    this.failures = params.failures ?? [];
    if (params.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = params.cause;
    }
  }
}
