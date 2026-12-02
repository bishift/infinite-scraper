import { chromium, Browser, BrowserContext, Page } from 'playwright';
import path from 'path';
import fs from 'fs';
import { AppConfig } from '../types/index.js';
import { attachRecorder, RecorderOptions } from './recorder.js';

export interface LaunchOptions {
  config: AppConfig;
  record?: boolean;
  recorderOptions?: RecorderOptions;
  onNavigate?: (url: string, page: Page) => void;
}

export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  close: () => Promise<void>;
}

const SESSIONS_DIR = path.resolve(process.cwd(), 'sessions');

function getSessionPath(sessionName: string): string {
  return path.join(SESSIONS_DIR, `${sessionName}.json`);
}

/**
 * The internal Keycloak (authentification-interne.caas) answers with
 * `401 WWW-Authenticate: Negotiate` (Kerberos SSO). When Windows has no valid Kerberos
 * ticket (e.g. right after a password change), headed Chromium raises an HTTP auth
 * prompt, and Playwright, with no httpCredentials, aborts it: page.goto then fails with
 * net::ERR_INVALID_AUTH_CREDENTIALS. Cancelling the challenge through CDP makes
 * Chromium render the 401 body instead, which is Keycloak's username/password form.
 * When Kerberos works, Chromium never asks, so this handler stays idle.
 */
async function cancelHttpAuthPrompts(context: BrowserContext, page: Page): Promise<void> {
  try {
    const cdp = await context.newCDPSession(page);
    cdp.on('Fetch.requestPaused', (e) => {
      cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {});
    });
    cdp.on('Fetch.authRequired', (e) => {
      console.log(
        `[browser] ${e.authChallenge.scheme} auth requested by ${e.authChallenge.origin}: ` +
          'showing the login form instead (no Kerberos ticket?)',
      );
      cdp
        .send('Fetch.continueWithAuth', {
          requestId: e.requestId,
          authChallengeResponse: { response: 'CancelAuth' },
        })
        .catch(() => {});
    });
    // Auth challenges only reach us for intercepted requests; documents are enough
    // since the challenge comes on the SSO navigation.
    await cdp.send('Fetch.enable', {
      handleAuthRequests: true,
      patterns: [{ urlPattern: '*', resourceType: 'Document' }],
    });
  } catch {
    // non-fatal: without it we fall back to Playwright's default behaviour
  }
}

export async function launchBrowser(opts: LaunchOptions): Promise<BrowserSession> {
  const { config, record = false, recorderOptions, onNavigate } = opts;

  if (!fs.existsSync(SESSIONS_DIR)) {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  }

  const sessionPath = getSessionPath(config.sessionName);

  const browser = await chromium.launch({
    headless: config.headless,
    args: ['--start-maximized'],
  });

  const contextOptions: Parameters<Browser['newContext']>[0] = {
    // headless Chromium has no real screen, so viewport:null would default to 800x600 —
    // too narrow for responsive enterprise UIs (columns/rows get hidden). Headed mode
    // keeps viewport:null since --start-maximized already sizes the real window.
    viewport: config.headless ? { width: 1600, height: 1000 } : null,
  };

  if (fs.existsSync(sessionPath)) {
    console.log(`[browser] Restoring session: ${config.sessionName}`);
    contextOptions.storageState = sessionPath;
  }

  const context = await browser.newContext(contextOptions);

  // Covers popups / new tabs too; the first page is awaited explicitly below so the
  // handler is in place before the first goto.
  const authHandled = new WeakMap<Page, Promise<void>>();
  const handleAuth = (p: Page): Promise<void> => {
    let pending = authHandled.get(p);
    if (!pending) {
      pending = cancelHttpAuthPrompts(context, p);
      authHandled.set(p, pending);
    }
    return pending;
  };
  context.on('page', (p) => void handleAuth(p));
  const page = await context.newPage();
  await handleAuth(page);

  // Les cartes de pages (data/pages) ne sont plus produites à chaque navigation, seulement à la demande
  // (commande map, outil MCP agent_map)
  if (onNavigate) {
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      const url = frame.url();
      if (url.startsWith('http')) onNavigate(url, page);
    });
  }

  // Attach recorder if requested — context-level so it covers all frames
  if (record && recorderOptions) {
    await attachRecorder(context, page, recorderOptions);
  }

  const close = async (): Promise<void> => {
    try {
      console.log(`[browser] Saving session: ${config.sessionName}`);
      await context.storageState({ path: sessionPath });
    } catch {
      // save errors are non-fatal
    }
    await browser.close();
  };

  return { browser, context, page, close };
}

export async function saveSession(context: BrowserContext, sessionName: string): Promise<void> {
  if (!fs.existsSync(SESSIONS_DIR)) {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  }
  const sessionPath = getSessionPath(sessionName);
  await context.storageState({ path: sessionPath });
  console.log(`[session] Saved: ${sessionPath}`);
}

export function listSessions(): string[] {
  if (!fs.existsSync(SESSIONS_DIR)) return [];
  return fs
    .readdirSync(SESSIONS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace('.json', ''));
}
