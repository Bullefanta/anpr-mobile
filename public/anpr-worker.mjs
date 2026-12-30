/**
 * Dedicated ES-module Web Worker running YOLOv9-t (256x256) plate detection and
 * fast-plate-ocr (cct-xs-v2-global, 128x64) completely off Safari's UI thread.
 *
 * Pre-fetches the WASM binary into `ort.env.wasm.wasmBinary` so ONNX Runtime
 * never falls back to a dynamic `import()` that breaks in strict mobile workers.
 */
import * as ort from '/ort/ort.wasm.bundle.min.mjs';

const DETECTOR_URL = '/models/plate-detector-256.onnx';
const OCR_URL = '/models/plate-ocr-cct-v2.onnx';
const WASM_URL = '/ort/ort-wasm-simd-threaded.wasm';
const OCR_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_';
const OCR_PAD_CHAR = '_';

let detectorSession = null;
let ocrSession = null;
let detInputName = 'images';
let detOutputName = 'output0';
let ocrInputName = 'input';
let ocrOutputName = 'plate';
let initPromise = null;

// Pre-allocated scratch buffers to avoid ~800 KB/frame GC churn during driving
let yoloScratch = null;
let ocrScratch = null;

function diag(event, data, level = 'info') {
  try {
    self.postMessage({ type: 'diag', event, data, level });
  } catch {
    // Ignore diagnostic postMessage errors
  }
}

diag('worker-loaded', {
  origin: self.location.origin,
  hasWasm: typeof WebAssembly !== 'undefined',
});

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function rgbaToYoloNchw(rgba, width, height) {
  const planeSize = width * height;
  const needed = 3 * planeSize;
  if (!yoloScratch || yoloScratch.length !== needed) {
    yoloScratch = new Float32Array(needed);
  }
  const out = yoloScratch;
  const inv255 = 1 / 255;
  for (let i = 0; i < planeSize; i++) {
    const s = i * 4;
    out[i] = rgba[s] * inv255;
    out[planeSize + i] = rgba[s + 1] * inv255;
    out[2 * planeSize + i] = rgba[s + 2] * inv255;
  }
  return out;
}

function rgbaToOcrNhwcUint8(rgba, width, height) {
  const count = width * height;
  const needed = count * 3;
  if (!ocrScratch || ocrScratch.length !== needed) {
    ocrScratch = new Uint8Array(needed);
  }
  const out = ocrScratch;
  for (let i = 0; i < count; i++) {
    const s = i * 4;
    const d = i * 3;
    out[d] = rgba[s];
    out[d + 1] = rgba[s + 1];
    out[d + 2] = rgba[s + 2];
  }
  return out;
}

function computeCropSharpness(rgba, width, height) {
  if (width < 6 || height < 6 || rgba.length < width * height * 4) return 0;
  const xStart = Math.max(1, Math.floor(width * 0.1));
  const xEnd = Math.min(width - 2, Math.floor(width * 0.9));
  const yStart = Math.max(1, Math.floor(height * 0.1));
  const yEnd = Math.min(height - 2, Math.floor(height * 0.9));

  let sum = 0;
  let count = 0;
  for (let y = yStart; y <= yEnd; y += 2) {
    for (let x = xStart; x <= xEnd; x += 2) {
      const ci = (y * width + x) * 4;
      const li = (y * width + (x - 1)) * 4;
      const ri = (y * width + (x + 1)) * 4;
      const ui = ((y - 1) * width + x) * 4;
      const di = ((y + 1) * width + x) * 4;
      const c = 0.299 * rgba[ci] + 0.587 * rgba[ci + 1] + 0.114 * rgba[ci + 2];
      const l = 0.299 * rgba[li] + 0.587 * rgba[li + 1] + 0.114 * rgba[li + 2];
      const r = 0.299 * rgba[ri] + 0.587 * rgba[ri + 1] + 0.114 * rgba[ri + 2];
      const u = 0.299 * rgba[ui] + 0.587 * rgba[ui + 1] + 0.114 * rgba[ui + 2];
      const d = 0.299 * rgba[di] + 0.587 * rgba[di + 1] + 0.114 * rgba[di + 2];
      sum += Math.abs(4 * c - l - r - u - d);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

function enhancePlateCropContrast(rgba, width, height) {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) return rgba;
  const xStart = Math.floor(width * 0.075);
  const xEnd = Math.ceil(width * 0.925);
  const yStart = Math.floor(height * 0.075);
  const yEnd = Math.ceil(height * 0.925);

  const hist = new Int32Array(256);
  let samples = 0;
  for (let y = yStart; y < yEnd; y += 2) {
    for (let x = xStart; x < xEnd; x += 2) {
      const i = (y * width + x) * 4;
      const lum = Math.min(
        255,
        Math.max(0, Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]))
      );
      hist[lum]++;
      samples++;
    }
  }
  if (samples === 0) return rgba;

  const lowTarget = samples * 0.02;
  const highTarget = samples * 0.98;
  let acc = 0;
  let p2 = 0;
  let p98 = 255;
  let foundLow = false;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (!foundLow && acc >= lowTarget) {
      p2 = b;
      foundLow = true;
    }
    if (acc >= highTarget) {
      p98 = b;
      break;
    }
  }

  const range = p98 - p2;
  if (range < 18 || range >= 160) return rgba;

  const gain = Math.min(2.4, 230 / range);
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = Math.min(255, Math.max(0, Math.round((rgba[i] - p2) * gain + 12)));
    out[i + 1] = Math.min(255, Math.max(0, Math.round((rgba[i + 1] - p2) * gain + 12)));
    out[i + 2] = Math.min(255, Math.max(0, Math.round((rgba[i + 2] - p2) * gain + 12)));
    out[i + 3] = 255;
  }
  return out;
}

function parseDetections(outputData, dims, msg) {
  if (!outputData || outputData.length === 0) {
    return { detections: [], rawRowCount: 0, topRawScore: 0 };
  }
  const rowLen = dims.length >= 2 ? dims[dims.length - 1] : 7;
  if (rowLen < 7) {
    return { detections: [], rawRowCount: 0, topRawScore: 0 };
  }

  const count = Math.floor(outputData.length / rowLen);
  let topRawScore = 0;
  const results = [];
  for (let i = 0; i < count; i++) {
    const o = i * rowLen;
    const x0 = outputData[o + 1];
    const y0 = outputData[o + 2];
    const x1 = outputData[o + 3];
    const y1 = outputData[o + 4];
    const score = outputData[o + 6];
    if (Number.isFinite(score) && score > topRawScore) {
      topRawScore = score;
    }
    if (
      !Number.isFinite(score) ||
      score < msg.minScore ||
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1)
    ) {
      continue;
    }

    const nx0 = clamp01((x0 - msg.padX) / msg.scale / msg.srcW);
    const ny0 = clamp01((y0 - msg.padY) / msg.scale / msg.srcH);
    const nx1 = clamp01((x1 - msg.padX) / msg.scale / msg.srcW);
    const ny1 = clamp01((y1 - msg.padY) / msg.scale / msg.srcH);
    const width = nx1 - nx0;
    const height = ny1 - ny0;
    if (width < 0.03 || height < 0.015) continue;

    results.push({
      box: { x: nx0, y: ny0, width, height },
      score: clamp01(score),
    });
  }
  results.sort((a, b) => b.score - a.score);
  return {
    detections: results.slice(0, msg.maxPlates || 2),
    rawRowCount: count,
    topRawScore: clamp01(topRawScore),
  };
}

function decodeOcr(outputData, dims) {
  const numClasses = OCR_ALPHABET.length;
  const maxSlots =
    dims.length === 3
      ? dims[1]
      : dims.length === 2
        ? dims[0]
        : Math.floor(outputData.length / numClasses);
  if (maxSlots <= 0 || outputData.length < maxSlots * numClasses) {
    return { text: '', confidence: 0 };
  }

  let text = '';
  let probSum = 0;
  let count = 0;
  for (let slot = 0; slot < maxSlots; slot++) {
    const start = slot * numClasses;
    let sum = 0;
    let maxVal = -Infinity;
    let maxIdx = 0;
    for (let c = 0; c < numClasses; c++) {
      const v = outputData[start + c];
      sum += v;
      if (v > maxVal) {
        maxVal = v;
        maxIdx = c;
      }
    }
    let prob = maxVal;
    if (maxVal < 0 || maxVal > 1.01 || Math.abs(sum - 1) > 0.05) {
      let expSum = 0;
      for (let c = 0; c < numClasses; c++) {
        expSum += Math.exp(outputData[start + c] - maxVal);
      }
      prob = expSum > 0 ? 1 / expSum : 0;
    }
    const ch = OCR_ALPHABET[maxIdx] || OCR_PAD_CHAR;
    if (ch !== OCR_PAD_CHAR) {
      text += ch;
      probSum += clamp01(prob);
      count++;
    }
  }
  return { text, confidence: count > 0 ? probSum / count : 0 };
}

async function fetchArrayBuffer(url, label) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Kunde inte ladda ${label} (HTTP ${res.status})`);
  }
  return res.arrayBuffer();
}

async function ensureInit() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    self.postMessage({ type: 'progress', label: 'Laddar AI-motor...' });

    if (!ort.env.wasm.wasmBinary) {
      const tWasm = performance.now();
      diag('wasm-fetch-start', { url: WASM_URL });
      const wasmBinary = await fetchArrayBuffer(WASM_URL, 'WASM');
      ort.env.wasm.wasmBinary = wasmBinary;
      diag('wasm-fetch-ok', {
        bytes: wasmBinary.byteLength,
        ms: Math.round(performance.now() - tWasm),
      });
    }
    ort.env.wasm.wasmPaths = new URL('/ort/', self.location.origin).href;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.proxy = false;

    if (!detectorSession) {
      self.postMessage({ type: 'progress', label: 'Laddar snabb YOLOv9-256...' });
      const tDetFetch = performance.now();
      diag('det-fetch-start', { url: DETECTOR_URL });
      const detBuf = await fetchArrayBuffer(DETECTOR_URL, 'YOLOv9-modell');
      diag('det-fetch-ok', {
        bytes: detBuf.byteLength,
        ms: Math.round(performance.now() - tDetFetch),
      });
      const tDetSess = performance.now();
      detectorSession = await ort.InferenceSession.create(detBuf, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      detInputName = detectorSession.inputNames[0] || 'images';
      detOutputName = detectorSession.outputNames[0] || 'output0';
      diag('det-session-ok', {
        ms: Math.round(performance.now() - tDetSess),
        inputs: detectorSession.inputNames,
        outputs: detectorSession.outputNames,
      });
    }

    if (!ocrSession) {
      self.postMessage({ type: 'progress', label: 'Laddar skylt-OCR...' });
      const tOcrFetch = performance.now();
      diag('ocr-fetch-start', { url: OCR_URL });
      const ocrBuf = await fetchArrayBuffer(OCR_URL, 'OCR-modell');
      diag('ocr-fetch-ok', {
        bytes: ocrBuf.byteLength,
        ms: Math.round(performance.now() - tOcrFetch),
      });
      const tOcrSess = performance.now();
      ocrSession = await ort.InferenceSession.create(ocrBuf, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      ocrInputName = ocrSession.inputNames[0] || 'input';
      ocrOutputName = ocrSession.outputNames[0] || 'plate';
      diag('ocr-session-ok', {
        ms: Math.round(performance.now() - tOcrSess),
        inputs: ocrSession.inputNames,
        outputs: ocrSession.outputNames,
      });
    }

    self.postMessage({ type: 'progress', label: 'AI redo' });
  })();
  initPromise.catch(() => {
    initPromise = null;
  });
  return initPromise;
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  try {
    if (msg.type === 'init') {
      await ensureInit();
      self.postMessage({ type: 'init-done', id: msg.id });
      return;
    }

    if (msg.type === 'detect') {
      await ensureInit();
      const t0 = performance.now();
      const rgba = new Uint8ClampedArray(msg.rgbaBuffer);
      const nchw = rgbaToYoloNchw(rgba, msg.width, msg.height);
      const tensor = new ort.Tensor('float32', nchw, [1, 3, msg.height, msg.width]);
      const out = await detectorSession.run({ [detInputName]: tensor });
      const detTensor = out[detOutputName];
      const parsed = detTensor
        ? parseDetections(detTensor.data, detTensor.dims, msg)
        : { detections: [], rawRowCount: 0, topRawScore: 0 };
      self.postMessage({
        type: 'detect-result',
        id: msg.id,
        detections: parsed.detections,
        rawRowCount: parsed.rawRowCount,
        topRawScore: parsed.topRawScore,
        detectMs: Math.round(performance.now() - t0),
      });
      return;
    }

    if (msg.type === 'ocr') {
      await ensureInit();
      const t0 = performance.now();
      const minSharpness = Number.isFinite(msg.minSharpness) ? msg.minSharpness : 0;
      const candidates = [];
      let preview = null;
      for (const crop of msg.crops || []) {
        const rgba = new Uint8ClampedArray(crop.rgbaBuffer);
        const sharpness = computeCropSharpness(rgba, crop.width, crop.height);
        const plateWidthPx = Number.isFinite(crop.plateWidthPx) ? crop.plateWidthPx : 0;

        if (minSharpness > 0 && sharpness < minSharpness) {
          if (!preview || (crop.detScore || 0) > preview.detScore) {
            preview = {
              text: '',
              confidence: 0,
              detScore: clamp01(crop.detScore || 0),
              sharpness,
              plateWidthPx,
              skippedBlurry: true,
            };
          }
          continue;
        }

        const enhanced = enhancePlateCropContrast(rgba, crop.width, crop.height);
        const nhwc = rgbaToOcrNhwcUint8(enhanced, crop.width, crop.height);
        const tensor = new ort.Tensor('uint8', nhwc, [1, crop.height, crop.width, 3]);
        const out = await ocrSession.run({ [ocrInputName]: tensor });
        const plateTensor = out[ocrOutputName];
        if (!plateTensor) continue;
        const decoded = decodeOcr(plateTensor.data, plateTensor.dims);
        if (!preview || (crop.detScore || 0) > preview.detScore || preview.skippedBlurry) {
          preview = {
            text: decoded.text,
            confidence: decoded.confidence,
            detScore: clamp01(crop.detScore || 0),
            sharpness,
            plateWidthPx,
            skippedBlurry: false,
          };
        }
        // Report raw OCR confidence (det.score already passed the YOLO gate)
        if (decoded.text.length >= 3 && decoded.confidence >= msg.minOcrConf) {
          candidates.push({
            text: decoded.text,
            confidence: decoded.confidence,
            box: crop.box,
          });
        }
      }
      self.postMessage({
        type: 'ocr-result',
        id: msg.id,
        candidates,
        preview,
        ocrMs: Math.round(performance.now() - t0),
      });
    }
  } catch (err) {
    diag(
      'worker-catch',
      {
        msgType: msg.type,
        errType: typeof err,
        name: err?.name,
        message: err?.message,
        raw: String(err),
        stack: String(err?.stack || '').slice(0, 400),
      },
      'error'
    );
    self.postMessage({
      type: 'error',
      id: msg.id,
      message: err && err.message ? err.message : String(err),
    });
  }
};
