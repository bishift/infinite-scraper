// ─── Config ──────────────────────────────────────────────────────────────────

export interface CacheConfig {
  /** Cache des résultats de macros actif (défaut : true) */
  enabled?: boolean;
  /** Durée de vie d'un résultat en secondes (défaut : 900) */
  ttlSeconds?: number;
  /** Macros concernées ; `*` final = préfixe (défaut : ["get-*"], macros de lecture) */
  include?: string[];
}

export interface AppConfig {
  baseUrl: string;
  headless: boolean;
  sessionName: string;
  outputDir: string;
  serverPort: number;
  cache?: CacheConfig;
  /** Navigateurs : dossier (relatif au dépôt, défaut .navigateurs) et canal (chromium, msedge, chrome). Lu par scripts/navigateurs.js. */
  navigateurs?: { dossier?: string; canal?: string };
}

// ─── Page Mapping ─────────────────────────────────────────────────────────────

export interface MappedElement {
  selector: string;
  label: string | null;
  tag: string;
  inputType: string | null;
  name: string | null;
  id: string | null;
  visible: boolean;
  interactable: boolean;
  /** Nom ou URL de l'iframe qui contient l'élément (absent pour le cadre principal). */
  cadre?: string;
}

export interface PageMap {
  url: string;
  slug: string;
  title: string;
  capturedAt: string;
  elements: MappedElement[];
}

// ─── Action Steps ─────────────────────────────────────────────────────────────

export type ActionType =
  | 'navigate'
  | 'fill'
  | 'click'
  | 'clickByText'
  | 'select'
  | 'check'
  | 'uncheck'
  | 'press'
  | 'waitForSelector'
  | 'waitForNavigation'
  | 'extract'
  | 'extractFields'
  | 'extractTableRow'
  | 'extractTable'
  | 'extractTableCell'
  | 'evaluateRows'
  | 'clickTableRow'
  | 'screenshot'
  | 'createFolder'
  | 'download'
  | 'downloadAll'
  | 'writeText'
  | 'goBack'
  | 'forEachTableRow';

export interface BaseStep {
  action: ActionType;
  description?: string;
  /** When true, a failure of this step is logged as a warning and does not abort the run */
  optional?: boolean;
  /** (RD-0597) The target as the person sees it (role and label); the CSS selector of the step stays the fallback. */
  cible?: Cible;
  /** (RD-0597) A caption said or written for this step, shown when the scenario is played. */
  caption?: string;
}

/**
 * (RD-0597) A target named by what the person sees, as Playwright codegen names it:
 *  - testid: getByTestId(nom)            - role: getByRole(role, { name: nom })
 *  - label: getByLabel(nom)              - placeholder: getByPlaceholder(nom)
 *  - text: getByText(nom)                - css: nothing better was found, the step's selector is used
 * `rang` picks one element when several share the same role and name (0-based, document order).
 */
export interface Cible {
  par: 'testid' | 'role' | 'label' | 'placeholder' | 'text' | 'css';
  role?: string;
  nom?: string;
  rang?: number;
  /** The name is only the start of a long accessible name (a card): matched as a part, not exactly. */
  partiel?: boolean;
}

/** (RD-0597) What must be true at the end of a scenario: this text is shown (in this target, when it has one). */
export interface Verification {
  sorte: 'texte' | 'adresse';
  /** The expected text (sorte texte), or the end of the expected address (sorte adresse). */
  texte: string;
  cible?: Cible;
  selector?: string;
  /** Who proposed it: the person (Expect button) or the machine (from the last page). */
  origine?: 'personne' | 'machine';
}

export interface NavigateStep extends BaseStep {
  action: 'navigate';
  url: string;
}

export interface FillStep extends BaseStep {
  action: 'fill';
  selector: string;
  label: string | null;
  value: string; // may contain {{param_name}}
  /** (RD-0597) A password field: its value was never recorded, the replay asks for it as a parameter. */
  secret?: boolean;
}

export interface ClickStep extends BaseStep {
  action: 'click';
  selector: string;
  label: string | null;
}

export interface ClickByTextStep extends BaseStep {
  action: 'clickByText';
  /** Visible text to match — used with Playwright getByText */
  text: string;
  /** Optional CSS selector to scope the search (e.g. the containing nav/ul) */
  containerSelector?: string;
}

export interface ClickTableRowStep extends BaseStep {
  action: 'clickTableRow';
  /** CSS selector that uniquely identifies the <table> element */
  tableSelector: string;
  /** One or more AND-combined criteria to locate the right row */
  match: TableRowMatchCriteria[];
  /**
   * Optional: header text of the column whose cell should be clicked.
   * If omitted, the <tr> element itself is clicked.
   */
  clickColumn?: string;
}

export interface SelectStep extends BaseStep {
  action: 'select';
  selector: string;
  label: string | null;
  value: string; // may contain {{param_name}}
}

export interface CheckStep extends BaseStep {
  action: 'check' | 'uncheck';
  selector: string;
  label: string | null;
}

export interface PressStep extends BaseStep {
  action: 'press';
  selector: string;  // element that should have focus
  label: string | null;
  key: string;       // e.g. 'Enter', 'Tab', 'Escape'
}

export interface WaitForSelectorStep extends BaseStep {
  action: 'waitForSelector';
  selector: string;
}

export interface WaitForNavigationStep extends BaseStep {
  action: 'waitForNavigation';
}

export interface ExtractStep extends BaseStep {
  action: 'extract';
  selector: string;
  label: string | null;
  resultKey: string;
}

export interface ExtractFieldSpec {
  selector: string;
  resultKey: string;
  /** What to read: element text (default), form value, or the text of its <label for> (e.g. a checked radio) */
  read?: 'text' | 'value' | 'label';
  /** When true, a missing element yields no key instead of failing the step */
  optional?: boolean;
}

/** Reads several elements' text in a single DOM round trip (one frame lookup, no per-field delay) */
export interface ExtractFieldsStep extends BaseStep {
  action: 'extractFields';
  fields: ExtractFieldSpec[];
}

export type TableRowMatchOperator = 'equals' | 'notEquals' | 'empty' | 'notEmpty' | 'contains';

export interface TableRowMatchCriteria {
  column: string;   // header text of the column used to match
  operator?: TableRowMatchOperator; // defaults to 'equals'
  value?: string;   // literal or {{param}} token — required for equals/notEquals/contains
}

export interface TableRowExtractColumn {
  column: string;   // header text of the column to extract
  resultKey: string; // snake_case key for the result
}

export interface ExtractTableRowStep extends BaseStep {
  action: 'extractTableRow';
  /** CSS selector that uniquely identifies the <table> element */
  tableSelector: string;
  /** One or more AND-combined criteria to locate the right row */
  match: TableRowMatchCriteria[];
  /** Which columns to pull from the matched row */
  extract: TableRowExtractColumn[];
}

export interface ExtractTableStep extends BaseStep {
  action: 'extractTable';
  /** CSS selector that uniquely identifies the <table> element */
  tableSelector: string;
  /** Key in the results where the array of row objects will be stored */
  resultKey: string;
}

/** Reads one cell by column header and data-row index; yields "" when the row does not exist */
export interface ExtractTableCellStep extends BaseStep {
  action: 'extractTableCell';
  tableSelector: string;
  /** Header text of the column */
  column: string;
  /** 0-based index among data rows (DataTables "no data" placeholder rows are ignored) */
  rowIndex: number;
  resultKey: string;
  /** Optional translation of the raw cell text (exact match); unmapped values are kept as is */
  valueMap?: Record<string, string>;
}

/**
 * Runs a script in the page that returns an array of row objects, merged into results[resultsKey]
 * by mergeKey (entry created when absent). Lets one page read replace one click per row when the
 * page already embeds every row's data.
 */
export interface EvaluateRowsStep extends BaseStep {
  action: 'evaluateRows';
  /** Source of a JS function taking no argument and returning Array<Record<string, string>> */
  script: string;
  resultsKey: string;
  mergeKey: string;
  /** Run in the frame containing this selector (waited for); defaults to the main frame */
  frameSelector?: string;
}

export interface ScreenshotStep extends BaseStep {
  action: 'screenshot';
  path: string;
}

export interface CreateFolderStep extends BaseStep {
  action: 'createFolder';
  /** May contain {{param}} or {{result_key}} tokens */
  path: string;
}

export interface DownloadStep extends BaseStep {
  action: 'download';
  /** Element that triggers the download when clicked */
  selector: string;
  label: string | null;
  /** Destination file path — may contain {{param}} or {{result_key}} tokens */
  destination: string;
  timeoutMs?: number;
}

export interface DownloadAllStep extends BaseStep {
  action: 'downloadAll';
  /** CSS selector matching every attachment link to download (0..N matches, searched across all frames) */
  selector: string;
  /** Destination folder — may contain {{param}} or {{result_key}} tokens. Each file keeps its own name. */
  destinationFolder: string;
  timeoutMs?: number;
}

export interface WriteTextStep extends BaseStep {
  action: 'writeText';
  /** Destination file path — may contain {{param}} or {{result_key}} tokens */
  path: string;
  /** Text content — may contain {{param}} or {{result_key}} tokens */
  content: string;
}

export interface GoBackStep extends BaseStep {
  action: 'goBack';
}

export interface ForEachTableRowStep extends BaseStep {
  action: 'forEachTableRow';
  /** CSS selector that uniquely identifies the <table> element */
  tableSelector: string;
  /** AND-combined criteria selecting eligible rows */
  match: TableRowMatchCriteria[];
  /** Column used to uniquely identify a row, to avoid reprocessing it across pages/iterations */
  dedupeColumn?: string;
  /** Column whose cell is clicked to enter the row; if omitted, the <tr> itself is clicked */
  clickColumn?: string;
  /** Cells of the iterated row copied into each per-row result (read before clicking) */
  captureColumns?: TableRowExtractColumn[];
  /** Faster, targeted sync after each row click (requires dedupeColumn): wait until the page is fully
   *  loaded, `selector`'s text equals the row's dedupeColumn value, and `requireSelectors` exist.
   *  Falls back to the network-idle wait if not met within 10 s. */
  readyWhen?: {
    selector: string;
    requireSelectors?: string[];
  };
  /** Steps executed once per matched row (nested macro body); should end with goBack */
  steps: ActionStep[];
  /** Key in the results where the array of per-row outcomes is accumulated.
   *  With dedupeColumn, an entry already present for the same value (e.g. from an earlier loop) is merged into. */
  resultsKey: string;
  pagination?: {
    nextButtonSelector: string;
    maxPages?: number;
  };
}

export type ActionStep =
  | NavigateStep
  | FillStep
  | ClickStep
  | ClickByTextStep
  | SelectStep
  | CheckStep
  | PressStep
  | WaitForSelectorStep
  | WaitForNavigationStep
  | ExtractStep
  | ExtractFieldsStep
  | ExtractTableRowStep
  | ExtractTableStep
  | ExtractTableCellStep
  | EvaluateRowsStep
  | ClickTableRowStep
  | ScreenshotStep
  | CreateFolderStep
  | DownloadStep
  | DownloadAllStep
  | WriteTextStep
  | GoBackStep
  | ForEachTableRowStep;

// ─── Macros ───────────────────────────────────────────────────────────────────

export interface MacroParameter {
  name: string;        // snake_case, e.g. "contract_id"
  label: string;       // original label, e.g. "Contract ID"
  type: 'string' | 'number' | 'date';
  example?: string;    // the literal value captured during recording
}

export interface MacroDefinition {
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  parameters: MacroParameter[];
  steps: ActionStep[];
  /** (RD-0597) A scenario is a macro attached to a page address, with what must be true at its end. */
  page?: string;
  /** (RD-0597) The name the person gave at review (the file name is its slug). */
  titre?: string;
  checks?: Verification[];
}

export type MacroStatus = 'implemented' | 'unimplemented';

export interface MacroSummary {
  name: string;
  description: string;
  status: MacroStatus;
  parameterCount: number;
  stepCount: number;
  updatedAt: string;
}

// ─── Recording ────────────────────────────────────────────────────────────────

export interface RawRecordedEvent {
  type: 'click' | 'fill' | 'select' | 'check' | 'uncheck' | 'navigate' | 'extract' | 'stop' | 'keypress' | 'clickText' | 'extractTableRow' | 'extractTable' | 'pause' | 'etat' | 'expect';
  /** (RD-0597) The target by role and label, computed in the page (cible-script.js). */
  cible?: Cible;
  /** (RD-0597) A password field: value is null. */
  secret?: boolean;
  url: string;
  tag: string;
  id: string | null;
  name: string | null;
  selector: string;
  value: string | null;
  label: string | null;
  timestamp: number;
  /** Visible text content — used for clickText events */
  text?: string;
  /** Container selector — used for clickText events */
  containerSelector?: string;
  /** Serialised table row definition — used for extractTableRow / clickTableRow events */
  tableData?: {
    /** 'extract' = read values from matched row; 'click' = click into matched row; 'extractAll' = capture whole table */
    mode: 'extract' | 'click' | 'extractAll';
    tableSelector: string;
    match: Array<{ column: string; value: string }>;
    /** Used when mode='extract' */
    extract: Array<{ column: string; resultKey: string }>;
    /** Used when mode='click': header text of the cell to click (undefined = click the <tr>) */
    clickColumn?: string;
    /** Used when mode='extractAll': key for the result array */
    resultKey?: string;
  };
}

// ─── Run Result ───────────────────────────────────────────────────────────────

export interface RunResult {
  macro: string;
  params: Record<string, string>;
  startedAt: string;
  completedAt: string;
  success: boolean;
  data: Record<string, any>;
  error?: string;
  /** Renseigné par le serveur HTTP : résultat servi depuis le cache ou non */
  cache?: { hit: boolean; storedAt?: string; expiresAt?: string; ageSeconds?: number };
}
