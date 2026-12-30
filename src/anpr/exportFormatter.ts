import type { PlateRecord } from './types';

function escapeCsvField(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Formats plate detection records as RFC 4180 CSV with UTF-8 BOM
 * so Excel on Windows/macOS opens Swedish characters (ÅÄÖ) correctly.
 */
export function formatDetectionsAsCsv(records: PlateRecord[]): string {
  const header = [
    'id',
    'regnummer',
    'tidpunkt',
    'latitud',
    'longitud',
    'hastighet_kmh',
    'konfidens',
    'lage',
    'bevakning',
    'etikett',
    'utryckning',
    'utryckning_typ',
  ].join(',');

  const rows = records.map((r) =>
    [
      escapeCsvField(r.id),
      escapeCsvField(r.formattedPlate),
      escapeCsvField(new Date(r.detectedAt).toISOString()),
      escapeCsvField(r.latitude !== null ? r.latitude.toFixed(6) : ''),
      escapeCsvField(r.longitude !== null ? r.longitude.toFixed(6) : ''),
      escapeCsvField(r.speedKmh !== null ? Math.round(r.speedKmh) : ''),
      escapeCsvField(Math.round(r.confidence * 100) / 100),
      escapeCsvField(r.scanMode === 'car' ? 'bil' : 'handhallen'),
      escapeCsvField(r.watchlistMatch ? 'ja' : 'nej'),
      escapeCsvField(r.watchlistLabel ?? ''),
      escapeCsvField(r.isEmergency ? 'ja' : 'nej'),
      escapeCsvField(r.emergencyType ?? ''),
    ].join(',')
  );

  return '\uFEFF' + [header, ...rows].join('\r\n');
}

export function formatDetectionsAsJson(records: PlateRecord[]): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      count: records.length,
      detections: records.map((r) => ({
        id: r.id,
        plate: r.plate,
        formattedPlate: r.formattedPlate,
        detectedAt: new Date(r.detectedAt).toISOString(),
        latitude: r.latitude,
        longitude: r.longitude,
        speedKmh: r.speedKmh,
        confidence: Math.round(r.confidence * 100) / 100,
        scanMode: r.scanMode,
        watchlistMatch: r.watchlistMatch,
        watchlistLabel: r.watchlistLabel,
        isEmergency: r.isEmergency,
        emergencyType: r.emergencyType,
      })),
    },
    null,
    2
  );
}
