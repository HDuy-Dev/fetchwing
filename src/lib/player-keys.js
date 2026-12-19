// Keyboard shortcuts of the recording player, as actions. Pure: the viewer applies them.
const KEYS = {
  ' ': { type: 'toggle' },
  k: { type: 'toggle' },
  ArrowLeft: { type: 'skip', ms: -5000 },
  ArrowRight: { type: 'skip', ms: 5000 },
  f: { type: 'fullscreen' },
  Home: { type: 'start' },
  End: { type: 'end' },
};

export function playerKey(key) {
  const k = key.length === 1 ? key.toLowerCase() : key;
  return Object.hasOwn(KEYS, k) ? { ...KEYS[k] } : null;
}
