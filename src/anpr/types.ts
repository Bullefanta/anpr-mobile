export type ScanMode = 'car' | 'handheld';

export type EmergencyVehicleType =
  | 'police'
  | 'ambulance'
  | 'fire'
  | 'customs'
  | 'coastguard'
  | 'guard'
  | 'military'
  | 'emergency';

export type WatchlistCategory = 'general' | EmergencyVehicleType;

export interface NormalizedBox {
  /** Normalized top-left X coordinate (0..1) */
  x: number;
  /** Normalized top-left Y coordinate (0..1) */
  y: number;
  /** Normalized width (0..1) */
  width: number;
  /** Normalized height (0..1) */
  height: number;
}

export interface OcrCandidate {
  text: string;
  box?: NormalizedBox;
  confidence?: number;
}

export interface ExtractedPlate {
  plate: string;
  formatted: string;
  corrected: boolean;
  isCustom: boolean;
  isMilitary?: boolean;
  rawText: string;
  confidence: number;
  box?: NormalizedBox;
}

export interface LivePlateOverlayItem {
  id: string;
  plate: string;
  formatted: string;
  rawText: string;
  confidence: number;
  box: NormalizedBox;
  confirmed: boolean;
  votes: number;
  requiredVotes: number;
  isWatchlisted: boolean;
  watchlistLabel?: string;
  isEmergency: boolean;
  emergencyLabel?: string;
  /** True when the box highlights an emergency marking (e.g. "POLIS") rather than a plate */
  isMarkingOnly?: boolean;
}

export interface PlateRecord {
  id: string;
  plate: string;
  formattedPlate: string;
  detectedAt: number;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  confidence: number;
  scanMode: ScanMode;
  imageUri: string | null;
  watchlistMatch: boolean;
  watchlistLabel: string | null;
  isEmergency: boolean;
  emergencyType: EmergencyVehicleType | null;
}

export interface WatchlistEntry {
  id: string;
  plate: string;
  label: string;
  notes: string;
  category: WatchlistCategory;
  alertEnabled: boolean;
  createdAt: number;
}

export interface AppSettings {
  scanMode: ScanMode;
  carMinVotes: number;
  handheldMinVotes: number;
  voteWindowCarMs: number;
  voteWindowHandheldMs: number;
  cooldownSeconds: number;
  carExposureEv: number;
  handheldExposureEv: number;
  saveImage: boolean;
  soundAlertEnabled: boolean;
  hapticAlertEnabled: boolean;
  allowCustomPlates: boolean;
  detectEmergencyVehicles: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  scanMode: 'car',
  carMinVotes: 2,
  handheldMinVotes: 2,
  voteWindowCarMs: 2500,
  voteWindowHandheldMs: 3000,
  cooldownSeconds: 30,
  carExposureEv: -0.7,
  handheldExposureEv: 0,
  saveImage: true,
  soundAlertEnabled: true,
  hapticAlertEnabled: true,
  allowCustomPlates: false,
  detectEmergencyVehicles: true,
};
