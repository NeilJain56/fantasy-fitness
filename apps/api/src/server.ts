import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

export function createAppServer(): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    const path = (req.url ?? "/").split("?")[0];

    if (method === "GET" && path === "/healthz") {
      sendJson(res, 200, {
        ok: true,
        service: "fantasy-fitness-api",
        rulesetVersion: DEFAULT_SCORING_RULESET.version,
      });
      return;
    }

    sendJson(res, 404, { error: "Not Found" });
  });
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`Fantasy Fitness API listening on http://localhost:${port}`);
  });
}
