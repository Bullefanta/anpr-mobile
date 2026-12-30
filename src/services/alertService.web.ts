let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  return audioCtx;
}

function playBeep(
  ctx: AudioContext,
  frequency: number,
  startOffset: number,
  duration: number
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(frequency, ctx.currentTime + startOffset);

  gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
  gain.gain.linearRampToValueAtTime(0.4, ctx.currentTime + startOffset + 0.015);
  gain.gain.linearRampToValueAtTime(
    0.001,
    ctx.currentTime + startOffset + duration
  );

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

/**
 * Unlocks Web Audio on iOS Safari inside a user gesture handler.
 */
export function unlockWebAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {
    // Ignore
  }
}

export async function triggerWatchlistAlert(options: {
  soundEnabled: boolean;
  hapticEnabled: boolean;
}): Promise<void> {
  if (options.hapticEnabled && typeof navigator !== 'undefined' && navigator.vibrate) {
    try {
      navigator.vibrate([120, 60, 180]);
    } catch {
      // Vibration API unsupported on iOS Safari
    }
  }

  if (options.soundEnabled) {
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      playBeep(ctx, 880, 0, 0.13);
      playBeep(ctx, 1174.66, 0.19, 0.18);
    } catch {
      // Autoplay blocked before first user interaction
    }
  }
}

export async function triggerLightHaptic(enabled: boolean): Promise<void> {
  if (!enabled) return;
  if (typeof navigator !== 'undefined' && navigator.vibrate) {
    try {
      navigator.vibrate(30);
    } catch {
      // Ignore
    }
  }
}
