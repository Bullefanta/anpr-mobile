import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { formatSwedishPlate, normalizePlateInput } from '@/src/anpr/swedishPlate';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type EmergencyVehicleType,
  type PlateRecord,
  type ScanMode,
  type WatchlistCategory,
  type WatchlistEntry,
} from '@/src/anpr/types';
import {
  clearDetections,
  deleteDetection,
  deleteWatchlistEntry,
  getDetections,
  getSettings,
  getWatchlist,
  initDatabase,
  insertDetection,
  saveSettings,
  toggleWatchlistAlert,
  upsertWatchlistEntry,
} from '@/src/services/database';
import {
  clearAllPlateImages,
  deletePlateImage,
} from '@/src/services/imageStorage';

interface NewWatchlistInput {
  plate: string;
  label: string;
  notes?: string;
  category?: WatchlistCategory;
  alertEnabled?: boolean;
}

interface RecordDetectionInput {
  plate: string;
  formattedPlate?: string;
  confidence: number;
  scanMode: ScanMode;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  imageUri: string | null;
  watchlistMatch: boolean;
  watchlistLabel: string | null;
  isEmergency?: boolean;
  emergencyType?: EmergencyVehicleType | null;
  detectedAt?: number;
}

interface AnprContextValue {
  ready: boolean;
  settings: AppSettings;
  detections: PlateRecord[];
  watchlist: WatchlistEntry[];
  watchlistMap: Map<string, WatchlistEntry>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  recordDetection: (input: RecordDetectionInput) => Promise<PlateRecord>;
  refreshDetections: (filter?: {
    query?: string;
    watchlistOnly?: boolean;
    emergencyOnly?: boolean;
  }) => Promise<PlateRecord[]>;
  deleteDetectionById: (id: string) => Promise<void>;
  clearAllHistory: () => Promise<void>;
  addWatchlistItem: (input: NewWatchlistInput) => Promise<WatchlistEntry>;
  removeWatchlistItem: (id: string) => Promise<void>;
  setWatchlistAlertEnabled: (id: string, enabled: boolean) => Promise<void>;
}

const AnprContext = createContext<AnprContextValue | null>(null);

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

export function AnprProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [detections, setDetections] = useState<PlateRecord[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await initDatabase();
        const [loadedSettings, loadedDetections, loadedWatchlist] =
          await Promise.all([getSettings(), getDetections(), getWatchlist()]);
        if (!mounted) return;
        setSettings(loadedSettings);
        setDetections(loadedDetections);
        setWatchlist(loadedWatchlist);
      } catch (err) {
        console.warn('[AnprContext] Databas-initiering misslyckades:', err);
      } finally {
        if (mounted) setReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const watchlistMap = useMemo(() => {
    const map = new Map<string, WatchlistEntry>();
    for (const item of watchlist) {
      map.set(normalizePlateInput(item.plate), item);
    }
    return map;
  }, [watchlist]);

  const updateSettings = useCallback(async (partial: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
    try {
      await saveSettings(partial);
    } catch (err) {
      console.warn('[AnprContext] Kunde inte spara inställningar:', err);
    }
  }, []);

  const recordDetection = useCallback(
    async (input: RecordDetectionInput): Promise<PlateRecord> => {
      const normalized = normalizePlateInput(input.plate);
      const record: PlateRecord = {
        id: makeId('det'),
        plate: normalized,
        formattedPlate: input.formattedPlate ?? formatSwedishPlate(normalized),
        detectedAt: input.detectedAt ?? Date.now(),
        latitude: input.latitude,
        longitude: input.longitude,
        speedKmh: input.speedKmh,
        confidence: input.confidence,
        scanMode: input.scanMode,
        imageUri: input.imageUri,
        watchlistMatch: input.watchlistMatch,
        watchlistLabel: input.watchlistLabel,
        isEmergency: Boolean(input.isEmergency),
        emergencyType: input.emergencyType ?? null,
      };

      setDetections((prev) => [record, ...prev].slice(0, 500));
      try {
        await insertDetection(record);
      } catch (err) {
        console.warn('[AnprContext] Kunde inte spara avläsning:', err);
      }
      return record;
    },
    []
  );

  const refreshDetections = useCallback(
    async (filter?: {
      query?: string;
      watchlistOnly?: boolean;
      emergencyOnly?: boolean;
    }) => {
      try {
        const list = await getDetections(filter);
        if (!filter?.query && !filter?.watchlistOnly && !filter?.emergencyOnly) {
          setDetections(list);
        }
        return list;
      } catch (err) {
        console.warn('[AnprContext] Kunde inte läsa historik:', err);
        return [];
      }
    },
    []
  );

  const deleteDetectionById = useCallback(async (id: string) => {
    setDetections((prev) => prev.filter((item) => item.id !== id));
    try {
      const imageUri = await deleteDetection(id);
      await deletePlateImage(imageUri);
    } catch (err) {
      console.warn('[AnprContext] Kunde inte ta bort avläsning:', err);
    }
  }, []);

  const clearAllHistory = useCallback(async () => {
    setDetections([]);
    try {
      await clearDetections();
      await clearAllPlateImages();
    } catch (err) {
      console.warn('[AnprContext] Kunde inte rensa historik:', err);
    }
  }, []);

  const addWatchlistItem = useCallback(
    async (input: NewWatchlistInput): Promise<WatchlistEntry> => {
      const normalized = normalizePlateInput(input.plate);
      const entry: WatchlistEntry = {
        id: makeId('wl'),
        plate: normalized,
        label: input.label.trim() || 'Bevakad',
        notes: input.notes?.trim() ?? '',
        category: input.category ?? 'general',
        alertEnabled: input.alertEnabled ?? true,
        createdAt: Date.now(),
      };
      try {
        await upsertWatchlistEntry(entry);
        const refreshed = await getWatchlist();
        setWatchlist(refreshed);
      } catch (err) {
        console.warn('[AnprContext] Kunde inte spara bevakning:', err);
        setWatchlist((prev) => [
          entry,
          ...prev.filter((item) => item.plate !== normalized),
        ]);
      }
      return entry;
    },
    []
  );

  const removeWatchlistItem = useCallback(async (id: string) => {
    setWatchlist((prev) => prev.filter((item) => item.id !== id));
    try {
      await deleteWatchlistEntry(id);
    } catch (err) {
      console.warn('[AnprContext] Kunde inte ta bort bevakning:', err);
    }
  }, []);

  const setWatchlistAlertEnabled = useCallback(
    async (id: string, enabled: boolean) => {
      setWatchlist((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, alertEnabled: enabled } : item
        )
      );
      try {
        await toggleWatchlistAlert(id, enabled);
      } catch (err) {
        console.warn('[AnprContext] Kunde inte uppdatera larmstatus:', err);
      }
    },
    []
  );

  const value = useMemo<AnprContextValue>(
    () => ({
      ready,
      settings,
      detections,
      watchlist,
      watchlistMap,
      updateSettings,
      recordDetection,
      refreshDetections,
      deleteDetectionById,
      clearAllHistory,
      addWatchlistItem,
      removeWatchlistItem,
      setWatchlistAlertEnabled,
    }),
    [
      ready,
      settings,
      detections,
      watchlist,
      watchlistMap,
      updateSettings,
      recordDetection,
      refreshDetections,
      deleteDetectionById,
      clearAllHistory,
      addWatchlistItem,
      removeWatchlistItem,
      setWatchlistAlertEnabled,
    ]
  );

  return <AnprContext.Provider value={value}>{children}</AnprContext.Provider>;
}

export function useAnpr(): AnprContextValue {
  const ctx = useContext(AnprContext);
  if (!ctx) {
    throw new Error('useAnpr måste användas inuti AnprProvider');
  }
  return ctx;
}
