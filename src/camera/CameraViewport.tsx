import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import {
  mapMlKitResultToCandidates,
  type FrameSize,
  type MlKitTextResult,
} from '@/src/anpr/ocrMapper';
import type { NormalizedBox, OcrCandidate, ScanMode } from '@/src/anpr/types';
import {
  LiveCameraScanner,
  type LiveCameraScannerHandle,
} from '@/src/camera/LiveCameraScanner';
import { isNativeCameraAvailable } from '@/src/camera/ocrAdapter';
import { savePlateImage } from '@/src/services/imageStorage';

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
  return isNativeCameraAvailable();
}

export const CameraViewport = forwardRef<
  CameraViewportHandle,
  CameraViewportProps
>(function CameraViewport(
  {
    isActive,
    paused,
    scanMode,
    zoom,
    exposureEv,
    shutterPreset = 'auto',
    focusLockMode = 'auto',
    torchEnabled = false,
    onCandidates,
    onStatusChange,
  },
  ref
) {
  const scannerRef = useRef<LiveCameraScannerHandle>(null);

  useImperativeHandle(
    ref,
    () => ({
      async captureSnapshot(box?: NormalizedBox): Promise<string | null> {
        if (!scannerRef.current) return null;
        const snap = await scannerRef.current.captureSnapshot();
        if (!snap) return null;
        return savePlateImage(snap.path, {
          box,
          sourceWidth: snap.width,
          sourceHeight: snap.height,
        });
      },
    }),
    []
  );

  const handleOcrResult = useCallback(
    (result: MlKitTextResult, frameSize: FrameSize) => {
      const candidates = mapMlKitResultToCandidates(result, frameSize);
      if (candidates.length > 0) {
        onCandidates(candidates);
      }
    },
    [onCandidates]
  );

  return (
    <LiveCameraScanner
      ref={scannerRef}
      isActive={isActive}
      paused={paused}
      scanMode={scanMode}
      zoom={zoom}
      exposureEv={exposureEv}
      shutterPreset={shutterPreset}
      focusLockMode={focusLockMode}
      torchEnabled={torchEnabled}
      onOcrResult={handleOcrResult}
      onStatusChange={onStatusChange}
    />
  );
});
