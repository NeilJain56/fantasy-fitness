import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface PublicFirebaseConfig {
  projectId: string;
  apiKey: string;
  authDomain: string;
  appId: string;
  storageBucket?: string | undefined;
  messagingSenderId?: string | undefined;
  firestoreDatabaseId: string;
}

export interface FirebaseAppConfig {
  enabled: boolean;
  projectId?: string | undefined;
  firestoreDatabaseId?: string | undefined;
  publicConfig: PublicFirebaseConfig | null;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function loadFirebaseAppConfig(
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): FirebaseAppConfig {
  let fileJson: Record<string, unknown> = {};
  const filePath = resolve(cwd, "firebase-applet-config.json");
  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        fileJson = parsed as Record<string, unknown>;
      }
    } catch {
      fileJson = {};
    }
  }

  const projectId =
    asNonEmptyString(env.FIREBASE_PROJECT_ID) ?? asNonEmptyString(fileJson.projectId);
  const firestoreDatabaseId =
    asNonEmptyString(env.FIRESTORE_DATABASE_ID) ??
    asNonEmptyString(fileJson.firestoreDatabaseId) ??
    "fantasy-fitness-db";

  const apiKey = asNonEmptyString(env.FIREBASE_WEB_API_KEY) ?? asNonEmptyString(fileJson.apiKey);
  const authDomain =
    asNonEmptyString(env.FIREBASE_WEB_AUTH_DOMAIN) ?? asNonEmptyString(fileJson.authDomain);
  const appId = asNonEmptyString(env.FIREBASE_WEB_APP_ID) ?? asNonEmptyString(fileJson.appId);
  const storageBucket =
    asNonEmptyString(env.FIREBASE_WEB_STORAGE_BUCKET) ?? asNonEmptyString(fileJson.storageBucket);
  const messagingSenderId =
    asNonEmptyString(env.FIREBASE_WEB_MESSAGING_SENDER_ID) ??
    asNonEmptyString(fileJson.messagingSenderId);

  if (!projectId) {
    return { enabled: false, publicConfig: null };
  }

  const publicConfig =
    apiKey && authDomain && appId
      ? {
          projectId,
          apiKey,
          authDomain,
          appId,
          firestoreDatabaseId,
          ...(storageBucket !== undefined ? { storageBucket } : {}),
          ...(messagingSenderId !== undefined ? { messagingSenderId } : {}),
        }
      : null;

  return {
    enabled: true,
    projectId,
    firestoreDatabaseId,
    publicConfig,
  };
}
