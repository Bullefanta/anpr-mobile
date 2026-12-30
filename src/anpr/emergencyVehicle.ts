import type {
  EmergencyVehicleType,
  NormalizedBox,
  OcrCandidate,
  WatchlistCategory,
} from './types';

export interface EmergencyDetection {
  isEmergency: true;
  type: EmergencyVehicleType;
  label: string;
  matchedKeyword: string;
  box?: NormalizedBox;
}

const EMERGENCY_LABELS: Record<EmergencyVehicleType, string> = {
  police: 'Polis',
  ambulance: 'Ambulans',
  fire: 'Räddningstjänst',
  customs: 'Tullverket',
  coastguard: 'Kustbevakningen',
  guard: 'Ordningsvakt',
  military: 'Försvarsmakten',
  emergency: 'Utryckning',
};

const EMERGENCY_PATTERNS: { type: EmergencyVehicleType; keywords: string[] }[] = [
  { type: 'police', keywords: ['POLISEN', 'POLIS'] },
  { type: 'ambulance', keywords: ['AMBULANS', 'AMBULANCE', 'SJUKTRANSPORT'] },
  { type: 'fire', keywords: ['RADDNINGSTJANST', 'BRANDKAR', 'BRANDBIL'] },
  { type: 'customs', keywords: ['TULLVERKET', 'TULLEN', 'TULL'] },
  { type: 'coastguard', keywords: ['KUSTBEVAKNINGEN', 'KUSTBEVAKNING'] },
  { type: 'guard', keywords: ['ORDNINGSVAKT', 'SKYDDSVAKT'] },
  { type: 'military', keywords: ['FORSVARSMAKTEN', 'MILITARPOLIS', 'HEMVARNET'] },
  { type: 'emergency', keywords: ['UTRYCKNINGSFORDON', 'UTRYCKNING'] },
];

export function isEmergencyCategory(
  category?: WatchlistCategory | null
): category is EmergencyVehicleType {
  return (
    category === 'police' ||
    category === 'ambulance' ||
    category === 'fire' ||
    category === 'customs' ||
    category === 'coastguard' ||
    category === 'guard' ||
    category === 'military' ||
    category === 'emergency'
  );
}

export function getEmergencyLabel(type: EmergencyVehicleType): string {
  return EMERGENCY_LABELS[type];
}

function normalizeForKeywordMatch(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[ÅÄ]/g, 'A')
    .replace(/Ö/g, 'O')
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/[^A-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks OCR candidates from the current frame for visible Swedish emergency,
 * authority, or military vehicle markings. Ignores low-confidence noise (< 0.60).
 */
export function detectEmergencyInCandidates(
  candidates: OcrCandidate[]
): EmergencyDetection | null {
  for (const candidate of candidates) {
    if (!candidate.text) continue;
    if (
      typeof candidate.confidence === 'number' &&
      Number.isFinite(candidate.confidence) &&
      candidate.confidence < 0.6
    ) {
      continue;
    }

    const normalized = normalizeForKeywordMatch(candidate.text);
    if (!normalized) continue;

    const tokens = normalized.split(' ');
    for (const group of EMERGENCY_PATTERNS) {
      for (const keyword of group.keywords) {
        if (tokens.includes(keyword)) {
          return {
            isEmergency: true,
            type: group.type,
            label: getEmergencyLabel(group.type),
            matchedKeyword: keyword,
            box: candidate.box,
          };
        }
      }
    }
  }

  return null;
}
