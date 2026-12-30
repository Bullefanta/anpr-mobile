import { extractSwedishPlate } from './swedishPlate';
import type { ExtractedPlate, NormalizedBox, OcrCandidate } from './types';

export interface VotingConfig {
  minVotes: number;
  voteWindowMs: number;
  cooldownSeconds: number;
  allowCustomPlates: boolean;
  allowMilitaryPlates?: boolean;
  minConfidence?: number;
  /** Confirm standard uncorrected Swedish plates on the first frame when confidence >= threshold */
  instantConfirmConfidence?: number;
}

export interface TrackingObservation {
  extracted: ExtractedPlate;
  votes: number;
  requiredVotes: number;
  confirmed: boolean;
  inCooldown: boolean;
}

export interface ProcessFrameResult {
  confirmed: ExtractedPlate[];
  observations: TrackingObservation[];
  activeVotes: Map<string, number>;
}

interface PlateState {
  timestamps: number[];
  lastConfirmedAt: number | null;
  lastBox?: NormalizedBox;
  lastConfidence: number;
}

interface StandardObservation {
  plate: string;
  confidence: number;
  timestamp: number;
  box?: NormalizedBox;
  rawText: string;
}

function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff;
}

function boxCompatible(a?: NormalizedBox, b?: NormalizedBox): boolean {
  if (!a || !b) return true;

  const ax1 = a.x + a.width;
  const ay1 = a.y + a.height;
  const bx1 = b.x + b.width;
  const by1 = b.y + b.height;

  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(ax1, bx1);
  const iy1 = Math.min(ay1, by1);
  const iw = Math.max(0, ix1 - ix0);
  const ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  const union = a.width * a.height + b.width * b.height - inter;
  if (union > 0 && inter / union >= 0.12) {
    return true;
  }

  const acx = a.x + a.width / 2;
  const acy = a.y + a.height / 2;
  const bcx = b.x + b.width / 2;
  const bcy = b.y + b.height / 2;
  const dist = Math.hypot(acx - bcx, acy - bcy);
  return dist <= 0.28;
}

/**
 * Multi-frame voting and cooldown tracker with minimum confidence gating
 * and character-wise consensus voting for standard 6-char Swedish plates.
 */
export class PlateVotingTracker {
  private readonly plates = new Map<string, PlateState>();
  private recentStandardObs: StandardObservation[] = [];

  processCandidates(
    candidates: OcrCandidate[],
    nowMs: number,
    config: VotingConfig
  ): ProcessFrameResult {
    const minVotes = Math.max(1, Math.floor(config.minVotes));
    const windowMs = Math.max(100, config.voteWindowMs);
    const cooldownMs = Math.max(0, config.cooldownSeconds * 1000);
    const minConfidence = config.minConfidence ?? 0.62;
    const instantConfirmConfidence = config.instantConfirmConfidence ?? 0.9;

    this.prune(nowMs, Math.max(windowMs * 2, cooldownMs + windowMs));
    this.recentStandardObs = this.recentStandardObs.filter(
      (obs) => nowMs - obs.timestamp <= windowMs
    );

    const confirmed: ExtractedPlate[] = [];
    const observations: TrackingObservation[] = [];
    const seenInFrame = new Set<string>();

    for (const candidate of candidates) {
      const confidence =
        typeof candidate.confidence === 'number' && Number.isFinite(candidate.confidence)
          ? Math.max(0, Math.min(1, candidate.confidence))
          : 0.75;

      // Reject low-confidence hallucinations before parsing or voting
      if (confidence < minConfidence) continue;

      const parsed = extractSwedishPlate(candidate.text, {
        allowCustomPlates: config.allowCustomPlates,
        allowMilitaryPlates: config.allowMilitaryPlates,
      });
      if (!parsed) continue;

      // Require higher confidence for less-constrained custom & numeric military plates
      if (
        (parsed.isCustom || parsed.isMilitary) &&
        confidence < Math.max(minConfidence, 0.78)
      ) {
        continue;
      }

      if (seenInFrame.has(parsed.plate)) continue;
      seenInFrame.add(parsed.plate);

      const state = this.plates.get(parsed.plate) ?? {
        timestamps: [],
        lastConfirmedAt: null,
        lastConfidence: confidence,
      };

      state.timestamps = state.timestamps.filter((t) => nowMs - t <= windowMs);
      state.timestamps.push(nowMs);
      state.lastBox = candidate.box ?? state.lastBox;
      state.lastConfidence = confidence;

      const inCooldown =
        state.lastConfirmedAt !== null && nowMs - state.lastConfirmedAt < cooldownMs;

      const votes = state.timestamps.length;
      const qualifiesInstantConfirm =
        !parsed.isCustom &&
        !parsed.isMilitary &&
        !parsed.corrected &&
        confidence >= instantConfirmConfidence;
      let isConfirmedNow = false;

      if (!inCooldown && (votes >= minVotes || qualifiesInstantConfirm)) {
        isConfirmedNow = true;
        state.lastConfirmedAt = nowMs;
        state.timestamps = [];
      }

      this.plates.set(parsed.plate, state);

      let extracted: ExtractedPlate = {
        plate: parsed.plate,
        formatted: parsed.formatted,
        corrected: parsed.corrected,
        isCustom: parsed.isCustom,
        isMilitary: parsed.isMilitary,
        rawText: candidate.text,
        confidence,
        box: state.lastBox,
      };

      if (isConfirmedNow) {
        confirmed.push(extracted);
        this.recentStandardObs = this.recentStandardObs.filter(
          (obs) =>
            !(
              hammingDistance(obs.plate, parsed.plate) <= 2 &&
              boxCompatible(obs.box, state.lastBox)
            )
        );
      } else if (
        !inCooldown &&
        !parsed.isCustom &&
        !parsed.isMilitary &&
        parsed.plate.length === 6
      ) {
        this.recentStandardObs.push({
          plate: parsed.plate,
          confidence,
          timestamp: nowMs,
          box: state.lastBox,
          rawText: candidate.text,
        });

        const requiredConsensusFrames = Math.max(minVotes, 3);
        const byTimestamp = new Map<number, StandardObservation>();
        for (const obs of this.recentStandardObs) {
          if (nowMs - obs.timestamp > windowMs) continue;
          if (!boxCompatible(obs.box, state.lastBox)) continue;
          if (hammingDistance(obs.plate, parsed.plate) > 2) continue;
          const prev = byTimestamp.get(obs.timestamp);
          if (!prev || obs.confidence > prev.confidence) {
            byTimestamp.set(obs.timestamp, obs);
          }
        }

        const cluster = Array.from(byTimestamp.values());
        if (cluster.length >= requiredConsensusFrames) {
          const consensus = this.buildConsensus(cluster);
          if (consensus && consensus.avgConfidence >= minConfidence) {
            const cParsed = extractSwedishPlate(consensus.text, {
              allowCustomPlates: false,
              allowMilitaryPlates: false,
            });
            if (cParsed && !cParsed.isCustom && !cParsed.isMilitary && cParsed.plate.length === 6) {
              const cState = this.plates.get(cParsed.plate) ?? {
                timestamps: [],
                lastConfirmedAt: null,
                lastConfidence: consensus.avgConfidence,
              };
              const cInCooldown =
                cState.lastConfirmedAt !== null &&
                nowMs - cState.lastConfirmedAt < cooldownMs;
              if (!cInCooldown) {
                isConfirmedNow = true;
                cState.lastConfirmedAt = nowMs;
                cState.timestamps = [];
                cState.lastBox = state.lastBox ?? cState.lastBox;
                cState.lastConfidence = consensus.avgConfidence;
                this.plates.set(cParsed.plate, cState);

                extracted = {
                  plate: cParsed.plate,
                  formatted: cParsed.formatted,
                  corrected: cParsed.corrected,
                  isCustom: false,
                  isMilitary: false,
                  rawText: consensus.text,
                  confidence: consensus.avgConfidence,
                  box: state.lastBox,
                };
                confirmed.push(extracted);

                this.recentStandardObs = this.recentStandardObs.filter(
                  (obs) =>
                    !(
                      hammingDistance(obs.plate, cParsed.plate) <= 2 &&
                      boxCompatible(obs.box, state.lastBox)
                    )
                );
              }
            }
          }
        }
      }

      observations.push({
        extracted,
        votes: isConfirmedNow ? minVotes : votes,
        requiredVotes: minVotes,
        confirmed: isConfirmedNow || inCooldown,
        inCooldown,
      });
    }

    const activeVotes = new Map<string, number>();
    for (const [plate, state] of this.plates.entries()) {
      const validCount = state.timestamps.filter((t) => nowMs - t <= windowMs).length;
      if (validCount > 0) {
        activeVotes.set(plate, validCount);
      }
    }

    return { confirmed, observations, activeVotes };
  }

  reset(): void {
    this.plates.clear();
    this.recentStandardObs = [];
  }

  private buildConsensus(
    cluster: StandardObservation[]
  ): { text: string; avgConfidence: number } | null {
    const minCountPerChar = Math.ceil(cluster.length * 0.55);
    let text = '';
    for (let pos = 0; pos < 6; pos++) {
      const weights = new Map<string, { weight: number; count: number }>();
      for (const obs of cluster) {
        const ch = obs.plate[pos];
        const prev = weights.get(ch) ?? { weight: 0, count: 0 };
        prev.weight += obs.confidence;
        prev.count += 1;
        weights.set(ch, prev);
      }

      let bestChar = '';
      let bestWeight = -1;
      let bestCount = 0;
      for (const [ch, stats] of weights.entries()) {
        if (stats.weight > bestWeight) {
          bestWeight = stats.weight;
          bestChar = ch;
          bestCount = stats.count;
        }
      }

      if (!bestChar || bestCount < minCountPerChar) {
        return null;
      }
      text += bestChar;
    }

    const avgConfidence =
      cluster.reduce((sum, obs) => sum + obs.confidence, 0) / cluster.length;
    return { text, avgConfidence };
  }

  private prune(nowMs: number, maxAgeMs: number): void {
    for (const [plate, state] of this.plates.entries()) {
      const hasRecentVote = state.timestamps.some((t) => nowMs - t <= maxAgeMs);
      const hasRecentConfirm =
        state.lastConfirmedAt !== null && nowMs - state.lastConfirmedAt <= maxAgeMs;
      if (!hasRecentVote && !hasRecentConfirm) {
        this.plates.delete(plate);
      }
    }
  }
}
