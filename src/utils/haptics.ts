let hapticsGlobalEnabled = true;

export function setHapticsEnabled(enabled: boolean): void {
  hapticsGlobalEnabled = enabled;
}

export function triggerHaptic(pattern: number | number[] = 12): void {
  if (!hapticsGlobalEnabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported or blocked vibration calls
  }
}
