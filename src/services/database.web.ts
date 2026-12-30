import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type PlateRecord,
  type WatchlistEntry,
} from '@/src/anpr/types';

const DETECTIONS_KEY = 'anpr_detections_v1';
const WATCHLIST_KEY = 'anpr_watchlist_v1';
const SETTINGS_KEY = 'anpr_settings_v1';
const SETTINGS_MIGRATION_V2_KEY = 'anpr_settings_migrated_v2';
const MAX_STORED_DETECTIONS = 250;

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    if (key === DETECTIONS_KEY && Array.isArray(value)) {
      const stripped = (value as PlateRecord[]).map((item, idx) =>
        idx >= 25 ? { ...item, imageUri: null } : item
      );
      try {
        window.localStorage.setItem(key, JSON.stringify(stripped));
        return;
      } catch {
        const minimal = (value as PlateRecord[]).map((item) => ({
          ...item,
          imageUri: null,
        }));
        try {
          window.localStorage.setItem(key, JSON.stringify(minimal));
        } catch {
          // Storage full; ignore
        }
      }
    }
  }
}

function normalizeDetection(item: Partial<PlateRecord> & PlateRecord): PlateRecord {
  return {
    ...item,
    isEmergency: Boolean(item.isEmergency),
    emergencyType: item.emergencyType ?? null,
  };
}

function normalizeWatchlistItem(
  item: Partial<WatchlistEntry> & WatchlistEntry
): WatchlistEntry {
  return {
    ...item,
    category: item.category ?? 'general',
  };
}

export async function initDatabase(): Promise<void> {
  // localStorage requires no async schema setup
}

export async function insertDetection(record: PlateRecord): Promise<void> {
  const existing = readJson<PlateRecord[]>(DETECTIONS_KEY, []);
  const next = [record, ...existing.filter((item) => item.id !== record.id)].slice(
    0,
    MAX_STORED_DETECTIONS
  );
  writeJson(DETECTIONS_KEY, next);
}

export async function getDetections(filter?: {
  query?: string;
  watchlistOnly?: boolean;
  emergencyOnly?: boolean;
  limit?: number;
}): Promise<PlateRecord[]> {
  const all = readJson<PlateRecord[]>(DETECTIONS_KEY, []).map(normalizeDetection);
  const q = filter?.query?.trim().toUpperCase().replace(/\s+/g, '') ?? '';
  const rawUpper = filter?.query?.trim().toUpperCase() ?? '';
  const limit = Math.max(1, Math.min(filter?.limit ?? 500, 2000));

  return all
    .filter((item) => {
      if (filter?.watchlistOnly && !item.watchlistMatch) return false;
      if (filter?.emergencyOnly && !item.isEmergency) return false;
      if (!q) return true;
      return (
        item.plate.includes(q) ||
        item.formattedPlate.replace(/\s+/g, '').includes(q) ||
        (item.watchlistLabel?.toUpperCase().includes(rawUpper) ?? false) ||
        (item.emergencyType?.toUpperCase().includes(rawUpper) ?? false)
      );
    })
    .slice(0, limit);
}

export async function deleteDetection(id: string): Promise<string | null> {
  const all = readJson<PlateRecord[]>(DETECTIONS_KEY, []);
  const found = all.find((item) => item.id === id) ?? null;
  writeJson(
    DETECTIONS_KEY,
    all.filter((item) => item.id !== id)
  );
  return found?.imageUri ?? null;
}

export async function clearDetections(): Promise<void> {
  writeJson(DETECTIONS_KEY, []);
}

export async function getWatchlist(): Promise<WatchlistEntry[]> {
  return readJson<WatchlistEntry[]>(WATCHLIST_KEY, []).map(normalizeWatchlistItem);
}

export async function upsertWatchlistEntry(entry: WatchlistEntry): Promise<void> {
  const all = readJson<WatchlistEntry[]>(WATCHLIST_KEY, []);
  const existingIdx = all.findIndex((item) => item.plate === entry.plate);
  if (existingIdx >= 0) {
    const next = [...all];
    next[existingIdx] = {
      ...next[existingIdx],
      label: entry.label,
      notes: entry.notes,
      category: entry.category,
      alertEnabled: entry.alertEnabled,
    };
    writeJson(WATCHLIST_KEY, next);
  } else {
    writeJson(WATCHLIST_KEY, [entry, ...all]);
  }
}

export async function deleteWatchlistEntry(id: string): Promise<void> {
  const all = readJson<WatchlistEntry[]>(WATCHLIST_KEY, []);
  writeJson(
    WATCHLIST_KEY,
    all.filter((item) => item.id !== id)
  );
}

export async function toggleWatchlistAlert(
  id: string,
  enabled: boolean
): Promise<void> {
  const all = readJson<WatchlistEntry[]>(WATCHLIST_KEY, []);
  writeJson(
    WATCHLIST_KEY,
    all.map((item) => (item.id === id ? { ...item, alertEnabled: enabled } : item))
  );
}

export async function getSettings(): Promise<AppSettings> {
  const stored = readJson<Partial<AppSettings>>(SETTINGS_KEY, {});
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (!window.localStorage.getItem(SETTINGS_MIGRATION_V2_KEY)) {
        const hasStored = Boolean(window.localStorage.getItem(SETTINGS_KEY));
        if (hasStored) {
          const migrated: Partial<AppSettings> = { ...stored };
          let changed = false;
          if (typeof migrated.carMinVotes === 'number' && migrated.carMinVotes >= 3) {
            migrated.carMinVotes = DEFAULT_SETTINGS.carMinVotes;
            changed = true;
          }
          if (
            typeof migrated.handheldMinVotes === 'number' &&
            migrated.handheldMinVotes >= 3
          ) {
            migrated.handheldMinVotes = DEFAULT_SETTINGS.handheldMinVotes;
            changed = true;
          }
          if (changed) {
            writeJson(SETTINGS_KEY, { ...DEFAULT_SETTINGS, ...migrated });
          }
          window.localStorage.setItem(SETTINGS_MIGRATION_V2_KEY, '1');
          return { ...DEFAULT_SETTINGS, ...migrated };
        }
        window.localStorage.setItem(SETTINGS_MIGRATION_V2_KEY, '1');
      }
    } catch {
      // Ignore storage errors
    }
  }
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(partial: Partial<AppSettings>): Promise<void> {
  const current = await getSettings();
  writeJson(SETTINGS_KEY, { ...current, ...partial });
}
