import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';

const ALERT_SOUND_ASSET = require('../../assets/sounds/watchlist-alert.wav');

let alertPlayer: AudioPlayer | null = null;
let audioInitialized = false;

async function ensureAudioReady(): Promise<AudioPlayer | null> {
  try {
    if (!audioInitialized) {
      await setAudioModeAsync({
        playsInSilentMode: true,
        interruptionMode: 'duckOthers',
      });
      audioInitialized = true;
    }
    if (!alertPlayer) {
      alertPlayer = createAudioPlayer(ALERT_SOUND_ASSET);
      alertPlayer.volume = 1.0;
    }
    return alertPlayer;
  } catch (err) {
    console.warn('[alertService] Kunde inte initiera ljud:', err);
    return null;
  }
}

export async function triggerWatchlistAlert(options: {
  soundEnabled: boolean;
  hapticEnabled: boolean;
}): Promise<void> {
  if (options.hapticEnabled) {
    try {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } catch {
      // Haptics unavailable on web / simulator
    }
  }

  if (options.soundEnabled) {
    const player = await ensureAudioReady();
    if (player) {
      try {
        await player.seekTo(0);
        player.play();
      } catch (err) {
        console.warn('[alertService] Kunde inte spela larmljud:', err);
      }
    }
  }
}

export async function triggerLightHaptic(enabled: boolean): Promise<void> {
  if (!enabled) return;
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // Ignore on unsupported platforms
  }
}
