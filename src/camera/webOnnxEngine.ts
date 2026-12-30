import {
  computeCoverSourceRect,
  computeCropSharpness,
  computeLetterbox,
  decodePlateOcrOutput,
  enhancePlateCropContrast,
  mapCropBoxToViewBox,
  OCR_INPUT_HEIGHT,
  OCR_INPUT_WIDTH,
  parseYoloEnd2EndDetections,
  rgbaToOcrNhwcUint8,
  rgbaToYoloNchw,
  YOLO_INPUT_SIZE,
  type YoloPlateDetection,
} from '@/src/anpr/onnxPostprocess';
import type { NormalizedBox, OcrCandidate } from '@/src/anpr/types';
import { formatUnknownError, sendDiag } from '@/src/camera/webDiag';

type OrtModule = typeof import('onnxruntime-web/wasm');
type OrtSession = import('onnxruntime-web/wasm').InferenceSession;

export interface OnnxAnprResult {
  candidates: OcrCandidate[];
  detectedBoxes: NormalizedBox[];
  elapsedMs: number;
  debugText?: string;
  rawRowCount?: number;
  topRawScore?: number;
  plateWidthPx?: number;
  sharpness?: number;
}

export interface ViewSize {
  width: number;
  height: number;
}

export interface AnprRunOptions {
  digitalZoom?: number;
  minDetScore?: number;
  minOcrConf?: number;
  maxPlates?: number;
  minSharpness?: number;
}

interface OcrPreview {
  text: string;
  confidence: number;
  detScore: number;
  sharpness?: number;
  plateWidthPx?: number;
  skippedBlurry?: boolean;
}

const DETECTOR_URL = '/models/plate-detector-256.onnx';
const OCR_URL = '/models/plate-ocr-cct-v2.onnx';
const WASM_URL = '/ort/ort-wasm-simd-threaded.wasm';
const ORT_MODULE_URL = '/ort/ort.wasm.bundle.min.mjs';
const WORKER_URL = '/anpr-worker.mjs?v=3';
const WORKER_INIT_TIMEOUT_MS = 35000;

let yoloCanvas: HTMLCanvasElement | null = null;
let ocrCanvas: HTMLCanvasElement | null = null;

// --- Dedicated ES-module Web Worker client (zero UI blocking) ---
let worker: Worker | null = null;
let workerDisabled = false;
let workerReadyPromise: Promise<void> | null = null;
let progressCb: ((label: string) => void) | null = null;
let nextMsgId = 1;
const pending = new Map<
  number,
  {
    resolve: (value: any) => void;
    reject: (err: Error) => void;
    timer?: ReturnType<typeof setTimeout>;
  }
>();

function resetWorker(message: string): void {
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // Ignore termination errors
    }
    worker = null;
  }
  workerReadyPromise = null;
  for (const entry of pending.values()) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.reject(new Error(message));
  }
  pending.clear();
}

function disableWorker(reason: string): void {
  workerDisabled = true;
  sendDiag('worker-disabled', { reason }, 'warn');
  resetWorker(reason);
}

function getWorker(): Worker | null {
  if (
    workerDisabled ||
    typeof window === 'undefined' ||
    typeof Worker === 'undefined'
  ) {
    return null;
  }
  if (!worker) {
    try {
      sendDiag('worker-spawn', { url: WORKER_URL });
      worker = new Worker(WORKER_URL, { type: 'module' });
      worker.onmessage = (event) => {
        const msg = event.data;
        if (!msg) return;
        if (msg.type === 'progress') {
          progressCb?.(msg.label);
          return;
        }
        if (msg.type === 'diag') {
          sendDiag(
            `worker:${String(msg.event || 'event')}`,
            msg.data && typeof msg.data === 'object' ? msg.data : {},
            msg.level === 'error' || msg.level === 'warn' ? msg.level : 'info'
          );
          return;
        }
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (entry.timer) clearTimeout(entry.timer);
        if (msg.type === 'error') {
          entry.reject(new Error(msg.message || 'Worker error'));
        } else {
          entry.resolve(msg);
        }
      };
      worker.onerror = (err) => {
        sendDiag(
          'worker-onerror',
          {
            message: err?.message,
            filename: err?.filename,
            lineno: err?.lineno,
            colno: err?.colno,
          },
          'error'
        );
        resetWorker(err?.message || 'ONNX Worker kraschade');
      };
      worker.onmessageerror = () => {
        sendDiag('worker-onmessageerror', {}, 'error');
        resetWorker('ONNX Worker meddelandefel');
      };
    } catch (err) {
      disableWorker(err instanceof Error ? err.message : String(err));
      return null;
    }
  }
  return worker;
}

function callWorker<T>(
  msg: Record<string, unknown>,
  transfer?: Transferable[],
  timeoutMs?: number
): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.reject(new Error('Web Worker saknas'));
  const id = nextMsgId++;
  return new Promise<T>((resolve, reject) => {
    const timer =
      timeoutMs && timeoutMs > 0
        ? setTimeout(() => {
            if (!pending.has(id)) return;
            pending.delete(id);
            reject(new Error('AI-worker svarade inte i tid (timeout)'));
          }, timeoutMs)
        : undefined;
    pending.set(id, { resolve, reject, timer });
    try {
      w.postMessage({ ...msg, id }, transfer ?? []);
    } catch (err) {
      if (timer) clearTimeout(timer);
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

// --- Main-thread fallback (automatic if module Worker fails/times out) ---
let fallbackPromise: Promise<{
  ort: OrtModule;
  detector: OrtSession;
  ocr: OrtSession;
}> | null = null;

async function fetchArrayBuffer(url: string, label: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Kunde inte ladda ${label} (HTTP ${res.status})`);
  }
  return res.arrayBuffer();
}

function importRuntimeModule(url: string): Promise<OrtModule> {
  // Keep URL ES-module import hidden from Metro's static bundler parser
  const loader = new Function('u', 'return import(u)') as (
    moduleUrl: string
  ) => Promise<OrtModule>;
  return loader(url);
}

async function ensureMainThreadFallback(onProgress?: (label: string) => void) {
  if (fallbackPromise) return fallbackPromise;
  fallbackPromise = (async () => {
    try {
      sendDiag('fallback-start', {});
      onProgress?.('Laddar AI-motor (huvudtråd)...');
      const ort = await importRuntimeModule(ORT_MODULE_URL);
      sendDiag('fallback-ort-ok', { hasEnv: Boolean(ort?.env) });

      if (!ort.env.wasm.wasmBinary) {
        const tWasm = performance.now();
        const wasmBinary = await fetchArrayBuffer(WASM_URL, 'WASM');
        ort.env.wasm.wasmBinary = wasmBinary;
        sendDiag('fallback-wasm-ok', {
          bytes: wasmBinary.byteLength,
          ms: Math.round(performance.now() - tWasm),
        });
      }
      ort.env.wasm.wasmPaths = new URL('/ort/', window.location.origin).href;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.simd = true;
      ort.env.wasm.proxy = false;

      onProgress?.('Laddar snabb YOLOv9-256...');
      const tDet = performance.now();
      const detBuf = await fetchArrayBuffer(DETECTOR_URL, 'YOLOv9-modell');
      const detector = await ort.InferenceSession.create(detBuf, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      sendDiag('fallback-det-ok', {
        bytes: detBuf.byteLength,
        ms: Math.round(performance.now() - tDet),
        inputs: detector.inputNames,
        outputs: detector.outputNames,
      });

      onProgress?.('Laddar skylt-OCR...');
      const tOcr = performance.now();
      const ocrBuf = await fetchArrayBuffer(OCR_URL, 'OCR-modell');
      const ocr = await ort.InferenceSession.create(ocrBuf, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      sendDiag('fallback-ocr-ok', {
        bytes: ocrBuf.byteLength,
        ms: Math.round(performance.now() - tOcr),
        inputs: ocr.inputNames,
        outputs: ocr.outputNames,
      });

      onProgress?.('AI redo');
      return { ort, detector, ocr };
    } catch (err) {
      sendDiag('fallback-err', { err: formatUnknownError(err) }, 'error');
      throw err;
    }
  })();
  fallbackPromise.catch(() => {
    fallbackPromise = null;
  });
  return fallbackPromise;
}

export async function ensureOnnxSessions(
  onProgress?: (label: string) => void
): Promise<void> {
  if (onProgress) progressCb = onProgress;

  if (!workerDisabled && getWorker()) {
    if (!workerReadyPromise) {
      const tInit = performance.now();
      workerReadyPromise = callWorker(
        { type: 'init' },
        undefined,
        WORKER_INIT_TIMEOUT_MS
      ).then(() => {
        sendDiag('worker-init-ok', { ms: Math.round(performance.now() - tInit) });
      });
      workerReadyPromise.catch(() => {
        workerReadyPromise = null;
      });
    }
    try {
      await workerReadyPromise;
      return;
    } catch (err) {
      disableWorker(err instanceof Error ? err.message : String(err));
    }
  }

  await ensureMainThreadFallback(onProgress ?? progressCb ?? undefined);
}

function formatDebugText(preview: OcrPreview | null, detCount: number): string {
  if (preview) {
    if (preview.skippedBlurry) {
      return `Suddig (${Math.round(preview.sharpness ?? 0)}) · ${preview.plateWidthPx ?? 0} px`;
    }
    const detPct = Math.round(preview.detScore * 100);
    const ocrPct = Math.round(preview.confidence * 100);
    const txt = preview.text || '—';
    const pxPrefix = preview.plateWidthPx ? `${preview.plateWidthPx} px · ` : '';
    return `${pxPrefix}YOLO ${detPct}% → "${txt}" (${ocrPct}%)`;
  }
  return detCount > 0 ? `YOLO ${detCount} träffar` : 'Ingen skylt';
}

function computeRawDetectionStats(
  data: Float32Array,
  dims: readonly number[]
): { rawRowCount: number; topRawScore: number } {
  const rowLen = dims.length >= 2 ? dims[dims.length - 1] : 7;
  if (!data || data.length === 0 || rowLen < 7) {
    return { rawRowCount: 0, topRawScore: 0 };
  }
  const rawRowCount = Math.floor(data.length / rowLen);
  let topRawScore = 0;
  for (let i = 0; i < rawRowCount; i++) {
    const score = data[i * rowLen + 6];
    if (Number.isFinite(score) && score > topRawScore) {
      topRawScore = score;
    }
  }
  return { rawRowCount, topRawScore: Math.max(0, Math.min(1, topRawScore)) };
}

async function runAnprOnSource(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  viewSize: ViewSize,
  options?: AnprRunOptions
): Promise<OnnxAnprResult> {
  const t0 = performance.now();
  const minDetScore = options?.minDetScore ?? 0.25;
  const minOcrConf = options?.minOcrConf ?? 0.45;
  const maxPlates = options?.maxPlates ?? 2;
  const digitalZoom = options?.digitalZoom ?? 1;
  const minSharpness = options?.minSharpness ?? 0;

  if (sourceWidth === 0 || sourceHeight === 0) {
    return { candidates: [], detectedBoxes: [], elapsedMs: 0 };
  }

  await ensureOnnxSessions();

  const cover = computeCoverSourceRect(
    sourceWidth,
    sourceHeight,
    viewSize.width || sourceWidth,
    viewSize.height || sourceHeight,
    digitalZoom
  );

  // Stage 1: Draw visible crop letterboxed into tiny 256x256 canvas
  if (!yoloCanvas) {
    yoloCanvas = document.createElement('canvas');
    yoloCanvas.width = YOLO_INPUT_SIZE;
    yoloCanvas.height = YOLO_INPUT_SIZE;
  }
  const yCtx = yoloCanvas.getContext('2d', { willReadFrequently: true });
  if (!yCtx) {
    return { candidates: [], detectedBoxes: [], elapsedMs: 0 };
  }

  const lb = computeLetterbox(cover.sw, cover.sh, YOLO_INPUT_SIZE);
  yCtx.fillStyle = '#727272';
  yCtx.fillRect(0, 0, YOLO_INPUT_SIZE, YOLO_INPUT_SIZE);
  yCtx.drawImage(
    source,
    cover.sx,
    cover.sy,
    cover.sw,
    cover.sh,
    lb.padX,
    lb.padY,
    lb.drawW,
    lb.drawH
  );

  const yoloImg = yCtx.getImageData(0, 0, YOLO_INPUT_SIZE, YOLO_INPUT_SIZE);
  const w = getWorker();

  let detections: YoloPlateDetection[] = [];
  let rawRowCount = 0;
  let topRawScore = 0;
  if (w) {
    const bufferCopy = yoloImg.data.buffer.slice(0);
    const detResp = await callWorker<{
      detections: YoloPlateDetection[];
      rawRowCount?: number;
      topRawScore?: number;
    }>(
      {
        type: 'detect',
        rgbaBuffer: bufferCopy,
        width: YOLO_INPUT_SIZE,
        height: YOLO_INPUT_SIZE,
        padX: lb.padX,
        padY: lb.padY,
        scale: lb.scale,
        srcW: cover.sw,
        srcH: cover.sh,
        minScore: minDetScore,
        maxPlates,
      },
      [bufferCopy]
    );
    detections = detResp.detections;
    rawRowCount = detResp.rawRowCount ?? 0;
    topRawScore = detResp.topRawScore ?? 0;
  } else {
    const { ort, detector } = await ensureMainThreadFallback();
    const nchw = rgbaToYoloNchw(yoloImg.data, YOLO_INPUT_SIZE, YOLO_INPUT_SIZE);
    const tensor = new ort.Tensor('float32', nchw, [
      1,
      3,
      YOLO_INPUT_SIZE,
      YOLO_INPUT_SIZE,
    ]);
    const out = await detector.run({ [detector.inputNames[0]]: tensor });
    const detOut = out[detector.outputNames[0]];
    if (detOut) {
      const stats = computeRawDetectionStats(
        detOut.data as Float32Array,
        detOut.dims
      );
      rawRowCount = stats.rawRowCount;
      topRawScore = stats.topRawScore;
      detections = parseYoloEnd2EndDetections(
        detOut.data as Float32Array,
        detOut.dims,
        lb,
        cover.sw,
        cover.sh,
        minDetScore,
        maxPlates
      );
    }
  }

  if (detections.length === 0) {
    return {
      candidates: [],
      detectedBoxes: [],
      elapsedMs: Math.round(performance.now() - t0),
      debugText:
        topRawScore > 0
          ? `Ingen skylt (max ${Math.round(topRawScore * 100)}%)`
          : 'Ingen skylt',
      rawRowCount,
      topRawScore,
    };
  }

  // Stage 2: High-res crop of each detected plate directly from full-res source
  if (!ocrCanvas) {
    ocrCanvas = document.createElement('canvas');
    ocrCanvas.width = OCR_INPUT_WIDTH;
    ocrCanvas.height = OCR_INPUT_HEIGHT;
  }
  const oCtx = ocrCanvas.getContext('2d', { willReadFrequently: true });
  if (!oCtx) {
    return {
      candidates: [],
      detectedBoxes: detections.map((d) => mapCropBoxToViewBox(d.box, cover.viewBox)),
      elapsedMs: Math.round(performance.now() - t0),
      debugText: formatDebugText(null, detections.length),
      rawRowCount,
      topRawScore,
    };
  }

  const cropsForWorker: {
    rgbaBuffer: ArrayBuffer;
    width: number;
    height: number;
    detScore: number;
    plateWidthPx: number;
    box: NormalizedBox;
  }[] = [];
  const transfers: Transferable[] = [];
  const viewBoxes: NormalizedBox[] = [];

  for (const det of detections) {
    const viewBox = mapCropBoxToViewBox(det.box, cover.viewBox);
    viewBoxes.push(viewBox);

    const padX = det.box.width * 0.06;
    const padY = det.box.height * 0.1;

    const sx = Math.max(0, Math.floor(cover.sx + (det.box.x - padX) * cover.sw));
    const sy = Math.max(0, Math.floor(cover.sy + (det.box.y - padY) * cover.sh));
    const sx1 = Math.min(
      sourceWidth,
      Math.ceil(cover.sx + (det.box.x + det.box.width + padX) * cover.sw)
    );
    const sy1 = Math.min(
      sourceHeight,
      Math.ceil(cover.sy + (det.box.y + det.box.height + padY) * cover.sh)
    );
    const sw = Math.min(sourceWidth - sx, Math.max(1, sx1 - sx));
    const sh = Math.min(sourceHeight - sy, Math.max(1, sy1 - sy));

    oCtx.drawImage(source, sx, sy, sw, sh, 0, 0, OCR_INPUT_WIDTH, OCR_INPUT_HEIGHT);
    const ocrImg = oCtx.getImageData(0, 0, OCR_INPUT_WIDTH, OCR_INPUT_HEIGHT);
    const buf = ocrImg.data.buffer.slice(0);
    cropsForWorker.push({
      rgbaBuffer: buf,
      width: OCR_INPUT_WIDTH,
      height: OCR_INPUT_HEIGHT,
      detScore: det.score,
      plateWidthPx: sw,
      box: viewBox,
    });
    transfers.push(buf);
  }

  let candidates: OcrCandidate[] = [];
  let preview: OcrPreview | null = null;
  if (w) {
    const ocrResp = await callWorker<{
      candidates: OcrCandidate[];
      preview?: OcrPreview | null;
    }>(
      {
        type: 'ocr',
        crops: cropsForWorker,
        minOcrConf,
        minSharpness,
      },
      transfers
    );
    candidates = ocrResp.candidates;
    preview = ocrResp.preview ?? null;
  } else {
    const { ort, ocr } = await ensureMainThreadFallback();
    for (const crop of cropsForWorker) {
      const rgba = new Uint8ClampedArray(crop.rgbaBuffer);
      const sharpness = computeCropSharpness(rgba, crop.width, crop.height);
      if (minSharpness > 0 && sharpness < minSharpness) {
        if (!preview || crop.detScore > preview.detScore) {
          preview = {
            text: '',
            confidence: 0,
            detScore: crop.detScore,
            sharpness,
            plateWidthPx: crop.plateWidthPx,
            skippedBlurry: true,
          };
        }
        continue;
      }

      const enhanced = enhancePlateCropContrast(rgba, crop.width, crop.height);
      const nhwc = rgbaToOcrNhwcUint8(enhanced, crop.width, crop.height);
      const tensor = new ort.Tensor('uint8', nhwc, [
        1,
        crop.height,
        crop.width,
        3,
      ]);
      const out = await ocr.run({ [ocr.inputNames[0]]: tensor });
      const plateOut = out[ocr.outputNames[0]];
      if (!plateOut) continue;
      const decoded = decodePlateOcrOutput(
        plateOut.data as Float32Array,
        plateOut.dims
      );
      if (!preview || crop.detScore > preview.detScore || preview.skippedBlurry) {
        preview = {
          text: decoded.text,
          confidence: decoded.confidence,
          detScore: crop.detScore,
          sharpness,
          plateWidthPx: crop.plateWidthPx,
          skippedBlurry: false,
        };
      }
      if (decoded.text.length >= 3 && decoded.confidence >= minOcrConf) {
        candidates.push({
          text: decoded.text,
          confidence: decoded.confidence,
          box: crop.box,
        });
      }
    }
  }

  return {
    candidates,
    detectedBoxes: viewBoxes,
    elapsedMs: Math.round(performance.now() - t0),
    debugText: formatDebugText(preview, detections.length),
    rawRowCount,
    topRawScore,
    plateWidthPx: preview?.plateWidthPx ?? cropsForWorker[0]?.plateWidthPx,
    sharpness: preview?.sharpness,
  };
}

/**
 * Runs 2-stage ANPR on the EXACT visible `object-fit: cover` viewport of `<video>`:
 *  1. Crops visible screen area (+ optional digital 2x center zoom) to 256x256
 *     and transfers buffer zero-copy to the Web Worker -> YOLOv9-t (256)
 *  2. Crops each detected plate directly from crisp full-res 1080p `<video>`
 *     into 128x64 and transfers zero-copy to the Web Worker -> cct-xs-v2-global
 */
export async function runAnprOnVideo(
  video: HTMLVideoElement,
  viewSize: ViewSize,
  options?: AnprRunOptions
): Promise<OnnxAnprResult> {
  if (
    !video ||
    video.readyState < 2 ||
    video.videoWidth === 0 ||
    video.videoHeight === 0
  ) {
    return { candidates: [], detectedBoxes: [], elapsedMs: 0 };
  }
  return runAnprOnSource(
    video,
    video.videoWidth,
    video.videoHeight,
    viewSize,
    options
  );
}

/**
 * Runs the same 2-stage ONNX ANPR pipeline on a static image or canvas
 * (used by the "Foto" quick-test picker in the web camera view).
 */
export async function runAnprOnImageElement(
  img: HTMLImageElement | HTMLCanvasElement,
  options?: AnprRunOptions
): Promise<OnnxAnprResult> {
  const width =
    img instanceof HTMLImageElement ? img.naturalWidth : img.width;
  const height =
    img instanceof HTMLImageElement ? img.naturalHeight : img.height;
  return runAnprOnSource(img, width, height, { width, height }, {
    ...options,
    digitalZoom: 1,
  });
}
