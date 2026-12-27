// Optional UI preferences must not block startup or authentication when
// WebView storage is disabled, unavailable or out of space.
export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Continue with the current window's in-memory state.
  }
}
