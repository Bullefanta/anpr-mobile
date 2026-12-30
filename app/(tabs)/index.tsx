import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  detectEmergencyInCandidates,
  getEmergencyLabel,
  isEmergencyCategory,
} from '@/src/anpr/emergencyVehicle';
import { formatSwedishPlate } from '@/src/anpr/swedishPlate';
import type {
  EmergencyVehicleType,
  ExtractedPlate,
  LivePlateOverlayItem,
  OcrCandidate,
  ScanMode,
} from '@/src/anpr/types';
import { PlateVotingTracker } from '@/src/anpr/votingTracker';
import { sendDiag } from '@/src/camera/webDiag';
import {
  CameraViewport,
  isLiveCameraSupported,
  type CameraViewportHandle,
  type FocusLockMode,
  type ShutterPreset,
} from '@/src/camera/CameraViewport';
import { PlateOverlay } from '@/src/components/PlateOverlay';
import { SwedishPlateBadge } from '@/src/components/SwedishPlateBadge';
import { useAnpr } from '@/src/context/AnprContext';
import {
  triggerLightHaptic,
  triggerWatchlistAlert,
} from '@/src/services/alertService';
import {
  startLocationWatcher,
  stopLocationWatcher,
  subscribeLocation,
  type LocationSnapshot,
} from '@/src/services/locationService';
import { Colors } from '@/src/theme/colors';

const EXPOSURE_PRESETS = [-1.0, -0.7, 0] as const;
const SHUTTER_PRESETS: ShutterPreset[] = ['auto', '1/500', '1/1000', '1/2000'];
const FOCUS_PRESETS: FocusLockMode[] = ['auto', 'locked', 'road'];

const FOCUS_LABELS: Record<FocusLockMode, string> = {
  auto: 'AF',
  locked: 'AF LÅST',
  road: 'AF VÄG',
};

const DEMO_SEQUENCE: OcrCandidate[][] = [
  [{ text: 'S A8C 12O', box: { x: 0.24, y: 0.44, width: 0.52, height: 0.1 }, confidence: 0.88 }],
  [
    { text: 'POLIS', box: { x: 0.26, y: 0.3, width: 0.48, height: 0.08 }, confidence: 0.95 },
    { text: 'SE MLB 98F', box: { x: 0.2, y: 0.42, width: 0.52, height: 0.1 }, confidence: 0.94 },
  ],
  [
    { text: 'TULLVERKET', box: { x: 0.22, y: 0.3, width: 0.56, height: 0.08 }, confidence: 0.93 },
    { text: 'KTR 77G', box: { x: 0.2, y: 0.42, width: 0.52, height: 0.1 }, confidence: 0.96 },
  ],
  [{ text: '304512', box: { x: 0.24, y: 0.44, width: 0.52, height: 0.1 }, confidence: 0.92 }],
];

export default function ScannerScreen() {
  useKeepAwake();
  const isFocused = useIsFocused();
  const { settings, detections, watchlistMap, recordDetection, updateSettings } =
    useAnpr();

  const cameraSupported = useMemo(() => isLiveCameraSupported(), []);
  const [demoMode, setDemoMode] = useState(!cameraSupported);
  const [paused, setPaused] = useState(false);
  const [zoomOverride, setZoomOverride] = useState<number | null>(null);
  const [overlayItems, setOverlayItems] = useState<LivePlateOverlayItem[]>([]);
  const [alertBanner, setAlertBanner] = useState<{
    title: string;
    plate: string;
    label: string;
  } | null>(null);
  const [location, setLocation] = useState<LocationSnapshot>({
    latitude: null,
    longitude: null,
    speedKmh: null,
    hasPermission: false,
    updatedAt: null,
  });
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [aiZoomActive, setAiZoomActive] = useState(false);
  const [shutterPreset, setShutterPreset] = useState<ShutterPreset>('auto');
  const [focusLockMode, setFocusLockMode] = useState<FocusLockMode>('auto');
  const [torchEnabled, setTorchEnabled] = useState(false);

  const cameraHandleRef = useRef<CameraViewportHandle>(null);
  const trackerRef = useRef(new PlateVotingTracker());
  const locationRef = useRef(location);
  const alertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overlayClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const capturingRef = useRef(false);
  const demoIndexRef = useRef(0);

  locationRef.current = location;

  const scanMode: ScanMode = settings.scanMode;
  const activeZoom =
    zoomOverride ?? (Platform.OS === 'web' ? 1 : scanMode === 'car' ? 2 : 1);
  const activeExposure =
    scanMode === 'car' ? settings.carExposureEv : settings.handheldExposureEv;
  const recentThree = useMemo(() => detections.slice(0, 3), [detections]);

  useEffect(() => {
    const unsubscribe = subscribeLocation(setLocation);
    if (isFocused) {
      startLocationWatcher().catch(() => {});
    }
    return () => {
      unsubscribe();
      stopLocationWatcher();
    };
  }, [isFocused]);

  useEffect(() => {
    return () => {
      if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
      if (overlayClearTimerRef.current) clearTimeout(overlayClearTimerRef.current);
    };
  }, []);

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((curr) => (curr === msg ? null : curr));
    }, 2200);
  }, []);

  const showAlertBanner = useCallback(
    (title: string, plate: string, label: string, soundAlert: boolean) => {
      setAlertBanner({ title, plate, label });
      if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
      alertTimerRef.current = setTimeout(() => {
        setAlertBanner(null);
      }, 5000);
      triggerWatchlistAlert({
        soundEnabled: soundAlert && settings.soundAlertEnabled,
        hapticEnabled: settings.hapticAlertEnabled,
      }).catch(() => {});
    },
    [settings.hapticAlertEnabled, settings.soundAlertEnabled]
  );

  const handleConfirmedPlate = useCallback(
    async (
      confirmed: ExtractedPlate,
      allowSnapshot: boolean,
      emergencyType: EmergencyVehicleType | null
    ) => {
      const watchEntry = watchlistMap.get(confirmed.plate);
      const isWatchlisted = Boolean(watchEntry);
      const watchEmergencyType = isEmergencyCategory(watchEntry?.category)
        ? watchEntry.category
        : null;
      const militaryEmergencyType: EmergencyVehicleType | null =
        settings.detectEmergencyVehicles && confirmed.isMilitary
          ? 'military'
          : null;
      const finalEmergencyType =
        emergencyType ?? militaryEmergencyType ?? watchEmergencyType;
      const isEmergency = Boolean(finalEmergencyType);

      let imageUri: string | null = null;
      if (
        allowSnapshot &&
        settings.saveImage &&
        !demoMode &&
        !capturingRef.current &&
        cameraHandleRef.current
      ) {
        capturingRef.current = true;
        try {
          imageUri = await cameraHandleRef.current.captureSnapshot(confirmed.box);
        } finally {
          capturingRef.current = false;
        }
      }

      const loc = locationRef.current;
      await recordDetection({
        plate: confirmed.plate,
        formattedPlate: confirmed.formatted,
        confidence: confirmed.confidence,
        scanMode,
        latitude: loc.latitude,
        longitude: loc.longitude,
        speedKmh: loc.speedKmh,
        imageUri,
        watchlistMatch: isWatchlisted,
        watchlistLabel: watchEntry?.label ?? null,
        isEmergency,
        emergencyType: finalEmergencyType,
      });

      if (isEmergency && finalEmergencyType) {
        showAlertBanner(
          'UTRYCKNINGSFORDON',
          confirmed.formatted,
          getEmergencyLabel(finalEmergencyType),
          watchEntry ? watchEntry.alertEnabled : true
        );
      } else if (isWatchlisted && watchEntry) {
        showAlertBanner(
          'BEVAKNINGSTRÄFF',
          confirmed.formatted,
          watchEntry.label,
          watchEntry.alertEnabled
        );
      } else {
        triggerLightHaptic(settings.hapticAlertEnabled).catch(() => {});
      }
    },
    [
      demoMode,
      recordDetection,
      scanMode,
      settings.detectEmergencyVehicles,
      settings.hapticAlertEnabled,
      settings.saveImage,
      showAlertBanner,
      watchlistMap,
    ]
  );

  const processCandidates = useCallback(
    (candidates: OcrCandidate[]) => {
      if (paused) return;
      const now = Date.now();
      const votingConfig = {
        minVotes:
          scanMode === 'car' ? settings.carMinVotes : settings.handheldMinVotes,
        voteWindowMs:
          scanMode === 'car'
            ? settings.voteWindowCarMs
            : settings.voteWindowHandheldMs,
        cooldownSeconds: settings.cooldownSeconds,
        allowCustomPlates: settings.allowCustomPlates,
        allowMilitaryPlates: settings.detectEmergencyVehicles,
        minConfidence: 0.45,
        instantConfirmConfidence: 0.84,
      };

      const frameEmergency = settings.detectEmergencyVehicles
        ? detectEmergencyInCandidates(candidates)
        : null;

      const { confirmed, observations } = trackerRef.current.processCandidates(
        candidates,
        now,
        votingConfig
      );

      if (Platform.OS === 'web' && candidates.length > 0) {
        sendDiag('candidates-processed', {
          candidates: candidates.map((c) => ({
            text: c.text,
            conf: c.confidence,
          })),
          obs: observations.map((o) => ({
            plate: o.extracted.plate,
            votes: o.votes,
            req: o.requiredVotes,
            confirmed: o.confirmed,
          })),
          confirmed: confirmed.map((c) => c.plate),
        });
      }

      const nextOverlay: LivePlateOverlayItem[] = observations.map((obs) => {
        const watchEntry = watchlistMap.get(obs.extracted.plate);
        const watchEmergencyType = isEmergencyCategory(watchEntry?.category)
          ? watchEntry.category
          : null;
        const militaryEmergencyType: EmergencyVehicleType | null =
          settings.detectEmergencyVehicles && obs.extracted.isMilitary
            ? 'military'
            : null;
        const resolvedEmergencyType =
          frameEmergency?.type ?? militaryEmergencyType ?? watchEmergencyType;
        return {
          id: obs.extracted.plate,
          plate: obs.extracted.plate,
          formatted: obs.extracted.formatted,
          rawText: obs.extracted.rawText,
          confidence: obs.extracted.confidence,
          box: obs.extracted.box ?? {
            x: 0.25,
            y: 0.45,
            width: 0.5,
            height: 0.09,
          },
          confirmed: obs.confirmed,
          votes: obs.votes,
          requiredVotes: obs.requiredVotes,
          isWatchlisted: Boolean(watchEntry),
          watchlistLabel: watchEntry?.label,
          isEmergency: Boolean(resolvedEmergencyType),
          emergencyLabel: resolvedEmergencyType
            ? getEmergencyLabel(resolvedEmergencyType)
            : undefined,
        };
      });

      if (frameEmergency?.box) {
        nextOverlay.push({
          id: `emergency-${frameEmergency.type}`,
          plate: '',
          formatted: '',
          rawText: frameEmergency.matchedKeyword,
          confidence: 0.95,
          box: frameEmergency.box,
          confirmed: true,
          votes: 1,
          requiredVotes: 1,
          isWatchlisted: false,
          isEmergency: true,
          emergencyLabel: frameEmergency.label,
          isMarkingOnly: true,
        });
      }

      if (nextOverlay.length > 0) {
        setOverlayItems(nextOverlay);

        if (overlayClearTimerRef.current) {
          clearTimeout(overlayClearTimerRef.current);
        }
        overlayClearTimerRef.current = setTimeout(() => {
          setOverlayItems([]);
        }, 650);
      }

      for (const hit of confirmed) {
        handleConfirmedPlate(hit, true, frameEmergency?.type ?? null).catch(
          () => {}
        );
      }
    },
    [handleConfirmedPlate, paused, scanMode, settings, watchlistMap]
  );

  useEffect(() => {
    if (!demoMode || paused || !isFocused) return;
    let tick = 0;
    const interval = setInterval(() => {
      const watchItems = Array.from(watchlistMap.values());
      const useWatchPlate =
        watchItems.length > 0 && demoIndexRef.current % 4 === 3;
      const sample: OcrCandidate[] = useWatchPlate
        ? [
            {
              text: watchItems[0].plate,
              box: { x: 0.22, y: 0.42, width: 0.54, height: 0.1 },
              confidence: 0.97,
            },
          ]
        : DEMO_SEQUENCE[demoIndexRef.current % DEMO_SEQUENCE.length];

      processCandidates(sample);
      tick++;
      const required =
        scanMode === 'car' ? settings.carMinVotes : settings.handheldMinVotes;
      if (tick >= required) {
        tick = 0;
        demoIndexRef.current += 1;
      }
    }, 650);
    return () => clearInterval(interval);
  }, [
    demoMode,
    isFocused,
    paused,
    processCandidates,
    scanMode,
    settings.carMinVotes,
    settings.handheldMinVotes,
    watchlistMap,
  ]);

  const switchMode = useCallback(
    (nextMode: ScanMode) => {
      trackerRef.current.reset();
      setOverlayItems([]);
      setZoomOverride(null);
      updateSettings({ scanMode: nextMode }).catch(() => {});
      flashStatus(
        Platform.OS === 'web'
          ? nextMode === 'car'
            ? 'Bil-läge: snabb bekräftelse'
            : 'Handhållet: centrerad avläsning'
          : nextMode === 'car'
            ? 'Bil-läge: 2x lins · kort exponering'
            : 'Handhållet: 1x lins · hög säkerhet'
      );
    },
    [flashStatus, updateSettings]
  );

  const cycleExposure = useCallback(() => {
    const idx = EXPOSURE_PRESETS.indexOf(
      activeExposure as (typeof EXPOSURE_PRESETS)[number]
    );
    const next = EXPOSURE_PRESETS[(idx + 1) % EXPOSURE_PRESETS.length];
    const key = scanMode === 'car' ? 'carExposureEv' : 'handheldExposureEv';
    updateSettings({ [key]: next }).catch(() => {});
    flashStatus(`Exponering: ${next > 0 ? `+${next}` : next.toFixed(1)} EV`);
  }, [activeExposure, flashStatus, scanMode, updateSettings]);

  const cycleShutter = useCallback(() => {
    const idx = SHUTTER_PRESETS.indexOf(shutterPreset);
    const next = SHUTTER_PRESETS[(idx + 1) % SHUTTER_PRESETS.length];
    setShutterPreset(next);
    flashStatus(
      next === 'auto' ? 'Slutartid: Auto' : `Slutartid låst: ${next} s`
    );
  }, [flashStatus, shutterPreset]);

  const cycleFocusLock = useCallback(() => {
    const idx = FOCUS_PRESETS.indexOf(focusLockMode);
    const next = FOCUS_PRESETS[(idx + 1) % FOCUS_PRESETS.length];
    setFocusLockMode(next);
    flashStatus(
      next === 'auto'
        ? 'Fokus: Auto'
        : next === 'locked'
          ? 'Fokus låst på nuvarande avstånd'
          : 'Fokus låst: vägavstånd (~8–15 m)'
    );
  }, [flashStatus, focusLockMode]);

  const handleManualSnapshot = useCallback(async () => {
    if (demoMode) {
      const sample = DEMO_SEQUENCE[demoIndexRef.current % DEMO_SEQUENCE.length];
      demoIndexRef.current += 1;
      processCandidates(sample);
      flashStatus('Demo-avläsning registrerad');
      return;
    }
    if (!cameraHandleRef.current) return;
    if (cameraHandleRef.current.scanNow) {
      await cameraHandleRef.current.scanNow();
      return;
    }
    const saved = await cameraHandleRef.current.captureSnapshot();
    if (saved) {
      flashStatus('Ögonblicksbild sparad');
    } else {
      flashStatus('Kunde inte ta bild');
    }
  }, [demoMode, flashStatus, processCandidates]);

  return (
    <View style={styles.container}>
      {!demoMode && cameraSupported ? (
        <CameraViewport
          ref={cameraHandleRef}
          isActive={isFocused && !paused}
          paused={paused}
          scanMode={scanMode}
          zoom={activeZoom}
          exposureEv={activeExposure}
          shutterPreset={shutterPreset}
          focusLockMode={focusLockMode}
          torchEnabled={torchEnabled}
          onCandidates={processCandidates}
          onStatusChange={(msg) => {
            if (msg) flashStatus(msg);
          }}
          onAiZoomChange={setAiZoomActive}
        />
      ) : (
        <View style={styles.demoBackdrop}>
          <Ionicons name="car-sport-outline" size={72} color="#1E293B" />
          <Text style={styles.demoTitle}>
            {cameraSupported ? 'DEMO-LÄGE AKTIVT' : 'SIMULERAT KAMERALÄGE'}
          </Text>
          <Text style={styles.demoSubtitle}>
            {cameraSupported
              ? 'Tryck "Kamera" uppe till höger för live-avläsning med mobilkameran.'
              : Platform.OS === 'web'
                ? 'Denna webbläsare saknar kameraåtkomst (kräver HTTPS).'
                : 'VisionCamera + ML Kit är inte länkat i Expo Go. Bygg en iPhone dev-build via EAS för live-kamera.'}
          </Text>
        </View>
      )}

      <PlateOverlay
        items={overlayItems}
        scanMode={scanMode}
        paused={paused}
        hideGuide={aiZoomActive}
      />

      <SafeAreaView
        edges={['top']}
        style={styles.topArea}
        pointerEvents="box-none"
      >
        {alertBanner ? (
          <View style={styles.alertBanner}>
            <Ionicons name="warning" size={20} color="#FFFFFF" />
            <View style={styles.alertTextWrap}>
              <Text style={styles.alertTitle}>{alertBanner.title}</Text>
              <Text style={styles.alertBody}>
                {formatSwedishPlate(alertBanner.plate)} — {alertBanner.label}
              </Text>
            </View>
            <Pressable onPress={() => setAlertBanner(null)}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
        ) : null}

        <View style={styles.topRow}>
          <View style={styles.segmented}>
            <Pressable
              style={[
                styles.segBtn,
                scanMode === 'car' && styles.segBtnActive,
              ]}
              onPress={() => switchMode('car')}
            >
              <Ionicons
                name="car-outline"
                size={14}
                color={scanMode === 'car' ? '#090D12' : Colors.text}
              />
              <Text
                style={[
                  styles.segText,
                  scanMode === 'car' && styles.segTextActive,
                ]}
              >
                Bil
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.segBtn,
                scanMode === 'handheld' && styles.segBtnActive,
              ]}
              onPress={() => switchMode('handheld')}
            >
              <Ionicons
                name="hand-left-outline"
                size={14}
                color={scanMode === 'handheld' ? '#090D12' : Colors.text}
              />
              <Text
                style={[
                  styles.segText,
                  scanMode === 'handheld' && styles.segTextActive,
                ]}
              >
                Hand
              </Text>
            </Pressable>
          </View>

          <View style={styles.topRightPills}>
            <View style={styles.infoPill}>
              <Ionicons
                name={location.hasPermission ? 'navigate' : 'navigate-outline'}
                size={12}
                color={
                  location.latitude !== null ? Colors.green : Colors.textMuted
                }
              />
              <Text style={styles.infoPillText}>
                {location.speedKmh !== null
                  ? `${location.speedKmh} km/h`
                  : location.latitude !== null
                    ? 'GPS OK'
                    : 'GPS —'}
              </Text>
            </View>

            {cameraSupported ? (
              <Pressable
                style={[styles.infoPill, demoMode && styles.demoPillActive]}
                onPress={() => {
                  trackerRef.current.reset();
                  setOverlayItems([]);
                  setDemoMode((v) => !v);
                }}
              >
                <Text
                  style={[
                    styles.infoPillText,
                    demoMode && { color: '#090D12', fontWeight: '800' },
                  ]}
                >
                  {demoMode ? 'Kamera' : 'Demo'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.quickRow}>
          <Pressable
            style={styles.quickPill}
            onPress={() => {
              if (Platform.OS === 'web') {
                setZoomOverride(activeZoom >= 2 ? 1 : 2);
              } else {
                setZoomOverride(activeZoom >= 3 ? 1 : activeZoom >= 2 ? 3 : 2);
              }
            }}
          >
            <Text style={styles.quickPillText}>
              {Platform.OS === 'web' ? `AI ${activeZoom}x` : `${activeZoom}x`}
            </Text>
          </Pressable>
          {Platform.OS !== 'web' ? (
            <>
              <Pressable
                style={[
                  styles.quickPill,
                  shutterPreset !== 'auto' && styles.quickPillActive,
                ]}
                onPress={cycleShutter}
              >
                <Ionicons
                  name="timer-outline"
                  size={13}
                  color={shutterPreset !== 'auto' ? '#090D12' : Colors.text}
                />
                <Text
                  style={[
                    styles.quickPillText,
                    shutterPreset !== 'auto' && styles.quickPillTextActive,
                  ]}
                >
                  {shutterPreset === 'auto' ? 'Auto' : `${shutterPreset}s`}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.quickPill,
                  focusLockMode !== 'auto' && styles.quickPillActive,
                ]}
                onPress={cycleFocusLock}
              >
                <Ionicons
                  name={focusLockMode === 'auto' ? 'scan-outline' : 'lock-closed'}
                  size={12}
                  color={focusLockMode !== 'auto' ? '#090D12' : Colors.text}
                />
                <Text
                  style={[
                    styles.quickPillText,
                    focusLockMode !== 'auto' && styles.quickPillTextActive,
                  ]}
                >
                  {FOCUS_LABELS[focusLockMode]}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.quickPill,
                  torchEnabled && styles.quickPillActive,
                ]}
                onPress={() => setTorchEnabled((v) => !v)}
              >
                <Ionicons
                  name={torchEnabled ? 'flashlight' : 'flashlight-outline'}
                  size={13}
                  color={torchEnabled ? '#090D12' : Colors.text}
                />
              </Pressable>
              <Pressable style={styles.quickPill} onPress={cycleExposure}>
                <Ionicons name="sunny-outline" size={13} color={Colors.text} />
                <Text style={styles.quickPillText}>
                  {activeExposure > 0 ? `+${activeExposure}` : activeExposure.toFixed(1)} EV
                </Text>
              </Pressable>
            </>
          ) : null}
          {statusMessage ? (
            <View style={styles.toastPill}>
              <Text style={styles.toastText}>{statusMessage}</Text>
            </View>
          ) : null}
        </View>
      </SafeAreaView>

      <SafeAreaView
        edges={['bottom']}
        style={styles.bottomArea}
        pointerEvents="box-none"
      >
        <View style={styles.controlsRow}>
          <Pressable
            style={[styles.controlBtn, paused && styles.controlBtnPaused]}
            onPress={() => setPaused((p) => !p)}
          >
            <Ionicons
              name={paused ? 'play' : 'pause'}
              size={20}
              color={paused ? '#090D12' : Colors.text}
            />
            <Text
              style={[
                styles.controlBtnText,
                paused && { color: '#090D12' },
              ]}
            >
              {paused ? 'Återuppta' : 'Pausa'}
            </Text>
          </Pressable>

          <Pressable style={styles.shutterBtn} onPress={handleManualSnapshot}>
            <Ionicons name="camera" size={24} color="#090D12" />
          </Pressable>

          <View style={styles.voteInfo}>
            <Text style={styles.voteInfoLabel}>
              {scanMode === 'car' ? settings.carMinVotes : settings.handheldMinVotes} rutor
            </Text>
            <Text style={styles.voteInfoSub}>{settings.cooldownSeconds}s paus</Text>
          </View>
        </View>

        <View style={styles.recentBar}>
          <Text style={styles.recentTitle}>SENASTE</Text>
          {recentThree.length === 0 ? (
            <Text style={styles.recentEmpty}>
              Inga avlästa skyltar ännu...
            </Text>
          ) : (
            <View style={styles.recentList}>
              {recentThree.map((item) => (
                <View key={item.id} style={styles.recentItem}>
                  <SwedishPlateBadge
                    plate={item.plate}
                    size="sm"
                    watchlisted={item.watchlistMatch}
                    alert={item.isEmergency}
                  />
                  <Text style={styles.recentTime}>
                    {new Date(item.detectedAt).toLocaleTimeString('sv-SE', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  demoBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#0A1018',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
  },
  demoTitle: {
    color: Colors.textMuted,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginTop: 6,
  },
  demoSubtitle: {
    color: Colors.textSubtle,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  topArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 14,
    paddingTop: 8,
    gap: 8,
  },
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.red,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
    shadowColor: Colors.red,
    shadowOpacity: 0.6,
    shadowRadius: 12,
    elevation: 8,
  },
  alertTextWrap: {
    flex: 1,
  },
  alertTitle: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  alertBody: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: 'rgba(9, 13, 18, 0.78)',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 3,
  },
  segBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  segBtnActive: {
    backgroundColor: Colors.accent,
  },
  segText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  segTextActive: {
    color: '#090D12',
  },
  topRightPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  infoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(9, 13, 18, 0.78)',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  demoPillActive: {
    backgroundColor: Colors.amber,
    borderColor: Colors.amber,
  },
  infoPillText: {
    color: Colors.text,
    fontSize: 11,
    fontWeight: '700',
  },
  quickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(9, 13, 18, 0.72)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  quickPillActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  quickPillText: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  quickPillTextActive: {
    color: '#090D12',
  },
  toastPill: {
    backgroundColor: 'rgba(56, 189, 248, 0.22)',
    borderColor: Colors.accent,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  toastText: {
    color: Colors.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  bottomArea: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 10,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  controlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(18, 25, 35, 0.88)',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minWidth: 108,
    justifyContent: 'center',
  },
  controlBtnPaused: {
    backgroundColor: Colors.amber,
    borderColor: Colors.amber,
  },
  controlBtnText: {
    color: Colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  shutterBtn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  voteInfo: {
    alignItems: 'flex-end',
    minWidth: 92,
    backgroundColor: 'rgba(18, 25, 35, 0.8)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  voteInfoLabel: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  voteInfoSub: {
    color: Colors.textMuted,
    fontSize: 10,
  },
  recentBar: {
    backgroundColor: 'rgba(9, 13, 18, 0.86)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  recentTitle: {
    color: Colors.textSubtle,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  recentEmpty: {
    color: Colors.textMuted,
    fontSize: 13,
  },
  recentList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  recentItem: {
    alignItems: 'center',
    gap: 3,
  },
  recentTime: {
    color: Colors.textSubtle,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
});
