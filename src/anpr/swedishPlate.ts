/**
 * Swedish license plate validation, formatting and OCR error correction.
 *
 * Standard Swedish plates (since 1973 and updated in 2019):
 * - Positions 1-3: Letters A-H, J-P, R-U, W-Z (excludes I, Q, V, Å, Ä, Ö)
 * - Positions 4-5: Digits 0-9
 * - Position 6:    Digit 0-9 OR letter A-H, J-N, P, R-U, W-Z (excludes I, O, Q, V, Å, Ä, Ö)
 *
 * Swedish Armed Forces (Försvarsmakten) military plates:
 * - Black background with yellow 6-digit number (first digit 1-9).
 */

const VALID_PREFIX_LETTERS = 'ABCDEFGHJKLMNOPRSTUWXYZ';
const VALID_FINAL_LETTERS = 'ABCDEFGHJKLMNPRSTUWXYZ';
const VALID_DIGITS = '0123456789';

const SWEDISH_PLATE_REGEX = /^[A-HJ-PR-UW-Z]{3}[0-9]{2}[0-9A-HJ-NPR-UW-Z]$/;
const MILITARY_PLATE_REGEX = /^[1-9][0-9]{5}$/;

/** Common OCR misreads when a letter is expected (pos 0-2) */
const TO_LETTER_MAP: Record<string, string> = {
  '0': 'O',
  '2': 'Z',
  '4': 'A',
  '5': 'S',
  '6': 'G',
  '8': 'B',
};

/** Common OCR misreads when a digit is expected (pos 3-4) */
const TO_DIGIT_MAP: Record<string, string> = {
  O: '0',
  D: '0',
  Q: '0',
  I: '1',
  L: '1',
  Z: '2',
  S: '5',
  G: '6',
  B: '8',
};

/** Common OCR misreads for final char (pos 5 — I, O, Q are forbidden letters) */
const TO_FINAL_CHAR_MAP: Record<string, string> = {
  O: '0',
  Q: '0',
  I: '1',
  L: '1',
};

/** Words that commonly appear on cars/signs and should not match as custom plates */
const CUSTOM_NOISE_WORDS = new Set([
  'VOLVO',
  'SAAB',
  'SCANDIA',
  'SCANIA',
  'AUDI',
  'BMW',
  'FORD',
  'SKODA',
  'TESLA',
  'TOYOTA',
  'MAZDA',
  'HONDA',
  'NISSAN',
  'KIA',
  'HYUNDAI',
  'OPEL',
  'SEAT',
  'FIAT',
  'JEEP',
  'MINI',
  'TAXI',
  'POLIS',
  'POLISEN',
  'TULL',
  'TULLEN',
  'STOP',
  'SLOW',
  'PARK',
  'ENTRY',
  'EXIT',
  'SE',
]);

export interface ExtractPlateOptions {
  allowCustomPlates?: boolean;
  allowMilitaryPlates?: boolean;
}

export interface ExtractPlateResult {
  plate: string;
  formatted: string;
  corrected: boolean;
  isCustom: boolean;
  isMilitary: boolean;
}

/** Uppercases and strips spaces, hyphens, dots, middots and non-alphanumerics. */
export function normalizePlateInput(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9ÅÄÖ]/g, '');
}

/** Checks if an already-normalized string strictly matches the standard Swedish plate format. */
export function isValidSwedishPlate(plate: string): boolean {
  return SWEDISH_PLATE_REGEX.test(plate);
}

/**
 * Checks if an already-normalized string matches a Swedish military plate
 * (6 digits starting with 1-9, rejecting uniform noise like 111111 / 555555).
 */
export function isValidMilitaryPlate(plate: string): boolean {
  return MILITARY_PLATE_REGEX.test(plate) && !/(.)\1{3,}/.test(plate);
}

/** Formats standard 6-char Swedish plates as "ABC 123" / "ABC 12A". Military & custom plates stay unspaced. */
export function formatSwedishPlate(plate: string): string {
  const normalized = normalizePlateInput(plate);
  if (normalized.length === 6 && isValidSwedishPlate(normalized)) {
    return `${normalized.slice(0, 3)} ${normalized.slice(3)}`;
  }
  return normalized;
}

/**
 * Strips leading EU strip noise such as "S " or "SE " before a plate candidate,
 * returning candidate tokens to scan.
 */
function buildScanTokens(rawText: string): string[] {
  const upper = rawText.toUpperCase().replace(/[·•\-_.|:/\\]+/g, ' ').trim();
  if (!upper) return [];

  const tokens: string[] = [];

  const lines = upper.split(/[\r\n]+/);
  for (const line of lines) {
    const cleaned = line
      .trim()
      .replace(/^(?:SE|S)\s+(?=[A-Z0-9]{2,4}\s?[A-Z0-9]{2,4}\b)/, '')
      .replace(/[^A-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned) continue;

    const parts = cleaned.split(' ');
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].length >= 6) {
        tokens.push(parts[i]);
      }
      if (i + 1 < parts.length) {
        const pair = parts[i] + parts[i + 1];
        if (parts[i] === 'S' || parts[i] === 'SE') {
          if (parts[i + 1].length >= 6) {
            tokens.push(parts[i + 1]);
          }
        } else if (pair.length >= 6 && pair.length <= 8) {
          tokens.push(pair);
        }
      }
      if (i + 2 < parts.length) {
        if (parts[i] === 'S' || parts[i] === 'SE') {
          const afterCountry = parts[i + 1] + parts[i + 2];
          if (afterCountry.length >= 6 && afterCountry.length <= 8) {
            tokens.push(afterCountry);
          }
        }
      }
    }

    const joined = parts.join('');
    if (joined.length >= 6 && joined.length <= 12) {
      tokens.push(joined);
    }
  }

  return tokens;
}

/**
 * Attempts to coerce a 6-character string into a valid Swedish plate using
 * strict position-aware OCR substitution rules. Rejects excessive coercion
 * so random floor/texture noise like "SS EE TT", "SSS OOO", or "555880"
 * never turns into a fake license plate.
 */
function tryCorrectSixChar(
  candidate: string
): { plate: string; corrected: boolean; diffs: number } | null {
  if (candidate.length !== 6) return null;

  let out = '';
  let diffs = 0;
  let naturalLettersInPrefix = 0;
  let naturalDigitsInSuffix = 0;

  for (let i = 0; i < 6; i++) {
    const ch = candidate[i];
    if (i < 3) {
      if (VALID_PREFIX_LETTERS.includes(ch)) {
        out += ch;
        naturalLettersInPrefix++;
      } else if (
        TO_LETTER_MAP[ch] &&
        VALID_PREFIX_LETTERS.includes(TO_LETTER_MAP[ch])
      ) {
        out += TO_LETTER_MAP[ch];
        diffs++;
      } else {
        return null;
      }
    } else if (i < 5) {
      if (VALID_DIGITS.includes(ch)) {
        out += ch;
        naturalDigitsInSuffix++;
      } else if (TO_DIGIT_MAP[ch]) {
        out += TO_DIGIT_MAP[ch];
        diffs++;
      } else {
        return null;
      }
    } else {
      if (VALID_DIGITS.includes(ch)) {
        out += ch;
        naturalDigitsInSuffix++;
      } else if (VALID_FINAL_LETTERS.includes(ch)) {
        out += ch;
      } else if (TO_FINAL_CHAR_MAP[ch]) {
        out += TO_FINAL_CHAR_MAP[ch];
        diffs++;
      } else {
        return null;
      }
    }
  }

  // Anti-false-positive guards
  if (diffs > 3) return null;
  if (naturalLettersInPrefix === 0) return null;
  if (naturalDigitsInSuffix === 0) return null;
  if (diffs >= 2 && out[0] === out[1] && out[1] === out[2]) return null;
  if (!isValidSwedishPlate(out)) return null;

  return { plate: out, corrected: diffs > 0, diffs };
}

function findBestStandardMatch(rawText: string): ExtractPlateResult | null {
  const tokens = buildScanTokens(rawText);
  let best: { plate: string; corrected: boolean; penalty: number } | null = null;

  for (const rawToken of tokens) {
    const candidatesToScan = [rawToken];
    if (rawToken.length === 7 && rawToken.startsWith('S')) {
      candidatesToScan.push(rawToken.slice(1));
    }
    if (rawToken.length === 8 && rawToken.startsWith('SE')) {
      candidatesToScan.push(rawToken.slice(2));
    }

    for (const token of candidatesToScan) {
      if (token.length < 6 || token.length > 12) continue;

      for (let start = 0; start <= token.length - 6; start++) {
        const slice = token.slice(start, start + 6);
        const res = tryCorrectSixChar(slice);
        if (!res) continue;

        const lengthPenalty = (token.length - 6) * 0.25;
        const penalty = res.diffs + lengthPenalty;

        if (!best || penalty < best.penalty) {
          best = { plate: res.plate, corrected: res.corrected, penalty };
          if (penalty === 0) {
            return {
              plate: res.plate,
              formatted: formatSwedishPlate(res.plate),
              corrected: false,
              isCustom: false,
              isMilitary: false,
            };
          }
        }
      }
    }
  }

  if (!best) return null;
  return {
    plate: best.plate,
    formatted: formatSwedishPlate(best.plate),
    corrected: best.corrected,
    isCustom: false,
    isMilitary: false,
  };
}

/**
 * Extracts an isolated Swedish 6-digit military plate (e.g. "304512" or "304 512").
 * Rejects dates (YYYY-MM-DD), phone numbers (7+ digits), and tokens attached to letters.
 */
function findMilitaryPlate(rawText: string): ExtractPlateResult | null {
  const lines = rawText.toUpperCase().split(/[\r\n]+/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    // Reject ISO/numeric dates
    if (/\b\d{4}-\d{2}-\d{2}\b/.test(line)) continue;
    // Reject long numeric strings (phone numbers / serial codes)
    const compact = line.replace(/\s+/g, '');
    if (/^\d{7,}$/.test(compact)) continue;

    // Exact standalone 6-digit or 3+3 spaced/hyphenated military plate
    const standalone = line.match(/^(?:(?:SE|S)\s+)?([1-9][0-9]{2})[\s·-]?([0-9]{3})[.,;:]*$/);
    if (standalone) {
      const plate = standalone[1] + standalone[2];
      if (isValidMilitaryPlate(plate)) {
        return {
          plate,
          formatted: plate,
          corrected: false,
          isCustom: false,
          isMilitary: true,
        };
      }
    }

    // Check individual whitespace-separated tokens and adjacent 3-digit pairs
    const tokens = line.split(/\s+/).map((t) => t.replace(/[.,;:]+$/, ''));
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (/^[1-9][0-9]{2}[-·][0-9]{3}$/.test(token)) {
        const compactMil = token.replace(/[-·]/g, '');
        if (isValidMilitaryPlate(compactMil)) {
          return {
            plate: compactMil,
            formatted: compactMil,
            corrected: false,
            isCustom: false,
            isMilitary: true,
          };
        }
      }
      if (/^[1-9][0-9]{5}$/.test(token) && isValidMilitaryPlate(token)) {
        return {
          plate: token,
          formatted: token,
          corrected: false,
          isCustom: false,
          isMilitary: true,
        };
      }
      if (
        i + 1 < tokens.length &&
        /^[1-9][0-9]{2}$/.test(token) &&
        /^[0-9]{3}$/.test(tokens[i + 1])
      ) {
        const pairMil = token + tokens[i + 1];
        if (isValidMilitaryPlate(pairMil)) {
          return {
            plate: pairMil,
            formatted: pairMil,
            corrected: false,
            isCustom: false,
            isMilitary: true,
          };
        }
      }
    }
  }
  return null;
}

/**
 * Extracts a Swedish license plate from raw OCR text.
 * Supports optional Swedish military plates (6 digits) and custom plates (3-7 chars).
 */
export function extractSwedishPlate(
  rawText: string,
  options?: ExtractPlateOptions
): ExtractPlateResult | null {
  if (!rawText || typeof rawText !== 'string') return null;

  const standard = findBestStandardMatch(rawText);
  if (standard) return standard;

  if (options?.allowMilitaryPlates) {
    const military = findMilitaryPlate(rawText);
    if (military) return military;
  }

  if (options?.allowCustomPlates) {
    const cleaned = rawText
      .toUpperCase()
      .replace(/^(?:SE|S)\s+/, '')
      .replace(/[^A-Z0-9ÅÄÖ]/g, '');

    if (
      cleaned.length >= 3 &&
      cleaned.length <= 7 &&
      /^[A-Z0-9ÅÄÖ]+$/.test(cleaned) &&
      !CUSTOM_NOISE_WORDS.has(cleaned) &&
      !/^\d+$/.test(cleaned) &&
      // Reject floor/texture noise: "SSS", "SSEE", "SSEETT", "EEE"
      !/(.)\1{2,}/.test(cleaned) &&
      !/^([A-Z0-9])\1([A-Z0-9])\2/.test(cleaned) &&
      new Set(cleaned).size >= 2
    ) {
      return {
        plate: cleaned,
        formatted: cleaned,
        corrected: false,
        isCustom: true,
        isMilitary: false,
      };
    }
  }

  return null;
}
