import { Ionicons } from '@expo/vector-icons';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { computeCoverSourceRect } from '@/src/anpr/onnxPostprocess';
import type { NormalizedBox, OcrCandidate, ScanMode } from '@/src/anpr/types';
import {
  formatUnknownError,
  installGlobalDiagHooks,
  sendDiag,
} from '@/src/camera/webDiag';
import {
  ensureOnnxSessions,
  runAnprOnImageElement,
  runAnprOnVideo,
} from '@/src/camera/webOnnxEngine';
import { unlockWebAudio } from '@/src/services/alertService.web';
import { Colors } from '@/src/theme/colors';

export interface CameraViewportHandle {
  captureSnapshot: (box?: NormalizedBox) => Promise<string | null>;
  scanNow?: () => Promise<void>;
}

export type ShutterPreset = 'auto' | '1/500' | '1/1000' | '1/2000';
export type FocusLockMode = 'auto' | 'locked' | 'road';

export interface CameraViewportProps {
  isActive: boolean;
  paused: boolean;
  scanMode: ScanMode;
  zoom: number;
  exposureEv: number;
  shutterPreset?: ShutterPreset;
  focusLockMode?: FocusLockMode;
  torchEnabled?: boolean;
  onCandidates: (candidates: OcrCandidate[]) => void;
  onStatusChange?: (status: string | null) => void;
  onAiZoomChange?: (active: boolean) => void;
}

export function isLiveCameraSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(
      navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function'
    )
  );
}

/**
 * Web / iPhone Safari Full HD ANPR viewport:
 *  - Crisp native 1080p `<video>` preview (NO blurry CSS scale/filter!)
 *  - YOLOv9-t (256x256) + fast-plate-ocr (128x64) running in a dedicated
 *    Web Worker so the preview stays silky-smooth 60 FPS.
 *  - Exact `object-fit: cover` viewport cropping for maximum plate pixels
 *    on portrait iPhones.
 */
export const CameraViewport = forwardRef<
  CameraViewportHandle,
  CameraViewportProps
>(function CameraViewport(
  { isActive, paused, zoom, onCandidates, onStatusChange, onAiZoomChange },
  ref
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const snapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  const [hasHardwareZoom, setHasHardwareZoom] = useState(false);
  const [cameraStarted, setCameraStarted] = useState(false);
  const [starting, setStarting] = useState(false);
  const [testingPhoto, setTestingPhoto] = useState(false);
  const [modelsReady, setModelsReady] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [loadLabel, setLoadLabel] = useState('Laddar AI-modeller...');
  const [lastMs, setLastMs] = useState<number | null>(null);
  const [lastDebug, setLastDebug] = useState<string | null>(null);
  const [lastPlateWidthPx, setLastPlateWidthPx] = useState<number | null>(null);
  const [lockBoxes, setLockBoxes] = useState<NormalizedBox[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastFrameLogRef = useRef(0);
  const lastFrameErrLogRef = useRef(0);

  const pausedRef = useRef(paused);
  const isActiveRef = useRef(isActive);
  const zoomRef = useRef(zoom);
  const onCandidatesRef = useRef(onCandidates);
  const onStatusRef = useRef(onStatusChange);

  pausedRef.current = paused;
  isActiveRef.current = isActive;
  zoomRef.current = zoom;
  onCandidatesRef.current = onCandidates;
  onStatusRef.current = onStatusChange;

  const getViewSize = useCallback(() => {
    const video = videoRef.current;
    if (video && video.clientWidth > 0 && video.clientHeight > 0) {
      return { width: video.clientWidth, height: video.clientHeight };
    }
    if (typeof window !== 'undefined') {
      return { width: window.innerWidth, height: window.innerHeight };
    }
    return { width: 1280, height: 720 };
  }, []);

  const hardwareZoomRef = useRef(false);
  hardwareZoomRef.current = hasHardwareZoom;

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.onended = null;
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (mountedRef.current) {
      setCameraStarted(false);
      setLockBoxes([]);
    }
  }, []);

  const initModels = useCallback(async () => {
    setModelError(null);
    try {
      await ensureOnnxSessions((label) => {
        if (mountedRef.current) setLoadLabel(label);
      });
      if (mountedRef.current) {
        setModelsReady(true);
        setModelError(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[CameraViewport.web] Kunde inte ladda ONNX-modeller:', err);
      if (mountedRef.current) {
        setModelError(msg);
        setLoadLabel(`AI-fel: ${msg}`);
      }
      onStatusRef.current?.(`AI-fel: ${msg}`);
      throw err;
    }
  }, []);

  const handleOpenPhotoPicker = useCallback(() => {
    unlockWebAudio();
    fileInputRef.current?.click();
  }, []);

  const handlePhotoSelected = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;

      setTestingPhoto(true);
      setPhotoError(null);
      onStatusRef.current?.('Analyserar foto...');
      sendDiag('photo-pick', {
        name: file.name,
        type: file.type,
        size: file.size,
      });
      const objectUrl = URL.createObjectURL(file);
      try {
        await initModels();
        const img = new Image();
        img.decoding = 'async';
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Kunde inte läsa bildfilen'));
          img.src = objectUrl;
        });
        sendDiag('photo-decoded', {
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
        });
        const result = await runAnprOnImageElement(img, {
          minDetScore: 0.2,
          minOcrConf: 0.4,
          maxPlates: 3,
          minSharpness: 0,
        });
        sendDiag('photo-anpr-done', {
          elapsedMs: result.elapsedMs,
          detCount: result.detectedBoxes.length,
          rawRowCount: result.rawRowCount ?? 0,
          topRawScore: result.topRawScore ?? 0,
          plateWidthPx: result.plateWidthPx ?? 0,
          sharpness: result.sharpness ?? 0,
          debugText: result.debugText,
          candidates: result.candidates.map((c) => ({
            text: c.text,
            conf: c.confidence,
          })),
        });
        if (!mountedRef.current) return;
        setLastMs(result.elapsedMs);
        setLastDebug(result.debugText ?? null);
        setLastPlateWidthPx(result.plateWidthPx ?? null);
        setLockBoxes(result.detectedBoxes);
        if (result.candidates.length > 0) {
          const top = result.candidates[0];
          const pct =
            typeof top.confidence === 'number'
              ? ` (${Math.round(top.confidence * 100)}%)`
              : '';
          onCandidatesRef.current(result.candidates);
          onStatusRef.current?.(`Foto: ${top.text}${pct}`);
        } else {
          onStatusRef.current?.(
            result.debugText ? `Foto: ${result.debugText}` : 'Ingen skylt i fotot'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        sendDiag('photo-err', { err: formatUnknownError(err) }, 'error');
        if (mountedRef.current) setPhotoError(msg);
        onStatusRef.current?.(`Foto-fel: ${msg}`);
      } finally {
        URL.revokeObjectURL(objectUrl);
        if (mountedRef.current) setTestingPhoto(false);
      }
    },
    [initModels]
  );

  const startCamera = useCallback(async () => {
    unlockWebAudio();
    if (!isLiveCameraSupported()) {
      setErrorMsg('Den här webbläsaren stödjer inte kameraåtkomst (kräver HTTPS).');
      return;
    }
    setErrorMsg(null);
    setStarting(true);
    sendDiag('camera-start', { viewSize: getViewSize() });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });

      if (!mountedRef.current) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }

      if (streamRef.current) {
        stopCamera();
      }
      streamRef.current = stream;

      const track = stream.getVideoTracks()[0];
      let hwZoom = false;
      let trackSettings: MediaTrackSettings | undefined;
      if (track) {
        track.onended = () => {
          sendDiag('camera-track-ended', {}, 'warn');
          stopCamera();
          onStatusRef.current?.('Kameran pausades — starta igen');
        };
        if (typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as {
            zoom?: { min: number; max: number };
          };
          hwZoom = Boolean(caps?.zoom);
          setHasHardwareZoom(hwZoom);
        }
        if (typeof track.getSettings === 'function') {
          trackSettings = track.getSettings();
        }
      }

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => {});
      }

      sendDiag('camera-ok', {
        videoW: video?.videoWidth ?? 0,
        videoH: video?.videoHeight ?? 0,
        viewSize: getViewSize(),
        hasHardwareZoom: hwZoom,
        trackSettings,
      });

      setCameraStarted(true);
      initModels().catch(() => {});
    } catch (err) {
      sendDiag('camera-err', { err: formatUnknownError(err) }, 'error');
      const name = (err as { name?: string })?.name;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorMsg(
          'Kameraåtkomst nekades. Tillåt kameran i Safari under Adressfält → Webbplatsinställningar.'
        );
      } else {
        setErrorMsg(
          'Kunde inte starta kameran. Kontrollera att du öppnar via HTTPS och att ingen annan app använder kameran.'
        );
      }
    } finally {
      setStarting(false);
    }
  }, [initModels]);

  // Apply real hardware zoom when supported by the phone browser
  useEffect(() => {
    const stream = streamRef.current;
    if (!stream || !hasHardwareZoom) return;
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    track
      .applyConstraints({
        advanced: [{ zoom } as unknown as MediaTrackConstraintSet],
      })
      .catch(() => {
        setHasHardwareZoom(false);
      });
  }, [zoom, cameraStarted, hasHardwareZoom]);

  const showAiZoomGuide = !hasHardwareZoom && zoom > 1 && cameraStarted;
  useEffect(() => {
    onAiZoomChange?.(showAiZoomGuide);
  }, [showAiZoomGuide, onAiZoomChange]);

  // Fast background Web Worker ANPR loop
  useEffect(() => {
    if (!cameraStarted || !modelsReady || paused || !isActive) {
      setLockBoxes([]);
      return;
    }

    let cancelled = false;

    const runLoop = async () => {
      while (!cancelled) {
        const video = videoRef.current;
        if (
          !video ||
          runningRef.current ||
          pausedRef.current ||
          !isActiveRef.current ||
          video.readyState < 2
        ) {
          await new Promise((r) => setTimeout(r, 60));
          continue;
        }

        runningRef.current = true;
        try {
          const digitalZoom = hardwareZoomRef.current
            ? 1
            : Math.max(1, zoomRef.current);
          const viewSize = getViewSize();
          const result = await runAnprOnVideo(video, viewSize, {
            digitalZoom,
            minDetScore: 0.25,
            minOcrConf: 0.45,
            maxPlates: 2,
            minSharpness: 14,
          });
          if (!cancelled) {
            const now = Date.now();
            const hasHit =
              result.detectedBoxes.length > 0 || result.candidates.length > 0;
            const minInterval = hasHit ? 750 : 2000;
            if (now - lastFrameLogRef.current >= minInterval) {
              lastFrameLogRef.current = now;
              sendDiag('frame-sample', {
                videoW: video.videoWidth,
                videoH: video.videoHeight,
                viewW: viewSize.width,
                viewH: viewSize.height,
                digitalZoom,
                elapsedMs: result.elapsedMs,
                detCount: result.detectedBoxes.length,
                rawRowCount: result.rawRowCount ?? 0,
                topRawScore: result.topRawScore ?? 0,
                plateWidthPx: result.plateWidthPx ?? 0,
                sharpness: result.sharpness ?? 0,
                debugText: result.debugText,
                candidates: result.candidates.map((c) => ({
                  text: c.text,
                  conf: c.confidence,
                })),
              });
            }
            setLastMs(result.elapsedMs);
            setLastDebug(result.debugText ?? null);
            setLastPlateWidthPx(result.plateWidthPx ?? null);
            setLockBoxes(result.detectedBoxes);
            if (result.candidates.length > 0) {
              onCandidatesRef.current(result.candidates);
            }
          }
        } catch (err) {
          const now = Date.now();
          if (now - lastFrameErrLogRef.current >= 3000) {
            lastFrameErrLogRef.current = now;
            sendDiag('frame-err', { err: formatUnknownError(err) }, 'error');
          }
          console.warn('[CameraViewport.web] AI-avläsning misslyckades:', err);
        } finally {
          runningRef.current = false;
        }

        await new Promise((r) => setTimeout(r, 15));
      }
    };

    runLoop().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [cameraStarted, modelsReady, paused, isActive, getViewSize]);

  useEffect(() => {
    mountedRef.current = true;
    installGlobalDiagHooks();
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  useImperativeHandle(
    ref,
    () => ({
      async scanNow(): Promise<void> {
        const video = videoRef.current;
        if (!video || video.readyState < 2) return;
        await initModels();
        const activeVideo = videoRef.current;
        if (
          !mountedRef.current ||
          !activeVideo ||
          activeVideo.readyState < 2 ||
          runningRef.current
        ) {
          return;
        }

        runningRef.current = true;
        try {
          const digitalZoom = hardwareZoomRef.current
            ? 1
            : Math.max(1, zoomRef.current);
          const result = await runAnprOnVideo(activeVideo, getViewSize(), {
            digitalZoom,
            minDetScore: 0.2,
            minOcrConf: 0.4,
            maxPlates: 3,
            minSharpness: 0,
          });
          sendDiag('scan-now-done', {
            elapsedMs: result.elapsedMs,
            detCount: result.detectedBoxes.length,
            rawRowCount: result.rawRowCount ?? 0,
            topRawScore: result.topRawScore ?? 0,
            plateWidthPx: result.plateWidthPx ?? 0,
            sharpness: result.sharpness ?? 0,
            debugText: result.debugText,
            candidates: result.candidates.map((c) => ({
              text: c.text,
              conf: c.confidence,
            })),
          });
          if (!mountedRef.current) return;
          setLastMs(result.elapsedMs);
          setLastDebug(result.debugText ?? null);
          setLastPlateWidthPx(result.plateWidthPx ?? null);
          setLockBoxes(result.detectedBoxes);
          if (result.candidates.length > 0) {
            onCandidatesRef.current(result.candidates);
            onStatusRef.current?.(`Hittade: ${result.candidates[0].text}`);
          } else {
            onStatusRef.current?.(
              result.debugText ?? 'Ingen skylt hittades i bilden'
            );
          }
        } catch (err) {
          sendDiag('scan-now-err', { err: formatUnknownError(err) }, 'error');
          console.warn('[CameraViewport.web] scanNow misslyckades:', err);
          onStatusRef.current?.('Kunde inte skanna bilden');
        } finally {
          runningRef.current = false;
        }
      },

      async captureSnapshot(box?: NormalizedBox): Promise<string | null> {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth === 0) {
          return null;
        }
        try {
          if (!snapCanvasRef.current) {
            snapCanvasRef.current = document.createElement('canvas');
          }
          const canvas = snapCanvasRef.current;
          const viewSize = getViewSize();
          const activeDigitalZoom = box
            ? 1
            : hardwareZoomRef.current
              ? 1
              : Math.max(1, zoomRef.current);
          const cover = computeCoverSourceRect(
            video.videoWidth,
            video.videoHeight,
            viewSize.width,
            viewSize.height,
            activeDigitalZoom
          );

          const targetBox = box ?? { x: 0.1, y: 0.25, width: 0.8, height: 0.5 };
          const padX = box ? box.width * 0.25 : 0;
          const padY = box ? box.height * 0.55 : 0;

          const xNorm = Math.max(0, targetBox.x - padX);
          const yNorm = Math.max(0, targetBox.y - padY);
          const rightNorm = Math.min(1, targetBox.x + targetBox.width + padX);
          const bottomNorm = Math.min(1, targetBox.y + targetBox.height + padY);

          const srcX = Math.max(0, Math.floor(cover.sx + xNorm * cover.sw));
          const srcY = Math.max(0, Math.floor(cover.sy + yNorm * cover.sh));
          const srcW = Math.min(
            video.videoWidth - srcX,
            Math.max(1, Math.floor((rightNorm - xNorm) * cover.sw))
          );
          const srcH = Math.min(
            video.videoHeight - srcY,
            Math.max(1, Math.floor((bottomNorm - yNorm) * cover.sh))
          );

          const maxW = Math.min(400, srcW);
          const outH = Math.max(16, Math.round((srcH / srcW) * maxW));

          canvas.width = maxW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(video, srcX, srcY, srcW, srcH, 0, 0, maxW, outH);
          return canvas.toDataURL('image/jpeg', 0.78);
        } catch {
          return null;
        }
      },
    }),
    [getViewSize, initModels]
  );

  return (
    <View style={styles.container}>
      {/* Razor-sharp native 1080p video — zero CSS scale blur or darkening */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          backgroundColor: Colors.bg,
        }}
      />

      {/* Crisp 2x AI ROI guide (video stays sharp 1x) */}
      {showAiZoomGuide ? (
        <View style={styles.aiZoomGuide} pointerEvents="none">
          <Text style={styles.aiZoomLabel}>2x AI-FOKUS</Text>
        </View>
      ) : null}

      {/* Instant YOLOv9-256 raw lock-on boxes */}
      {lockBoxes.map((b, idx) => (
        <View
          key={`lock-${idx}`}
          pointerEvents="none"
          style={[
            styles.lockBox,
            {
              left: `${b.x * 100}%`,
              top: `${b.y * 100}%`,
              width: `${b.width * 100}%`,
              height: `${b.height * 100}%`,
            },
          ]}
        />
      ))}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoSelected}
        style={{ display: 'none' }}
      />

      {!cameraStarted ? (
        <View style={styles.startOverlay}>
          <Ionicons name="hardware-chip-outline" size={56} color={Colors.accent} />
          <Text style={styles.startTitle}>ANPR Sverige — Snabb AI (1080p)</Text>
          <Text style={styles.startBody}>
            {errorMsg ??
              'Kör snabb YOLOv9-256 + fast-plate-ocr i en egen Web Worker utan lagg. Skarp 1080p-kamera utan suddig digitalzoom.'}
          </Text>
          <Pressable
            style={[styles.startBtn, starting && styles.startBtnDisabled]}
            disabled={starting}
            onPress={startCamera}
          >
            {starting ? (
              <ActivityIndicator color="#090D12" />
            ) : (
              <>
                <Ionicons name="camera" size={20} color="#090D12" />
                <Text style={styles.startBtnText}>Starta mobilkamera</Text>
              </>
            )}
          </Pressable>
          <Pressable
            style={[styles.photoStartBtn, testingPhoto && styles.startBtnDisabled]}
            disabled={testingPhoto}
            onPress={handleOpenPhotoPicker}
          >
            {testingPhoto ? (
              <ActivityIndicator size="small" color={Colors.text} />
            ) : (
              <Ionicons name="image-outline" size={18} color={Colors.text} />
            )}
            <Text style={styles.photoStartBtnText}>Testa foto</Text>
          </Pressable>
          {modelError ? (
            <Text style={styles.errorText}>{`AI-fel: ${modelError}`}</Text>
          ) : null}
          {photoError ? (
            <Text style={styles.errorText}>{`Foto-fel: ${photoError}`}</Text>
          ) : null}
          <Text style={styles.tipText}>
            Tips: För helskärm som en app i Safari → tryck Dela → Lägg till på
            hemskärmen.
          </Text>
        </View>
      ) : (
        <View style={styles.hudRow} pointerEvents="box-none">
          <Pressable
            style={[styles.photoPill, testingPhoto && styles.startBtnDisabled]}
            disabled={testingPhoto}
            onPress={handleOpenPhotoPicker}
          >
            {testingPhoto ? (
              <ActivityIndicator size="small" color={Colors.text} />
            ) : (
              <Ionicons name="image-outline" size={14} color={Colors.text} />
            )}
            <Text style={styles.photoPillText}>Foto</Text>
          </Pressable>

          {!modelsReady ? (
            <View
              style={[
                styles.statusPill,
                modelError ? styles.statusPillError : null,
              ]}
            >
              {!modelError ? (
                <ActivityIndicator size="small" color={Colors.accent} />
              ) : (
                <Ionicons name="alert-circle" size={14} color={Colors.red} />
              )}
              <Text
                style={[
                  styles.statusText,
                  modelError ? styles.statusTextError : null,
                ]}
                numberOfLines={2}
              >
                {loadLabel}
              </Text>
            </View>
          ) : (
            <View
              style={[
                styles.perfPill,
                lastPlateWidthPx !== null &&
                  lastPlateWidthPx > 0 &&
                  lastPlateWidthPx < 110 &&
                  styles.perfPillAmber,
              ]}
            >
              <View
                style={[
                  styles.perfDot,
                  lastPlateWidthPx !== null &&
                    lastPlateWidthPx > 0 &&
                    lastPlateWidthPx < 110 &&
                    styles.perfDotAmber,
                ]}
              />
              <Text
                style={[
                  styles.perfText,
                  lastPlateWidthPx !== null &&
                    lastPlateWidthPx > 0 &&
                    lastPlateWidthPx < 110 &&
                    styles.perfTextAmber,
                ]}
                numberOfLines={1}
              >
                {lastMs !== null
                  ? lastDebug
                    ? `AI · ${lastMs} ms · ${lastDebug}`
                    : `AI · ${lastMs} ms`
                  : 'AI redo'}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
    overflow: 'hidden',
  },
  aiZoomGuide: {
    position: 'absolute',
    left: '25%',
    top: '25%',
    width: '50%',
    height: '50%',
    borderWidth: 1.5,
    borderColor: 'rgba(56, 189, 248, 0.55)',
    borderStyle: 'dashed',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 6,
  },
  aiZoomLabel: {
    color: Colors.accent,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    backgroundColor: 'rgba(9, 13, 18, 0.65)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
  },
  lockBox: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: 'rgba(56, 189, 248, 0.85)',
    borderRadius: 4,
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
  },
  startOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(9, 13, 18, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 14,
  },
  startTitle: {
    color: Colors.text,
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  startBody: {
    color: Colors.textMuted,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    maxWidth: 360,
  },
  startBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.accent,
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 12,
    minWidth: 210,
    marginTop: 6,
  },
  startBtnDisabled: {
    opacity: 0.7,
  },
  startBtnText: {
    color: '#090D12',
    fontSize: 16,
    fontWeight: '800',
  },
  tipText: {
    color: Colors.textSubtle,
    fontSize: 12,
    textAlign: 'center',
    maxWidth: 320,
    lineHeight: 17,
    marginTop: 6,
  },
  hudRow: {
    position: 'absolute',
    top: 104,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  photoStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    minWidth: 160,
  },
  photoStartBtnText: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  errorText: {
    color: Colors.red,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    maxWidth: 340,
  },
  photoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(9, 13, 18, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  photoPillText: {
    color: Colors.text,
    fontSize: 11,
    fontWeight: '700',
  },
  statusPill: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(9, 13, 18, 0.88)',
    borderWidth: 1,
    borderColor: Colors.accent,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  statusPillError: {
    borderColor: Colors.red,
  },
  statusText: {
    color: Colors.accent,
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1,
  },
  statusTextError: {
    color: Colors.red,
  },
  perfPill: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(9, 13, 18, 0.76)',
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.5)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  perfPillAmber: {
    borderColor: 'rgba(245, 158, 11, 0.7)',
  },
  perfDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: Colors.green,
  },
  perfDotAmber: {
    backgroundColor: Colors.amber,
  },
  perfText: {
    color: Colors.green,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  perfTextAmber: {
    color: Colors.amber,
  },
});
