import { describe, expect, it } from 'vitest';
import type { RoutingPrefs } from '../types';
import {
  buildBikeProfile,
  buildFahrrAdamProfile,
  buildPedestrianProfile,
  computeProfileWeights,
  DEFAULT_PREFS,
  prefsCacheKey,
  sanitizePrefs,
} from './profileBuilder';

describe('profileBuilder', () => {
  it('increases penalties monotonically with slider aversion', () => {
    const low = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 10,
      trafficLightAversion: 10,
    });
    const mid = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 50,
      trafficLightAversion: 50,
    });
    const high = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 95,
      trafficLightAversion: 95,
    });

    expect(mid.cobblePenalty).toBeGreaterThan(low.cobblePenalty);
    expect(high.cobblePenalty).toBeGreaterThan(mid.cobblePenalty);
    expect(high.cobblePenalty).toBeGreaterThan(low.cobblePenalty * 5);
    expect(high.settPenalty).toBeGreaterThan(low.settPenalty * 5);
    expect(high.trafficSignalCost).toBeGreaterThan(low.trafficSignalCost * 5);
  });

  it('clamps NaN, negative, and >100 slider values safely without producing NaN', () => {
    const weirdPrefs: RoutingPrefs[] = [
      { ...DEFAULT_PREFS, cobblestoneAversion: Number.NaN, trafficLightAversion: Number.NaN },
      { ...DEFAULT_PREFS, cobblestoneAversion: -50, trafficLightAversion: -10 },
      { ...DEFAULT_PREFS, cobblestoneAversion: 250, trafficLightAversion: 999 },
      {
        ...DEFAULT_PREFS,
        cobblestoneAversion: Number.POSITIVE_INFINITY,
        trafficLightAversion: Number.NEGATIVE_INFINITY,
      },
    ];

    const minWeights = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 0,
      trafficLightAversion: 0,
    });
    const maxWeights = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 100,
      trafficLightAversion: 100,
    });

    for (const prefs of weirdPrefs) {
      const w = computeProfileWeights(prefs);
      expect(Number.isFinite(w.cobblePenalty)).toBe(true);
      expect(Number.isFinite(w.settPenalty)).toBe(true);
      expect(Number.isFinite(w.unpavedPenalty)).toBe(true);
      expect(Number.isFinite(w.badSmoothnessPenalty)).toBe(true);
      expect(Number.isFinite(w.intermediateSmoothnessPenalty)).toBe(true);
      expect(Number.isFinite(w.pavingStonesPenalty)).toBe(true);
      expect(Number.isFinite(w.trafficSignalCost)).toBe(true);
      expect(w.cobblePenalty).toBeGreaterThanOrEqual(0);
      expect(w.cobblePenalty).toBeLessThanOrEqual(maxWeights.cobblePenalty);
      expect(w.trafficSignalCost).toBeGreaterThanOrEqual(0);
      expect(w.trafficSignalCost).toBeLessThanOrEqual(maxWeights.trafficSignalCost);

      const brf = buildFahrrAdamProfile(prefs);
      expect(brf).not.toContain('NaN');
      expect(brf).not.toContain('Infinity');
    }

    const negWeights = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: -25,
      trafficLightAversion: -25,
    });
    expect(negWeights.cobblePenalty).toBe(minWeights.cobblePenalty);
    expect(negWeights.trafficSignalCost).toBe(minWeights.trafficSignalCost);

    const overWeights = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 150,
      trafficLightAversion: 150,
    });
    expect(overWeights.cobblePenalty).toBe(maxWeights.cobblePenalty);
    expect(overWeights.trafficSignalCost).toBe(maxWeights.trafficSignalCost);
  });

  it('does not invert pavingStonesPenalty above cobblePenalty when cobblestoneAversion is 0', () => {
    const zeroWithPavers = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 0,
      avoidPavingStones: true,
    });
    expect(zeroWithPavers.pavingStonesPenalty).toBeLessThanOrEqual(
      zeroWithPavers.cobblePenalty,
    );
    expect(zeroWithPavers.cobblePenalty).toBeGreaterThanOrEqual(0);
  });

  it('reflects avoidPavingStones, preferQuietStreets, and allowSteps in weights and BRF output', () => {
    const withPavers = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 80,
      avoidPavingStones: true,
    });
    const withoutPavers = computeProfileWeights({
      ...DEFAULT_PREFS,
      cobblestoneAversion: 80,
      avoidPavingStones: false,
    });
    expect(withPavers.pavingStonesPenalty).toBeGreaterThan(
      withoutPavers.pavingStonesPenalty,
    );

    const quiet = computeProfileWeights({ ...DEFAULT_PREFS, preferQuietStreets: true });
    const direct = computeProfileWeights({ ...DEFAULT_PREFS, preferQuietStreets: false });
    expect(quiet.considerTraffic).toBeGreaterThan(direct.considerTraffic);

    const brfStepsAllowed = buildFahrrAdamProfile({
      ...DEFAULT_PREFS,
      allowSteps: true,
      preferQuietStreets: false,
    });
    const brfNoSteps = buildFahrrAdamProfile({
      ...DEFAULT_PREFS,
      allowSteps: false,
      preferQuietStreets: true,
    });

    expect(brfStepsAllowed).toContain('assign allow_steps = true');
    expect(brfNoSteps).toContain('assign allow_steps = false');
    expect(brfStepsAllowed).toContain(`assign consider_traffic = ${direct.considerTraffic}`);
    expect(brfNoSteps).toContain(`assign consider_traffic = ${quiet.considerTraffic}`);
  });

  it('generates valid BRouter sections and includes smooth cycleway override', () => {
    const brf = buildFahrrAdamProfile(DEFAULT_PREFS);
    expect(brf).toContain('---context:global');
    expect(brf).toContain('---context:way');
    expect(brf).toContain('---context:node');
    expect(brf).toContain('cycleway:surface=asphalt|concrete');
    expect(brf).toContain('highway=traffic_signals');
    expect(brf).not.toContain('unhewn_cobblestone');
    expect(brf).not.toContain('NaN');
  });

  it('varies prefsCacheKey across all preference fields including travelMode', () => {
    const baseKey = prefsCacheKey(DEFAULT_PREFS);
    expect(prefsCacheKey({ ...DEFAULT_PREFS })).toBe(baseKey);
    expect(baseKey.startsWith('bike-')).toBe(true);

    const variants: RoutingPrefs[] = [
      { ...DEFAULT_PREFS, travelMode: 'walk' },
      { ...DEFAULT_PREFS, cobblestoneAversion: DEFAULT_PREFS.cobblestoneAversion - 10 },
      { ...DEFAULT_PREFS, trafficLightAversion: DEFAULT_PREFS.trafficLightAversion - 10 },
      { ...DEFAULT_PREFS, avoidPavingStones: !DEFAULT_PREFS.avoidPavingStones },
      { ...DEFAULT_PREFS, preferQuietStreets: !DEFAULT_PREFS.preferQuietStreets },
      { ...DEFAULT_PREFS, allowSteps: !DEFAULT_PREFS.allowSteps },
    ];

    const keys = new Set([baseKey, ...variants.map(prefsCacheKey)]);
    expect(keys.size).toBe(variants.length + 1);
    expect(prefsCacheKey({ ...DEFAULT_PREFS, travelMode: 'walk' }).startsWith('walk-')).toBe(true);
  });

  it('normalizes travelMode in sanitizePrefs and delegates buildFahrrAdamProfile by mode', () => {
    expect(DEFAULT_PREFS.travelMode).toBe('bike');
    expect(sanitizePrefs({ ...DEFAULT_PREFS, travelMode: undefined }).travelMode).toBe('bike');
    expect(sanitizePrefs({ ...DEFAULT_PREFS, travelMode: 'walk' }).travelMode).toBe('walk');

    const bikePrefs: RoutingPrefs = { ...DEFAULT_PREFS, travelMode: 'bike' };
    const walkPrefs: RoutingPrefs = { ...DEFAULT_PREFS, travelMode: 'walk', allowSteps: true };

    expect(buildFahrrAdamProfile(bikePrefs)).toBe(buildBikeProfile(bikePrefs));
    expect(buildFahrrAdamProfile(walkPrefs)).toBe(buildPedestrianProfile(walkPrefs));
  });

  it('generates a valid pedestrian BRF profile respecting steps, surfaces, quiet streets, and signals', () => {
    const walkWithSteps = buildPedestrianProfile({
      ...DEFAULT_PREFS,
      travelMode: 'walk',
      allowSteps: true,
      cobblestoneAversion: 90,
      trafficLightAversion: 75,
      preferQuietStreets: true,
    });
    const walkStepFree = buildPedestrianProfile({
      ...DEFAULT_PREFS,
      travelMode: 'walk',
      allowSteps: false,
      cobblestoneAversion: 90,
      trafficLightAversion: 75,
      preferQuietStreets: false,
    });

    expect(walkWithSteps).toContain('---context:global');
    expect(walkWithSteps).toContain('---context:way');
    expect(walkWithSteps).toContain('---context:node');
    expect(walkWithSteps).toContain('assign validForFoot = true');
    expect(walkWithSteps).toContain('assign considerTurnRestrictions = false');
    expect(walkWithSteps).toContain('assign turnInstructionMode = 3');
    expect(walkWithSteps).toContain('assign maxSpeed = 6');
    expect(walkWithSteps).toContain('assign allow_steps = true');
    expect(walkWithSteps).toContain('highway=traffic_signals');
    expect(walkWithSteps).toContain('crossing=traffic_signals');
    expect(walkWithSteps).not.toContain('validForBikes');
    expect(walkWithSteps).not.toContain('NaN');
    expect(walkWithSteps).not.toContain('Infinity');

    // Pedestrian signal detour cost should be gentler than bike mode for the same aversion
    const bikeAt75 = buildBikeProfile({
      ...DEFAULT_PREFS,
      travelMode: 'bike',
      trafficLightAversion: 75,
    });
    const walkSignalMatch = walkWithSteps.match(/if is_signal then (\d+) else 0/);
    const bikeSignalMatch = bikeAt75.match(/if is_signal then (\d+) else 0/);
    expect(walkSignalMatch).not.toBeNull();
    expect(bikeSignalMatch).not.toBeNull();
    expect(Number(walkSignalMatch![1])).toBeGreaterThan(0);
    expect(Number(walkSignalMatch![1])).toBeLessThan(Number(bikeSignalMatch![1]));

    expect(walkStepFree).toContain('assign allow_steps = false');
    expect(walkStepFree).toContain('assign consider_traffic = 0.1');
    expect(walkWithSteps).toContain('assign consider_traffic = 0.55');
  });
});
