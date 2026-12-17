import type { WearableProvider } from '../domain/types.js';

export type WearableTransport = 'apple_health_companion' | 'cloud_oauth';

export type SupportedHealthMetric =
  'steps' | 'sleepScore' | 'activeMinutes' | 'workouts' | 'recoveryScore';

export interface WearableCapability {
  readonly provider: WearableProvider;
  readonly displayName: string;
  readonly transport: WearableTransport;
  readonly supportedMetrics: readonly SupportedHealthMetric[];
  readonly notes: string;
}

export const WEARABLE_CATALOG: Readonly<Record<WearableProvider, WearableCapability>> = {
  apple_watch: {
    provider: 'apple_watch',
    displayName: 'Apple Watch',
    transport: 'apple_health_companion',
    supportedMetrics: ['steps', 'sleepScore', 'activeMinutes', 'workouts'],
    notes: 'Synced via native iOS HealthKit companion or Apple Shortcuts webhook.',
  },
  whoop: {
    provider: 'whoop',
    displayName: 'WHOOP',
    transport: 'cloud_oauth',
    supportedMetrics: ['sleepScore', 'activeMinutes', 'workouts', 'recoveryScore'],
    notes: 'Synced via WHOOP cloud OAuth2 API (strain converted to active minutes).',
  },
  garmin: {
    provider: 'garmin',
    displayName: 'Garmin',
    transport: 'cloud_oauth',
    supportedMetrics: ['steps', 'sleepScore', 'activeMinutes', 'workouts', 'recoveryScore'],
    notes: 'Synced via Garmin Connect Health API.',
  },
  fitbit: {
    provider: 'fitbit',
    displayName: 'Fitbit',
    transport: 'cloud_oauth',
    supportedMetrics: ['steps', 'sleepScore', 'activeMinutes', 'workouts'],
    notes: 'Synced via Fitbit Web API.',
  },
  oura: {
    provider: 'oura',
    displayName: 'Oura Ring',
    transport: 'cloud_oauth',
    supportedMetrics: ['steps', 'sleepScore', 'activeMinutes', 'recoveryScore'],
    notes: 'Synced via Oura Cloud API v2.',
  },
};

export function getWearableCapability(provider: WearableProvider): WearableCapability {
  return WEARABLE_CATALOG[provider];
}

export function listSupportedWearables(): readonly WearableCapability[] {
  return Object.values(WEARABLE_CATALOG);
}
