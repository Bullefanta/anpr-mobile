export type DiagLevel = 'info' | 'warn' | 'error';

const SESSION_ID = `s_${Math.random().toString(36).slice(2, 8)}`;
let hooksInstalled = false;

export function formatUnknownError(err: unknown): Record<string, unknown> {
  if (err && typeof err === 'object') {
    const e = err as {
      name?: unknown;
      message?: unknown;
      stack?: unknown;
      code?: unknown;
    };
    return {
      type: typeof err,
      name: typeof e.name === 'string' ? e.name : undefined,
      message: typeof e.message === 'string' ? e.message : undefined,
      code: e.code !== undefined ? String(e.code) : undefined,
      raw: String(err),
      stack: typeof e.stack === 'string' ? e.stack.slice(0, 400) : undefined,
    };
  }
  return {
    type: typeof err,
    raw: String(err),
  };
}

export function sendDiag(
  event: string,
  data?: Record<string, unknown>,
  level: DiagLevel = 'info'
): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return;
  }
  try {
    const payload = {
      sid: SESSION_ID,
      ts: Date.now(),
      level,
      event,
      data: data ?? {},
      ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    };
    if (level === 'error') {
      console.error('[ANPR-DIAG]', event, data ?? '');
    } else if (level === 'warn') {
      console.warn('[ANPR-DIAG]', event, data ?? '');
    } else {
      console.log('[ANPR-DIAG]', event, data ?? '');
    }
    fetch('/api/diag', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Never break app execution from diagnostics
  }
}

export function installGlobalDiagHooks(): void {
  if (typeof window === 'undefined' || hooksInstalled) return;
  hooksInstalled = true;

  let hasWasmSimd = false;
  try {
    hasWasmSimd =
      typeof WebAssembly !== 'undefined' &&
      typeof WebAssembly.validate === 'function' &&
      WebAssembly.validate(
        new Uint8Array([
          0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10,
          10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
        ])
      );
  } catch {
    hasWasmSimd = false;
  }

  sendDiag('page-load', {
    w: window.innerWidth,
    h: window.innerHeight,
    dpr: window.devicePixelRatio,
    crossOriginIsolated: Boolean(
      (window as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated
    ),
    hasWorker: typeof Worker !== 'undefined',
    hasWasm: typeof WebAssembly !== 'undefined',
    hasWasmSimd,
    hasMediaDevices: Boolean(
      typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function'
    ),
  });

  window.addEventListener('error', (e) => {
    sendDiag(
      'window-error',
      {
        message: e.message,
        filename: e.filename,
        lineno: e.lineno,
        colno: e.colno,
        err: formatUnknownError(e.error),
      },
      'error'
    );
  });

  window.addEventListener('unhandledrejection', (e) => {
    sendDiag(
      'unhandled-rejection',
      {
        reason: formatUnknownError(e.reason),
      },
      'error'
    );
  });
}
