import { describe, expect, it } from 'vitest';
import type { WearableProvider } from '../../src/domain/types.js';
import {
  getWearableCapability,
  listSupportedWearables,
  WEARABLE_CATALOG,
} from '../../src/wearables/catalog.js';

describe('wearable catalog', () => {
  const expectedProviders: readonly WearableProvider[] = [
    'apple_watch',
    'whoop',
    'garmin',
    'fitbit',
    'oura',
  ];

  it('includes all core wearables requested for leagues', () => {
    const listedProviders = listSupportedWearables().map((item) => item.provider);
    expect(listedProviders).toEqual(expectedProviders);
    expect(Object.keys(WEARABLE_CATALOG)).toEqual(expectedProviders);
  });

  it('marks Apple Watch as companion/Shortcut transport and others as cloud OAuth', () => {
    expect(getWearableCapability('apple_watch').transport).toBe('apple_health_companion');
    for (const provider of ['whoop', 'garmin', 'fitbit', 'oura'] as const) {
      expect(getWearableCapability(provider).transport).toBe('cloud_oauth');
    }
  });

  it('defines non-empty supported metrics and notes for every wearable', () => {
    for (const capability of listSupportedWearables()) {
      expect(capability.displayName.length).toBeGreaterThan(0);
      expect(capability.supportedMetrics.length).toBeGreaterThan(0);
      expect(capability.notes.length).toBeGreaterThan(0);
    }
  });
});
