import { describe, expect, it } from 'vitest';
import {
  extractSwedishPlate,
  formatSwedishPlate,
  isValidMilitaryPlate,
  isValidSwedishPlate,
  normalizePlateInput,
} from '../swedishPlate';

describe('swedishPlate', () => {
  it('normalizes input by stripping spaces and hyphens', () => {
    expect(normalizePlateInput('abc 123')).toBe('ABC123');
    expect(normalizePlateInput('ab-c·12a')).toBe('ABC12A');
  });

  it('validates classic and post-2019 Swedish plate formats', () => {
    expect(isValidSwedishPlate('ABC123')).toBe(true);
    expect(isValidSwedishPlate('ABC12A')).toBe(true);
    expect(isValidSwedishPlate('MLB98F')).toBe(true);
    expect(isValidSwedishPlate('IBC123')).toBe(false);
    expect(isValidSwedishPlate('AQB123')).toBe(false);
    expect(isValidSwedishPlate('ABV123')).toBe(false);
    expect(isValidSwedishPlate('ABC12I')).toBe(false);
    expect(isValidSwedishPlate('ABC12O')).toBe(false);
    expect(isValidSwedishPlate('ABC12Q')).toBe(false);
    expect(isValidSwedishPlate('ABC12V')).toBe(false);
    expect(isValidSwedishPlate('AB1234')).toBe(false);
    expect(isValidSwedishPlate('ABC1234')).toBe(false);
  });

  it('validates Swedish military 6-digit plates and rejects uniform noise', () => {
    expect(isValidMilitaryPlate('304512')).toBe(true);
    expect(isValidMilitaryPlate('109842')).toBe(true);
    expect(isValidMilitaryPlate('012345')).toBe(false);
    expect(isValidMilitaryPlate('111111')).toBe(false);
    expect(isValidMilitaryPlate('555552')).toBe(false);
    expect(isValidMilitaryPlate('30451')).toBe(false);
  });

  it('formats standard plates with a space and keeps military/custom unspaced', () => {
    expect(formatSwedishPlate('ABC123')).toBe('ABC 123');
    expect(formatSwedishPlate('abc12a')).toBe('ABC 12A');
    expect(formatSwedishPlate('304512')).toBe('304512');
    expect(formatSwedishPlate('CUSTOM')).toBe('CUSTOM');
  });

  it('extracts standard plates and strips EU badge markers', () => {
    expect(extractSwedishPlate('S ABC 123')).toEqual({
      plate: 'ABC123',
      formatted: 'ABC 123',
      corrected: false,
      isCustom: false,
      isMilitary: false,
    });
    expect(extractSwedishPlate('SE MLB 98F')).toEqual({
      plate: 'MLB98F',
      formatted: 'MLB 98F',
      corrected: false,
      isCustom: false,
      isMilitary: false,
    });
    expect(extractSwedishPlate('SABC123')).toEqual({
      plate: 'ABC123',
      formatted: 'ABC 123',
      corrected: false,
      isCustom: false,
      isMilitary: false,
    });
  });

  it('applies strict position-aware OCR error corrections', () => {
    expect(extractSwedishPlate('A8C 12O')).toEqual({
      plate: 'ABC120',
      formatted: 'ABC 120',
      corrected: true,
      isCustom: false,
      isMilitary: false,
    });
    expect(extractSwedishPlate('50L I8A')).toEqual({
      plate: 'SOL18A',
      formatted: 'SOL 18A',
      corrected: true,
      isCustom: false,
      isMilitary: false,
    });
    expect(extractSwedishPlate('DEF L2Q')).toEqual({
      plate: 'DEF120',
      formatted: 'DEF 120',
      corrected: true,
      isCustom: false,
      isMilitary: false,
    });
  });

  it('rejects floor-dirt hallucinations like SS, EE, TT, SSS OOO, and 555 880', () => {
    expect(extractSwedishPlate('SS', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('EE', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('TT', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('SS EE TT', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('SSS OOO', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('EEEEEE', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('555 880', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('SSEE', { allowCustomPlates: true })).toBeNull();
  });

  it('rejects candidates that still contain forbidden letters', () => {
    expect(extractSwedishPlate('IAB 123')).toBeNull();
    expect(extractSwedishPlate('ABV 123')).toBeNull();
    expect(extractSwedishPlate('AQD 123')).toBeNull();
    expect(extractSwedishPlate('ABC 12V')).toBeNull();
  });

  it('extracts Swedish military plates only when enabled and rejects dates/phone numbers', () => {
    expect(extractSwedishPlate('304512')).toBeNull();
    expect(extractSwedishPlate('304512', { allowMilitaryPlates: true })).toEqual({
      plate: '304512',
      formatted: '304512',
      corrected: false,
      isCustom: false,
      isMilitary: true,
    });
    expect(extractSwedishPlate('304 512', { allowMilitaryPlates: true })).toEqual({
      plate: '304512',
      formatted: '304512',
      corrected: false,
      isCustom: false,
      isMilitary: true,
    });
    expect(extractSwedishPlate('0701234567', { allowMilitaryPlates: true })).toBeNull();
    expect(extractSwedishPlate('2026-12-30', { allowMilitaryPlates: true })).toBeNull();
    expect(extractSwedishPlate('111111', { allowMilitaryPlates: true })).toBeNull();
    expect(extractSwedishPlate('012345', { allowMilitaryPlates: true })).toBeNull();
  });

  it('supports optional custom plates and filters common noise words', () => {
    expect(extractSwedishPlate('BOSS')).toBeNull();
    expect(extractSwedishPlate('BOSS', { allowCustomPlates: true })).toEqual({
      plate: 'BOSS',
      formatted: 'BOSS',
      corrected: false,
      isCustom: true,
      isMilitary: false,
    });
    expect(extractSwedishPlate('VOLVO', { allowCustomPlates: true })).toBeNull();
    expect(extractSwedishPlate('12345', { allowCustomPlates: true })).toBeNull();
  });
});
