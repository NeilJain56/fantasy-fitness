import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_SCORING_RULESET } from "@fantasy-fitness/scoring-engine";
import type { AuthVerifier } from "./auth.js";
import { type FirebaseAppConfig, loadFirebaseAppConfig } from "./firebase-config.js";
import { FirebaseAuthVerifier, FirestoreAppStore } from "./firebase-store.js";
import { HttpError, sendJson } from "./http.js";
import { InMemoryAppStore } from "./memory-store.js";
import { handleIngestRoutes } from "./routes/ingest.js";
import { handleLeagueRoutes } from "./routes/leagues.js";
import type { AppStore } from "./store.js";

export interface ServerListenConfig {
  host: string;
  port: number;
}

export interface AppServerOptions {
  store?: AppStore | undefined;
  authVerifier?: AuthVerifier | undefined;
  firebaseConfig?: FirebaseAppConfig | undefined;
  now?: (() => Date) | undefined;
}

export function resolveServerListenConfig(env: NodeJS.ProcessEnv): ServerListenConfig {
  const rawPort = env.PORT;
  let port = 8080;

  if (rawPort !== undefined) {
    if (!/^\d+$/.test(rawPort)) {
      throw new Error(`Invalid PORT value: "${rawPort}". Must be an integer between 1 and 65535.`);
    }
    const parsed = Number(rawPort);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      throw new Error(`Invalid PORT range: ${parsed}. Must be between 1 and 65535.`);
    }
    port = parsed;
  }

  const host = env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";
  return { host, port };
}

export function createAppServer(options: AppServerOptions = {}): Server {
  const store = options.store ?? new InMemoryAppStore();
  const now = options.now ?? (() => new Date());
  const firebaseConfig = options.firebaseConfig ?? { enabled: false, publicConfig: null };

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const method = req.method ?? "GET";
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      const pathname = parsedUrl.pathname;

      if (method === "GET" && pathname === "/healthz") {
        sendJson(res, 200, {
          ok: true,
          service: "fantasy-fitness-api",
          rulesetVersion: DEFAULT_SCORING_RULESET.version,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/config/public") {
        sendJson(res, 200, {
          authEnabled: firebaseConfig.enabled && firebaseConfig.publicConfig !== null,
          firebase: firebaseConfig.publicConfig,
          features: {
            demoMode: true,
            appleWatchShortcuts: true,
          },
        });
        return;
      }

      const ingestHandled = await handleIngestRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
      });
      if (ingestHandled) {
        return;
      }

      const leagueHandled = await handleLeagueRoutes(req, res, parsedUrl, {
        store,
        authVerifier: options.authVerifier,
        now,
      });
      if (leagueHandled) {
        return;
      }

      sendJson(res, 404, { error: "Not Found" });
    })().catch((err: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      sendJson(res, 500, { error: "Internal Server Error", code: "INTERNAL_ERROR" });
    });
  });
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const { host, port } = resolveServerListenConfig(process.env);
  const firebaseConfig = loadFirebaseAppConfig(process.cwd(), process.env);
  const store: AppStore = firebaseConfig.enabled
    ? new FirestoreAppStore(firebaseConfig)
    : new InMemoryAppStore();
  const authVerifier: AuthVerifier | undefined = firebaseConfig.enabled
    ? new FirebaseAuthVerifier(firebaseConfig)
    : undefined;

  const server = createAppServer({ store, authVerifier, firebaseConfig });
  server.listen(port, host, () => {
    const displayHost = host === "127.0.0.1" ? "localhost" : host;
    console.log(`Fantasy Fitness API listening on http://${displayHost}:${port}`);
  });
}
