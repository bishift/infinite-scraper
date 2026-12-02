#!/usr/bin/env node
import './navigateurs.js'; // en premier : pose l'emplacement des navigateurs avant le chargement de Playwright
import { Command } from 'commander';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { loadConfig, saveConfig, DEFAULT_CONFIG } from './config.js';
import { listSessions, saveSession, launchBrowser } from './browser/launcher.js';
import { mapPage } from './browser/mapper.js';
import { listMacros, loadMacro, syncMacrosMarkdown } from './macros/store.js';
import { learnMacro } from './macros/learner.js';
import { runMacro, runMacroBatch } from './macros/runner.js';

const program = new Command();

program
  .name('scraper')
  .description('Infinite Scrapper — record, replay, and automate browser workflows')
  .version('1.0.0');

// ─── init ──────────────────────────────────────────────────────────────────────

program
  .command('init')
  .description('Initialize project structure and config.json')
  .option('--url <url>', 'Base URL of the target app', DEFAULT_CONFIG.baseUrl)
  .action((opts: { url: string }) => {
    const dirs = ['data/pages', 'data/macros', 'sessions', 'output'];
    for (const d of dirs) {
      fs.mkdirSync(path.resolve(process.cwd(), d), { recursive: true });
    }

    const configPath = path.resolve(process.cwd(), 'config.json');
    const existing = fs.existsSync(configPath);
    const currentConfig = existing ? loadConfig() : { ...DEFAULT_CONFIG };

    // Always apply --url if it was explicitly provided (different from default)
    const urlChanged = opts.url !== DEFAULT_CONFIG.baseUrl || !existing;
    if (urlChanged) {
      currentConfig.baseUrl = opts.url;
    }

    saveConfig(currentConfig);

    if (!existing) {
      console.log(`[init] Created config.json (baseUrl: ${currentConfig.baseUrl})`);
    } else if (urlChanged) {
      console.log(`[init] Updated config.json baseUrl → ${currentConfig.baseUrl}`);
    } else {
      console.log('[init] config.json already up to date.');
    }

    syncMacrosMarkdown();
    console.log('[init] ✅ Project initialized.');
    console.log('       Run: scraper record <macro-name>');
  });

// ─── config ────────────────────────────────────────────────────────────────────

const configCmd = program.command('config').description('View or update configuration');

configCmd
  .command('show')
  .description('Print current configuration')
  .action(() => {
    const config = loadConfig();
    console.log('\nCurrent configuration (config.json):\n');
    for (const [k, v] of Object.entries(config)) {
      console.log(`  ${k.padEnd(16)} ${v}`);
    }
    console.log();
  });

configCmd
  .command('set <key> <value>')
  .description('Set a configuration value (e.g. scraper config set baseUrl https://myapp.com)')
  .action((key: string, value: string) => {
    const config = loadConfig();
    const validKeys = Object.keys(DEFAULT_CONFIG);
    if (!validKeys.includes(key)) {
      console.error(`[config] Unknown key: "${key}". Valid keys: ${validKeys.join(', ')}`);
      process.exitCode = 1;
      return;
    }
    // Coerce value type to match the original
    const original = (DEFAULT_CONFIG as unknown as Record<string, unknown>)[key];
    let coerced: unknown = value;
    if (typeof original === 'boolean') coerced = value === 'true';
    if (typeof original === 'number') coerced = parseInt(value, 10);
    (config as unknown as Record<string, unknown>)[key] = coerced;
    saveConfig(config);
    console.log(`[config] ${key} = ${coerced}`);
  });

// ─── record ────────────────────────────────────────────────────────────────────

program
  .command('record <name>')
  .description('Open the browser and record a macro by performing actions manually')
  .option('-d, --description <text>', 'Human-readable description of what the macro does')
  .option('-u, --url <url>', 'Override start URL for this recording')
  .action(async (name: string, opts: { description?: string; url?: string }) => {
    const config = loadConfig();
    await learnMacro({
      name,
      description: opts.description,
      config,
      startUrl: opts.url,
    });
  });

// ─── run ───────────────────────────────────────────────────────────────────────

program
  .command('run <name>')
  .description('Run a macro with parameter values')
  .option('-p, --param <kv>', 'Parameter as key=value (repeatable)', collect, [] as string[])
  .option('--batch <csv>', 'CSV file with one row of parameters per run')
  .option('--headed', 'Show the browser window during playback', false)
  .option('--delay <ms>', 'Delay between steps in ms', '300')
  .action(async (name: string, opts: { param: string[]; batch?: string; headed: boolean; delay: string }) => {
    const config = loadConfig();
    const stepDelay = parseInt(opts.delay, 10) || 300;

    if (opts.batch) {
      await runMacroBatch(name, config, path.resolve(process.cwd(), opts.batch), {
        headed: opts.headed,
        stepDelay,
      });
    } else {
      const params = parseParams(opts.param);
      const result = await runMacro({ name, config, params, headed: opts.headed, stepDelay });
      if (result.success && result.data && Object.keys(result.data).length > 0) {
        console.log(JSON.stringify(result.data, null, 2));
      }
      if (!result.success) process.exitCode = 1;
    }
  });

// ─── map ───────────────────────────────────────────────────────────────────────

program
  .command('map [url]')
  .description('Map all interactive elements on a page (defaults to baseUrl)')
  .option('--headed', 'Show the browser window', false)
  .action(async (url: string | undefined, opts: { headed: boolean }) => {
    const config = loadConfig();
    const targetUrl = url ?? config.baseUrl;
    const mapConfig = { ...config, headless: !opts.headed };

    const session = await launchBrowser({ config: mapConfig });
    try {
      await session.page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
      const pageMap = await mapPage(session.page, targetUrl);
      console.log(`\n[map] Page: ${pageMap.title}`);
      console.log(`[map] URL: ${pageMap.url}`);
      console.log(`[map] Elements (${pageMap.elements.length}):`);
      for (const el of pageMap.elements) {
        const label = el.label ? `"${el.label}"` : '(no label)';
        console.log(`  [${el.tag}${el.inputType ? `[${el.inputType}]` : ''}] ${label} → ${el.selector}`);
      }
    } finally {
      await session.close();
    }
  });

// ─── list ──────────────────────────────────────────────────────────────────────

program
  .command('list')
  .description('List all macros and their status')
  .action(() => {
    const macros = listMacros();
    if (macros.length === 0) {
      console.log('[list] No macros defined. Run: scraper record <name>');
      return;
    }
    console.log('\nMacros:\n');
    const maxName = Math.max(...macros.map((m) => m.name.length), 4);
    const maxDesc = Math.max(...macros.map((m) => m.description.length), 11);
    console.log(
      `${'NAME'.padEnd(maxName)}  ${'DESCRIPTION'.padEnd(maxDesc)}  STATUS          PARAMS  STEPS`,
    );
    console.log('─'.repeat(maxName + maxDesc + 40));
    for (const m of macros) {
      const status = m.status === 'implemented' ? '✅ implemented  ' : '⬜ unimplemented';
      console.log(
        `${m.name.padEnd(maxName)}  ${m.description.padEnd(maxDesc)}  ${status}  ${String(m.parameterCount).padStart(6)}  ${String(m.stepCount).padStart(5)}`,
      );
    }
    console.log();
  });

// ─── show ──────────────────────────────────────────────────────────────────────

program
  .command('show <name>')
  .description('Show the steps and parameters of a macro')
  .action((name: string) => {
    const macro = loadMacro(name);
    if (!macro) {
      console.error(`[show] Macro not found: "${name}"`);
      process.exitCode = 1;
      return;
    }
    console.log(`\nMacro: ${macro.name}`);
    console.log(`Description: ${macro.description}`);
    console.log(`Status: ${macro.steps.length > 0 ? 'implemented' : 'unimplemented'}`);
    if (macro.parameters.length > 0) {
      console.log(`\nParameters (${macro.parameters.length}):`);
      for (const p of macro.parameters) {
        console.log(`  {{${p.name}}} — "${p.label}" (${p.type})${p.example ? `, example: "${p.example}"` : ''}`);
      }
    }
    if (macro.steps.length > 0) {
      console.log(`\nSteps (${macro.steps.length}):`);
      macro.steps.forEach((step, i) => {
        let detail: string;
        switch (step.action) {
          case 'navigate':
            detail = step.url;
            break;
          case 'fill':
          case 'select':
            detail = `${step.label ?? step.selector} = ${step.value}`;
            break;
          case 'click':
          case 'check':
          case 'uncheck':
            detail = step.label ?? step.selector;
            break;
          case 'clickByText':
            detail = `"${step.text}"`;
            break;
          case 'press':
            detail = `"${step.key}" on ${step.label ?? step.selector}`;
            break;
          case 'extract':
            detail = `${step.label ?? step.selector} → ${step.resultKey}`;
            break;
          case 'extractTableRow':
            detail = `${step.tableSelector} | match:[${step.match.map((m) => `${m.column}=${m.value}`).join(', ')}] | extract:[${step.extract.map((e) => `${e.column}→${e.resultKey}`).join(', ')}]`;
            break;
          case 'clickTableRow':
            detail = `${step.tableSelector} | match:[${step.match.map((m) => `${m.column}=${m.value}`).join(', ')}]${step.clickColumn ? ` | click:${step.clickColumn}` : ' | click:row'}`;
            break;
          case 'extractTable':
            detail = `${step.tableSelector} → ${step.resultKey}[]`;
            break;
          default:
            detail = '';
        }
        console.log(`  ${i + 1}. [${step.action}] ${detail}`);
      });
    }
    console.log();
  });

// ─── session ───────────────────────────────────────────────────────────────────

const sessionCmd = program.command('session').description('Manage browser sessions');

sessionCmd
  .command('list')
  .description('List saved sessions')
  .action(() => {
    const sessions = listSessions();
    if (sessions.length === 0) {
      console.log('[session] No saved sessions.');
    } else {
      console.log('[session] Saved sessions:');
      sessions.forEach((s) => console.log(`  ${s}`));
    }
  });

sessionCmd
  .command('save [name]')
  .description('Open browser and save the session state after login')
  .action(async (name: string | undefined) => {
    const config = loadConfig();
    const sessionName = name ?? config.sessionName;
    const session = await launchBrowser({ config: { ...config, headless: false } });
    console.log(`[session] Browser open. Log in, then press ENTER here to save session "${sessionName}".`);
    await new Promise<void>((resolve) => {
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      rl.question('', () => {
        rl.close();
        resolve();
      });
    });
    await saveSession(session.context, sessionName);
    await session.close();
  });

// ─── serve ─────────────────────────────────────────────────────────────────────

program
  .command('serve')
  .description('Start the HTTP API and web dashboard')
  .option('--port <n>', 'Port to listen on', '4000')
  .action(async (opts: { port: string }) => {
    const port = parseInt(opts.port, 10) || 4000;
    // Dynamic import to keep startup fast when not serving
    const { startServer } = await import('./server/app.js');
    startServer(port);
  });

// ─── Helpers ──────────────────────────────────────────────────────────────────

function collect(value: string, previous: string[]): string[] {
  return previous.concat([value]);
}

function parseParams(pairs: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx < 0) {
      console.warn(`[cli] Ignoring malformed --param "${pair}" (expected key=value)`);
      continue;
    }
    result[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return result;
}

program.parseAsync(process.argv).catch((err) => {
  console.error('[cli] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
