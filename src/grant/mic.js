// Asks for the microphone from inside a page (see src/lib/mic.js). It only asks: any site could load this
// frame, so it never turns the microphone on in Fetchwing's settings.
import { askMic } from '../lib/mic.js';

const error = document.featurePolicy?.allowsFeature('microphone') === false
  ? 'This page does not let Chrome ask for the microphone. Turn it on from another page.'
  : await askMic();
document.getElementById('result').textContent = error || 'Microphone allowed for Fetchwing.';
if (!error) chrome.runtime.sendMessage({ type: 'micAllowed' }).catch(() => {}); // matters only to a recording that asked
parent.postMessage('fw-mic-result', '*');
