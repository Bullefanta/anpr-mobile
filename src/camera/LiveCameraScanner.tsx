import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import {
  Camera,
  CommonResolutions,
  useCameraDevice,
  useCameraPermission,
  useFrameOutput,
  usePhotoOutput,
  type CameraDevice,
  type CameraRef,
  type Constraint,
} from 'react-native-vision-camera';
import {
  useTextRecognition,
  type Orientation,
  type TextRecognitionResult,
} from 'react-native-vision-camera-mlkit';
import { scheduleOnRN } from 'react-native-worklets';
import type { FrameSize, MlKitTextResult } from '@/src/anpr/ocrMapper';
import type { ScanMode } from '@/src/anpr/types';
import type { FocusLockMode, ShutterPreset } from '@/src/camera/CameraViewport';
import { Colors } from '@/src/theme/colors';

export interface CapturedSnapshot {
  path: string;
  width: number;
  height: number;
}

export interface LiveCameraScannerHandle {
  captureSnapshot: () => Promise<CapturedSnapshot | null>;
}

interface LiveCameraScannerProps {
  isActive: boolean;
  paused: boolean;
  scanMode: ScanMode;
  zoom: number;
  exposureEv: number;
  shutterPreset?: ShutterPreset;
  focusLockMode?: FocusLockMode;
  torchEnabled?: boolean;
  onOcrResult: (result: MlKitTextResult, frameSize: FrameSize) => void;
  onStatusChange?: (status: string | null) => void;
}

const SHUTTER_SECONDS: Record<Exclude<ShutterPreset, 'auto'>, number> = {
  '1/500': 0.002,
  '1/1000': 0.001,
  '1/2000': 0.0005,
};

/**
 * Maps a human-friendly zoom factor (1x, 2x, 3x) to the VisionCamera hardware zoom value.
 * On virtual triple-cameras where `zoom = 1` is ultra-wide (0.5x) and `zoomLensSwitchFactors[0]`
 * marks the 1x wide lens (~2.0), scales `displayZoom * switchFactor`.
 */
function resolveHardwareZoom(displayZoom: number, device: CameraDevice): number {
  const switchFactors = device.zoomLensSwitchFactors ?? [];
  const baseWideFactor =
    device.isVirtualDevice && switchFactors.length > 0 && switchFactors[0] >= 1.5
      ? switchFactors[0]
      : 1;
  const target = displayZoom * baseWideFactor;
  return Math.max(device.minZoom, Math.min(device.maxZoom, target));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Isolated VisionCamera v5 + ML Kit OCR component with pro-ANPR iOS hardware controls:
 *  - Full HD 1080p @ 60 FPS frame processing (~15-20 OCR FPS)
 *  - Optical telephoto mapping via `zoomLensSwitchFactors`
 *  - Manual shutter speed lock (`1/500`, `1/1000`, `1/2000`) to kill motion blur
 *  - Focus lock (`locked` / `road` hyper-focus) to stop autofocus hunting
 *  - Optional torch for short-range retro-reflective night reads
 */
export const LiveCameraScanner = forwardRef<
  LiveCameraScannerHandle,
  LiveCameraScannerProps
>(function LiveCameraScanner(
  {
    isActive,
    paused,
    scanMode,
    zoom,
    exposureEv,
    shutterPreset = 'auto',
    focusLockMode = 'auto',
    torchEnabled = false,
    onOcrResult,
    onStatusChange,
  },
  ref
) {
  const cameraRef = useRef<CameraRef>(null);
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const { hasPermission, canRequestPermission, requestPermission } =
    useCameraPermission();
  const [sessionReady, setSessionReady] = useState(false);

  // Prefer multi-lens device with telephoto + wide-angle so 2x/3x works optically
  const tripleDevice = useCameraDevice('back', {
    physicalDevices: ['ultra-wide-angle', 'wide-angle', 'telephoto'],
  });
  const dualTeleDevice = useCameraDevice('back', {
    physicalDevices: ['telephoto', 'wide-angle'],
  });
  const fallbackDevice = useCameraDevice('back');
  const activeDevice = tripleDevice ?? dualTeleDevice ?? fallbackDevice;

  const photoOutput = usePhotoOutput({
    qualityPrioritization: 'speed',
  });

  // Mode-aware Region of Interest (ROI) reduces CPU/GPU work significantly
  const roi = useMemo(
    () =>
      scanMode === 'car'
        ? { x: 0.04, y: 0.24, width: 0.92, height: 0.52 }
        : { x: 0.1, y: 0.3, width: 0.8, height: 0.4 },
    [scanMode]
  );

  const { textRecognition } = useTextRecognition({
    language: 'LATIN',
    scaleFactor: 1.0,
    roi,
  });

  const frameCounter = useSharedValue(0);
  const isPausedShared = useSharedValue(paused);
  const outputOrientation: Orientation =
    winWidth > winHeight ? 'landscape-left' : 'portrait';
  const orientationShared = useSharedValue<Orientation>(outputOrientation);

  useEffect(() => {
    isPausedShared.value = paused;
  }, [paused, isPausedShared]);

  useEffect(() => {
    orientationShared.value = outputOrientation;
  }, [outputOrientation, orientationShared]);

  useEffect(() => {
    if (!hasPermission && canRequestPermission) {
      requestPermission().catch(() => {});
    }
  }, [hasPermission, canRequestPermission, requestPermission]);

  const frameOutput = useFrameOutput({
    targetResolution: CommonResolutions.FHD_16_9,
    pixelFormat: 'yuv',
    dropFramesWhileBusy: true,
    onFrame(frame) {
      'worklet';
      try {
        if (isPausedShared.value) {
          return;
        }
        // Process every 3rd frame (~15-20 OCR FPS on a 60 FPS hardware stream)
        const nextCount = frameCounter.value + 1;
        frameCounter.value = nextCount;
        if (nextCount % 3 !== 0) {
          return;
        }

        const result: TextRecognitionResult = textRecognition(
          frame,
          Platform.OS === 'ios'
            ? { outputOrientation: orientationShared.value }
            : undefined
        );

        if (result && result.blocks && result.blocks.length > 0) {
          const frameW = frame.width;
          const frameH = frame.height;
          scheduleOnRN(
            onOcrResult,
            result as unknown as MlKitTextResult,
            { width: frameW, height: frameH }
          );
        }
      } finally {
        frame.dispose();
      }
    },
  });

  const constraints = useMemo<Constraint[]>(
    () => [{ resolutionBias: frameOutput }, { fps: 60 }],
    [frameOutput]
  );

  const hardwareZoom = useMemo(
    () => (activeDevice ? resolveHardwareZoom(zoom, activeDevice) : zoom),
    [activeDevice, zoom]
  );

  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  // Apply iOS hardware shutter speed lock & focus lock via CameraController
  useEffect(() => {
    if (Platform.OS !== 'ios' || !sessionReady || !isActive) return;
    const controller = cameraRef.current?.controller;
    if (!controller) return;

    let cancelled = false;

    const applyFocus = async () => {
      if (!controller.device.supportsFocusLocking) return;
      if (focusLockMode === 'locked') {
        await controller.lockCurrentFocus();
      } else if (focusLockMode === 'road') {
        // Hyper-focused lane distance (~8-15 m) to stop autofocus hunting in traffic
        await controller.setFocusLocked(0.85);
      }
    };

    const applyControls = async () => {
      try {
        if (shutterPreset === 'auto') {
          await controller.resetFocus();
          if (!cancelled && focusLockMode !== 'auto') {
            await applyFocus();
          }
          return;
        }

        if (controller.device.supportsExposureLocking) {
          const targetDuration = SHUTTER_SECONDS[shutterPreset];
          const duration = clamp(
            targetDuration,
            controller.minExposureDuration,
            controller.maxExposureDuration
          );
          const currentIso = controller.iso > 0 ? controller.iso : 200;
          const currentDuration =
            controller.exposureDuration > 0 ? controller.exposureDuration : 0.008;
          const estimatedIso = currentIso * (currentDuration / Math.max(duration, 1e-6));
          const iso = clamp(estimatedIso, controller.minISO, controller.maxISO);
          await controller.setExposureLocked(duration, iso);
        }

        if (!cancelled && focusLockMode !== 'auto') {
          await applyFocus();
        }
      } catch (err) {
        console.warn('[LiveCameraScanner] Kunde inte sätta hårdvarukontroll:', err);
        if (!cancelled) {
          onStatusRef.current?.('Kamerainställningen stöds inte på denna lins');
        }
      }
    };

    applyControls().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [sessionReady, isActive, shutterPreset, focusLockMode]);

  useImperativeHandle(
    ref,
    () => ({
      async captureSnapshot(): Promise<CapturedSnapshot | null> {
        try {
          const photo = await photoOutput.capturePhoto(
            { flashMode: 'off' },
            {}
          );
          try {
            const path = await photo.saveToTemporaryFileAsync();
            return { path, width: photo.width, height: photo.height };
          } finally {
            photo.dispose();
          }
        } catch (err) {
          console.warn('[LiveCameraScanner] Kunde inte ta bild:', err);
          return null;
        }
      },
    }),
    [photoOutput]
  );

  if (!hasPermission) {
    return (
      <View style={styles.permissionBox}>
        <Text style={styles.permissionTitle}>Kameratillstånd krävs</Text>
        <Text style={styles.permissionBody}>
          ANPR Sverige behöver tillgång till kameran för att läsa
          registreringsskyltar lokalt på din iPhone.
        </Text>
        {canRequestPermission ? (
          <Pressable
            style={styles.permissionBtn}
            onPress={() => {
              requestPermission().catch(() => {});
            }}
          >
            <Text style={styles.permissionBtnText}>Ge kameratillstånd</Text>
          </Pressable>
        ) : (
          <Text style={styles.permissionHint}>
            Aktivera kameraåtkomst under Inställningar → ANPR Sverige.
          </Text>
        )}
      </View>
    );
  }

  if (!activeDevice) {
    return (
      <View style={styles.permissionBox}>
        <Text style={styles.permissionTitle}>Ingen bakre kamera hittades</Text>
        <Text style={styles.permissionBody}>
          Prova Demo-läge för att testa hela ANPR-flödet utan kamera.
        </Text>
      </View>
    );
  }

  return (
    <Camera
      ref={cameraRef}
      style={StyleSheet.absoluteFill}
      device={activeDevice}
      isActive={isActive}
      outputs={[frameOutput, photoOutput]}
      constraints={constraints}
      zoom={hardwareZoom}
      exposure={exposureEv}
      torchMode={torchEnabled && activeDevice.hasTorch ? 'on' : 'off'}
      enableLowLightBoost={false}
      enableSmoothAutoFocus={false}
      enableNativeTapToFocusGesture={focusLockMode === 'auto'}
      orientationSource="device"
      onStarted={() => setSessionReady(true)}
      onStopped={() => setSessionReady(false)}
    />
  );
});

const styles = StyleSheet.create({
  permissionBox: {
    flex: 1,
    backgroundColor: Colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  permissionTitle: {
    color: Colors.text,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 10,
    textAlign: 'center',
  },
  permissionBody: {
    color: Colors.textMuted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 20,
  },
  permissionHint: {
    color: Colors.amber,
    fontSize: 13,
    textAlign: 'center',
  },
  permissionBtn: {
    backgroundColor: Colors.accent,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 10,
  },
  permissionBtnText: {
    color: '#090D12',
    fontSize: 15,
    fontWeight: '800',
  },
});
