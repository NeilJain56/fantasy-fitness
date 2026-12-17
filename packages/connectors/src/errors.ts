export type ConnectorErrorCode =
  | "INVALID_PAYLOAD"
  | "FORGED_SCORE_FIELD"
  | "OUT_OF_RANGE"
  | "INVALID_DATE"
  | "INVALID_TIMESTAMP"
  | "INVALID_WORKOUT";

export class ConnectorValidationError extends Error {
  readonly code: ConnectorErrorCode;
  readonly field?: string | undefined;

  constructor(code: ConnectorErrorCode, message: string, field?: string) {
    super(message);
    this.name = "ConnectorValidationError";
    this.code = code;
    this.field = field;
  }
}
