// Puts the body hooks (body-runtime.js) into the inspected page through DevTools itself, which
// needs no site permission, and collects what they report: the page keeps reports in a queue
// that the DevTools side empties. A reload with the same script hooks the page before its own.

// The source of body-runtime.js as a script for the page.
export const hookScript = source => `(() => {
${source.replace(/^export /gm, '')}
const queue = window.__fwBodies ||= [];
installBodyHooks(window, report => { queue.push(report); if (queue.length > 100) queue.shift(); }).setCapture(true);
})();`;

export const DRAIN_SCRIPT = '(window.__fwBodies || []).splice(0)';
export const STOP_SCRIPT = 'window.__fetchwingBody?.setCapture(false)';

export const loadHookScript = url => fetch(url).then(res => res.text()).then(hookScript);
