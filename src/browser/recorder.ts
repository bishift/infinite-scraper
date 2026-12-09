import fs from 'fs';
import path from 'path';
import type { BrowserContext, Page } from 'playwright';
import { RawRecordedEvent } from '../types/index.js';

export interface RecorderOptions {
  onEvent: (event: RawRecordedEvent) => void;
  /** État rendu à la barre du navigateur à chaque message (et à son affichage) : en pause ou non. */
  etat?: () => { enPause: boolean };
}

// ─── Injected script (runs inside the browser) ───────────────────────────────
// Stored in injected-script.js for syntax highlighting. Copied to dist/ by postbuild.
// (RD-0597) cible-script.js comes first: it names each target by role and label (window.__scraperCible__)
const INJECTED_SCRIPT = fs.readFileSync(path.join(__dirname, 'cible-script.js'), 'utf8') + '\n'
  + fs.readFileSync(path.join(__dirname, 'injected-script.js'), 'utf8');


// ─── Attach recorder to a browser context + page ─────────────────────────────
// Using context-level APIs ensures the script + binding are available in ALL
// frames (iframes, framesets) — not just the main frame.

export async function attachRecorder(context: BrowserContext, page: Page, opts: RecorderOptions): Promise<void> {
  // exposeBinding on the context makes __scraperCapture__ available in every frame
  await context.exposeBinding('__scraperCapture__', (_source, event: RawRecordedEvent) => {
    opts.onEvent(event);
    return opts.etat?.() ?? { enPause: false };
  });

  // addInitScript on the context injects into every frame of every page
  await context.addInitScript(INJECTED_SCRIPT);

  // Handle navigation events from the Node.js side
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    const url = frame.url();
    if (!url.startsWith('http')) return;
    opts.onEvent({
      type: 'navigate',
      url,
      tag: '',
      id: null,
      name: null,
      selector: '',
      value: url,
      label: null,
      timestamp: Date.now(),
    });
  });
}
