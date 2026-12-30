import * as SQLite from 'expo-sqlite';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type EmergencyVehicleType,
  type PlateRecord,
  type ScanMode,
  type WatchlistCategory,
  type WatchlistEntry,
} from '@/src/anpr/types';

const DB_NAME = 'anpr.db';
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync(DB_NAME);
  }
  return dbPromise;
}

async function safeAlter(db: SQLite.SQLiteDatabase, sql: string): Promise<void> {
  try {
    await db.execAsync(sql);
  } catch {
    // Column already exists
  }
}

export async function initDatabase(): Promise<void> {
  const db = await getDb();
  await db.execAsync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS detections (
      id TEXT PRIMARY KEY NOT NULL,
      plate TEXT NOT NULL,
      formatted_plate TEXT NOT NULL,
      detected_at INTEGER NOT NULL,
      latitude REAL,
      longitude REAL,
      speed_kmh REAL,
      confidence REAL NOT NULL,
      scan_mode TEXT NOT NULL,
      image_uri TEXT,
      watchlist_match INTEGER NOT NULL DEFAULT 0,
      watchlist_label TEXT,
      is_emergency INTEGER NOT NULL DEFAULT 0,
      emergency_type TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_detections_detected_at
      ON detections(detected_at DESC);

    CREATE INDEX IF NOT EXISTS idx_detections_plate
      ON detections(plate);

    CREATE TABLE IF NOT EXISTS watchlist (
      id TEXT PRIMARY KEY NOT NULL,
      plate TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      alert_enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);

  // Idempotent migrations for existing installations
  await safeAlter(
    db,
    'ALTER TABLE detections ADD COLUMN is_emergency INTEGER NOT NULL DEFAULT 0;'
  );
  await safeAlter(
    db,
    'ALTER TABLE detections ADD COLUMN emergency_type TEXT;'
  );
  await safeAlter(
    db,
    "ALTER TABLE watchlist ADD COLUMN category TEXT NOT NULL DEFAULT 'general';"
  );
}

interface DetectionRow {
  id: string;
  plate: string;
  formatted_plate: string;
  detected_at: number;
  latitude: number | null;
  longitude: number | null;
  speed_kmh: number | null;
  confidence: number;
  scan_mode: string;
  image_uri: string | null;
  watchlist_match: number;
  watchlist_label: string | null;
  is_emergency?: number;
  emergency_type?: string | null;
}

function mapDetectionRow(row: DetectionRow): PlateRecord {
  return {
    id: row.id,
    plate: row.plate,
    formattedPlate: row.formatted_plate,
    detectedAt: row.detected_at,
    latitude: row.latitude,
    longitude: row.longitude,
    speedKmh: row.speed_kmh,
    confidence: row.confidence,
    scanMode: row.scan_mode === 'handheld' ? 'handheld' : ('car' as ScanMode),
    imageUri: row.image_uri,
    watchlistMatch: row.watchlist_match === 1,
    watchlistLabel: row.watchlist_label,
    isEmergency: row.is_emergency === 1,
    emergencyType: (row.emergency_type as EmergencyVehicleType | null) ?? null,
  };
}

export async function insertDetection(record: PlateRecord): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO detections (
      id, plate, formatted_plate, detected_at, latitude, longitude,
      speed_kmh, confidence, scan_mode, image_uri, watchlist_match,
      watchlist_label, is_emergency, emergency_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      record.id,
      record.plate,
      record.formattedPlate,
      record.detectedAt,
      record.latitude,
      record.longitude,
      record.speedKmh,
      record.confidence,
      record.scanMode,
      record.imageUri,
      record.watchlistMatch ? 1 : 0,
      record.watchlistLabel,
      record.isEmergency ? 1 : 0,
      record.emergencyType,
    ]
  );
}

export async function getDetections(filter?: {
  query?: string;
  watchlistOnly?: boolean;
  emergencyOnly?: boolean;
  limit?: number;
}): Promise<PlateRecord[]> {
  const db = await getDb();
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (filter?.watchlistOnly) {
    clauses.push('watchlist_match = 1');
  }
  if (filter?.emergencyOnly) {
    clauses.push('is_emergency = 1');
  }

  const trimmed = filter?.query?.trim();
  if (trimmed) {
    const q = `%${trimmed.toUpperCase().replace(/\s+/g, '')}%`;
    clauses.push(
      "(plate LIKE ? OR REPLACE(UPPER(formatted_plate), ' ', '') LIKE ? OR UPPER(COALESCE(watchlist_label, '')) LIKE ? OR UPPER(COALESCE(emergency_type, '')) LIKE ?)"
    );
    params.push(q, q, `%${trimmed.toUpperCase()}%`, `%${trimmed.toUpperCase()}%`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(filter?.limit ?? 500, 2000));
  params.push(limit);

  const rows = await db.getAllAsync<DetectionRow>(
    `SELECT * FROM detections ${where} ORDER BY detected_at DESC LIMIT ?`,
    params
  );
  return rows.map(mapDetectionRow);
}

export async function deleteDetection(id: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ image_uri: string | null }>(
    'SELECT image_uri FROM detections WHERE id = ?',
    [id]
  );
  await db.runAsync('DELETE FROM detections WHERE id = ?', [id]);
  return row?.image_uri ?? null;
}

export async function clearDetections(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM detections');
}

interface WatchlistRow {
  id: string;
  plate: string;
  label: string;
  notes: string;
  category?: string;
  alert_enabled: number;
  created_at: number;
}

function mapWatchlistRow(row: WatchlistRow): WatchlistEntry {
  return {
    id: row.id,
    plate: row.plate,
    label: row.label,
    notes: row.notes,
    category: (row.category as WatchlistCategory) ?? 'general',
    alertEnabled: row.alert_enabled === 1,
    createdAt: row.created_at,
  };
}

export async function getWatchlist(): Promise<WatchlistEntry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<WatchlistRow>(
    'SELECT * FROM watchlist ORDER BY created_at DESC'
  );
  return rows.map(mapWatchlistRow);
}

export async function upsertWatchlistEntry(entry: WatchlistEntry): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO watchlist (id, plate, label, notes, category, alert_enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(plate) DO UPDATE SET
       label = excluded.label,
       notes = excluded.notes,
       category = excluded.category,
       alert_enabled = excluded.alert_enabled`,
    [
      entry.id,
      entry.plate,
      entry.label,
      entry.notes,
      entry.category,
      entry.alertEnabled ? 1 : 0,
      entry.createdAt,
    ]
  );
}

export async function deleteWatchlistEntry(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM watchlist WHERE id = ?', [id]);
}

export async function toggleWatchlistAlert(
  id: string,
  enabled: boolean
): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE watchlist SET alert_enabled = ? WHERE id = ?', [
    enabled ? 1 : 0,
    id,
  ]);
}

export async function getSettings(): Promise<AppSettings> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM settings'
  );
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (row.key in DEFAULT_SETTINGS) {
      try {
        merged[row.key] = JSON.parse(row.value);
      } catch {
        // Ignore malformed setting entry
      }
    }
  }
  return merged as unknown as AppSettings;
}

export async function saveSettings(partial: Partial<AppSettings>): Promise<void> {
  const db = await getDb();
  const entries = Object.entries(partial);
  for (const [key, value] of entries) {
    await db.runAsync(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, JSON.stringify(value)]
    );
  }
}
