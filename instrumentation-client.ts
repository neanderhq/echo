import { backGuard } from './lib/back-guard';

// Next's router follows Back at once, and its listener is added when the page starts. This one has to come first.
window.addEventListener('popstate', event => { if (backGuard.current?.()) event.stopImmediatePropagation(); }, true);
