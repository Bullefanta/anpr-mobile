import { describe, expect, it } from 'vitest';
import {
  formatDetectionsAsCsv,
  formatDetectionsAsJson,
} from '../exportFormatter';
import type { PlateRecord } from '../types';

const sampleRecords: PlateRecord[] = [
  {
    id: 'det-1',
    plate: 'ABC123',
    formattedPlate: 'ABC 123',
    detectedAt: Date.UTC(2026, 11, 30, 9, 30, 0),
    latitude: 59.329323,
    longitude: 18.068581,
    speedKmh: 72.4,
    confidence: 0.946,
    scanMode: 'car',
    imageUri: null,
    watchlistMatch: true,
    watchlistLabel: 'Företagsbil, "ÅÄÖ"',
    isEmergency: true,
    emergencyType: 'police',
  },
  {
    id: 'det-2',
    plate: 'MLB98F',
    formattedPlate: 'MLB 98F',
    detectedAt: Date.UTC(2026, 11, 30, 9, 31, 0),
    latitude: null,
    longitude: null,
    speedKmh: null,
    confidence: 0.88,
    scanMode: 'handheld',
    imageUri: null,
    watchlistMatch: false,
    watchlistLabel: null,
    isEmergency: false,
    emergencyType: null,
  },
];

describe('exportFormatter', () => {
  it('formats detections as RFC 4180 CSV with UTF-8 BOM and emergency columns', () => {
    const csv = formatDetectionsAsCsv(sampleRecords);
    expect(csv.startsWith('\uFEFF')).toBe(true);

    const lines = csv.slice(1).split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'id,regnummer,tidpunkt,latitud,longitud,hastighet_kmh,konfidens,lage,bevakning,etikett,utryckning,utryckning_typ'
    );
    expect(lines[1]).toContain('ABC 123');
    expect(lines[1]).toContain('59.329323,18.068581,72,0.95,bil,ja');
    expect(lines[1]).toContain('"Företagsbil, ""ÅÄÖ""",ja,police');
    expect(lines[2]).toContain('MLB 98F');
    expect(lines[2]).toContain(',,,0.88,handhallen,nej,,nej,');
  });

  it('formats detections as valid JSON with count, ISO timestamps, and emergency flags', () => {
    const parsed = JSON.parse(formatDetectionsAsJson(sampleRecords));
    expect(parsed.count).toBe(2);
    expect(parsed.detections[0].plate).toBe('ABC123');
    expect(parsed.detections[0].isEmergency).toBe(true);
    expect(parsed.detections[0].emergencyType).toBe('police');
    expect(parsed.detections[1].isEmergency).toBe(false);
    expect(parsed.detections[1].emergencyType).toBeNull();
  });
});
