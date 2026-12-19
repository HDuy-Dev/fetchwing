// The stored preference is 'dark', 'light' or 'auto' (follow DevTools, else the OS); this is what to draw.
export function resolveMode(pref) {
  if (pref === 'light') return 'light';
  if (pref !== 'auto') return 'dark';
  const devtools = globalThis.chrome?.devtools?.panels?.themeName;
  if (devtools) return devtools === 'dark' ? 'dark' : 'light';
  return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
