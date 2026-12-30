import { describe, expect, it } from 'vitest';
import { PlateVotingTracker } from '../votingTracker';

const baseCarConfig = {
  minVotes: 2,
  voteWindowMs: 900,
  cooldownSeconds: 30,
  allowCustomPlates: false,
};

const baseHandheldConfig = {
  minVotes: 3,
  voteWindowMs: 1800,
  cooldownSeconds: 30,
  allowCustomPlates: false,
};

describe('PlateVotingTracker', () => {
  it('confirms a plate after reaching minVotes inside window (car mode)', () => {
    const tracker = new PlateVotingTracker();

    const f1 = tracker.processCandidates(
      [{ text: 'A8C 12O', confidence: 0.8 }],
      1000,
      baseCarConfig
    );
    expect(f1.confirmed).toHaveLength(0);
    expect(f1.activeVotes.get('ABC120')).toBe(1);

    const f2 = tracker.processCandidates(
      [{ text: 'ABC 120', confidence: 0.92 }],
      1400,
      baseCarConfig
    );
    expect(f2.confirmed).toHaveLength(1);
    expect(f2.confirmed[0].plate).toBe('ABC120');
    expect(f2.confirmed[0].formatted).toBe('ABC 120');
  });

  it('requires 3 votes in handheld mode', () => {
    const tracker = new PlateVotingTracker();

    expect(tracker.processCandidates([{ text: 'XYZ 45A' }], 1000, baseHandheldConfig).confirmed).toHaveLength(0);
    expect(tracker.processCandidates([{ text: 'XYZ 45A' }], 1400, baseHandheldConfig).confirmed).toHaveLength(0);
    const f3 = tracker.processCandidates([{ text: 'XYZ 45A' }], 1800, baseHandheldConfig);
    expect(f3.confirmed).toHaveLength(1);
    expect(f3.confirmed[0].plate).toBe('XYZ45A');
  });

  it('expires votes outside the sliding window', () => {
    const tracker = new PlateVotingTracker();

    tracker.processCandidates([{ text: 'MLB 98F' }], 1000, baseCarConfig);
    const f2 = tracker.processCandidates([{ text: 'MLB 98F' }], 2500, baseCarConfig);
    expect(f2.confirmed).toHaveLength(0);
    expect(f2.activeVotes.get('MLB98F')).toBe(1);
  });

  it('suppresses duplicates during cooldown and allows re-detection after cooldown', () => {
    const tracker = new PlateVotingTracker();

    tracker.processCandidates([{ text: 'KTR 77G' }], 1000, baseCarConfig);
    expect(tracker.processCandidates([{ text: 'KTR 77G' }], 1200, baseCarConfig).confirmed).toHaveLength(1);

    // Still inside 30s cooldown
    tracker.processCandidates([{ text: 'KTR 77G' }], 5000, baseCarConfig);
    expect(tracker.processCandidates([{ text: 'KTR 77G' }], 5200, baseCarConfig).confirmed).toHaveLength(0);

    // After cooldown expires (> 31200 ms)
    tracker.processCandidates([{ text: 'KTR 77G' }], 32000, baseCarConfig);
    const afterCooldown = tracker.processCandidates([{ text: 'KTR 77G' }], 32200, baseCarConfig);
    expect(afterCooldown.confirmed).toHaveLength(1);
  });

  it('counts at most one vote per plate per single frame', () => {
    const tracker = new PlateVotingTracker();
    const res = tracker.processCandidates(
      [{ text: 'ABC 123' }, { text: 'ABC123' }],
      1000,
      baseCarConfig
    );
    expect(res.confirmed).toHaveLength(0);
    expect(res.activeVotes.get('ABC123')).toBe(1);
  });

  it('ignores low-confidence candidates and requires higher confidence for military plates', () => {
    const tracker = new PlateVotingTracker();
    const cfg = { ...baseCarConfig, allowMilitaryPlates: true, minConfidence: 0.65 };

    // Low confidence standard plate rejected
    tracker.processCandidates([{ text: 'ABC 123', confidence: 0.4 }], 1000, cfg);
    expect(
      tracker.processCandidates([{ text: 'ABC 123', confidence: 0.4 }], 1200, cfg).confirmed
    ).toHaveLength(0);

    // Medium confidence military plate (< 0.78) rejected
    tracker.processCandidates([{ text: '304512', confidence: 0.7 }], 2000, cfg);
    expect(
      tracker.processCandidates([{ text: '304512', confidence: 0.7 }], 2200, cfg).confirmed
    ).toHaveLength(0);

    // High confidence military plate (>= 0.78) accepted
    tracker.processCandidates([{ text: '304512', confidence: 0.9 }], 3000, cfg);
    const hit = tracker.processCandidates([{ text: '304512', confidence: 0.9 }], 3200, cfg);
    expect(hit.confirmed).toHaveLength(1);
    expect(hit.confirmed[0].isMilitary).toBe(true);
    expect(hit.confirmed[0].plate).toBe('304512');
  });

  it('instantly confirms standard uncorrected Swedish plates at high confidence', () => {
    const tracker = new PlateVotingTracker();
    const res = tracker.processCandidates(
      [{ text: 'MLB 98F', confidence: 0.93 }],
      1000,
      { ...baseCarConfig, instantConfirmConfidence: 0.88 }
    );
    expect(res.confirmed).toHaveLength(1);
    expect(res.confirmed[0].plate).toBe('MLB98F');
  });

  it('confirms via character-wise consensus across flickering frames with compatible boxes', () => {
    const tracker = new PlateVotingTracker();
    const box = { x: 0.3, y: 0.4, width: 0.3, height: 0.08 };
    const cfg = {
      ...baseCarConfig,
      minVotes: 3,
      voteWindowMs: 2500,
      minConfidence: 0.45,
      instantConfirmConfidence: 0.9,
    };

    const f1 = tracker.processCandidates(
      [{ text: 'WLP311', confidence: 0.65, box }],
      1000,
      cfg
    );
    expect(f1.confirmed).toHaveLength(0);

    const f2 = tracker.processCandidates(
      [
        {
          text: 'WLP317',
          confidence: 0.62,
          box: { x: 0.31, y: 0.4, width: 0.3, height: 0.08 },
        },
      ],
      1200,
      cfg
    );
    expect(f2.confirmed).toHaveLength(0);

    const f3 = tracker.processCandidates(
      [
        {
          text: 'WLG311',
          confidence: 0.63,
          box: { x: 0.29, y: 0.41, width: 0.3, height: 0.08 },
        },
      ],
      1400,
      cfg
    );
    expect(f3.confirmed).toHaveLength(1);
    expect(f3.confirmed[0].plate).toBe('WLP311');
  });

  it('does not mix totally different plates into a fake consensus', () => {
    const tracker = new PlateVotingTracker();
    const box = { x: 0.3, y: 0.4, width: 0.3, height: 0.08 };
    const cfg = {
      ...baseCarConfig,
      minVotes: 3,
      voteWindowMs: 2500,
      minConfidence: 0.45,
      instantConfirmConfidence: 0.9,
    };

    tracker.processCandidates([{ text: 'ABC123', confidence: 0.6, box }], 1000, cfg);
    tracker.processCandidates([{ text: 'XYZ987', confidence: 0.6, box }], 1200, cfg);
    const f3 = tracker.processCandidates(
      [{ text: 'MLB456', confidence: 0.6, box }],
      1400,
      cfg
    );
    expect(f3.confirmed).toHaveLength(0);
  });
});
