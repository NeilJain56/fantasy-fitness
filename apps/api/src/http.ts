import type { IncomingMessage, ServerResponse } from "node:http";

export const MAX_JSON_BODY_BYTES = 128 * 1024; // 128 KiB

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  const headers: Record<string, string | number> = {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  };
  if (statusCode === 413) {
    headers.connection = "close";
  }
  res.writeHead(statusCode, headers);
  res.end(payload);
}

export async function readJsonBody(
  req: IncomingMessage,
  options: { maxBytes?: number; allowEmpty?: boolean } = {},
): Promise<unknown> {
  const maxBytes = options.maxBytes ?? MAX_JSON_BODY_BYTES;
  const allowEmpty = options.allowEmpty ?? false;
  const contentLengthHeader = req.headers["content-length"];
  if (typeof contentLengthHeader === "string") {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      req.resume();
      throw new HttpError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${maxBytes} byte limit.`);
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: HttpError): void => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const succeed = (value: unknown): void => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    req.on("data", (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        chunks.length = 0;
        req.resume();
        fail(
          new HttpError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${maxBytes} byte limit.`),
        );
        return;
      }
      chunks.push(buf);
    });

    req.on("end", () => {
      if (settled) {
        return;
      }
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (raw.length === 0) {
        if (allowEmpty) {
          succeed(undefined);
          return;
        }
        fail(new HttpError(400, "INVALID_JSON", "Request body cannot be empty."));
        return;
      }
      try {
        succeed(JSON.parse(raw));
      } catch {
        fail(new HttpError(400, "INVALID_JSON", "Request body must be valid JSON."));
      }
    });

    req.on("error", () => {
      fail(new HttpError(400, "INVALID_BODY", "Failed to read request body."));
    });
  });
}
