// Les obstacles (lot 5, E8) : CAPTCHA, page de défi anti-robots, bannière de cookies, page de connexion, ou
// obstacle inconnu. Le serveur ne franchit JAMAIS un CAPTCHA : il le détecte, le signale dans le résultat de l'outil
// qui l'a rencontré, et la barre invite l'humain à le résoudre. Il suit le réseau reseaux/obstacle.json.
//  - releve(page) collecte dans la page ce qu'il faut pour juger (cadres, titre, statut HTTP, marqueurs, extrait).
//  - classe(releve) est une fonction PURE qui rend l'obstacle ou null. La liste des fournisseurs sert à NOMMER, jamais
//    à admettre : un statut 403 ou 429 sans marqueur connu rend « inconnu » avec l'extrait (cinquième règle d'or).
import type { Page } from 'playwright';

export type SorteObstacle = 'captcha' | 'defi' | 'cookies' | 'connexion' | 'inconnu';

export interface Obstacle {
  sorte: SorteObstacle;
  fournisseur: string | null;
  indice: string;
  url: string;
  /** Pour une bannière de cookies : le sélecteur du bouton de refus, que l'agent choisit d'utiliser. */
  refus?: string | null;
  extrait?: string;
}

export interface Releve {
  url: string;
  titre: string;
  statut: number | null;
  cadres: string[];
  /** Sélecteurs de marqueurs présents dans le cadre principal. */
  marqueurs: string[];
  /** Début du texte visible de la page. */
  extrait: string;
  /** Bannière de cookies : fournisseur reconnu et sélecteur d'un bouton de refus. */
  cookies?: { fournisseur: string | null; refus: string | null } | null;
  /** Un champ mot de passe visible. */
  motDePasse?: boolean;
}

/** Les cadres de fournisseurs de CAPTCHA : servent à nommer, et à refuser toute action dedans (trouve). */
export const CADRES_CAPTCHA: [RegExp, string][] = [
  [/google\.com\/recaptcha|recaptcha\.net|gstatic\.com\/recaptcha/i, 'reCAPTCHA'],
  [/hcaptcha\.com/i, 'hCaptcha'],
  [/challenges\.cloudflare\.com/i, 'Cloudflare Turnstile'],
  [/captcha-delivery\.com/i, 'DataDome'],
  [/arkoselabs\.com|funcaptcha\.com/i, 'Arkose Labs'],
  [/geo\.captcha-delivery|perimeterx|px-cloud\.net|px-captcha/i, 'PerimeterX'],
];

/** Le cadre d'ancrage d'un reCAPTCHA invisible (aucun défi tant que son cadre bframe n'est pas là). */
const CAPTCHA_INVISIBLE = /recaptcha\/(enterprise\/)?anchor\?[^#]*\bsize=invisible\b/i;

/** Les marqueurs de CAPTCHA dans la page, avec leur fournisseur. */
export const MARQUEURS_CAPTCHA: [string, string][] = [
  ['.g-recaptcha', 'reCAPTCHA'],
  ['iframe[src*="recaptcha"]:not([src*="size=invisible"])', 'reCAPTCHA'],
  ['.h-captcha', 'hCaptcha'],
  ['iframe[src*="hcaptcha"]', 'hCaptcha'],
  ['.cf-turnstile', 'Cloudflare Turnstile'],
  ['iframe[src*="challenges.cloudflare.com"]', 'Cloudflare Turnstile'],
  ['#px-captcha', 'PerimeterX'],
  ['iframe[src*="captcha-delivery.com"]', 'DataDome'],
  ['iframe[src*="arkoselabs"]', 'Arkose Labs'],
];

const MARQUEURS_COOKIES: [string, string][] = [
  ['#onetrust-banner-sdk', 'OneTrust'],
  ['#didomi-host', 'Didomi'],
  ['#qc-cmp2-container', 'Quantcast'],
  ['#CybotCookiebotDialog', 'Cookiebot'],
  ['#truste-consent-track', 'TrustArc'],
];

const REFUS_COOKIES: [string, string][] = [
  ['OneTrust', '#onetrust-reject-all-handler'],
  ['Didomi', '#didomi-notice-disagree-button'],
  ['Quantcast', '.qc-cmp2-summary-buttons button[mode="secondary"]'],
  ['Cookiebot', '#CybotCookiebotDialogBodyButtonDecline'],
  ['TrustArc', '#truste-consent-required'],
];

const TITRES_DEFI = /just a moment|un instant|attention required|vérification de votre navigateur|checking your browser|verify you are human|access denied/i;
const TEXTES_CAPTCHA = /prove your humanity|vérifiez que vous êtes (un )?humain|are you a robot|i'?m not a robot|je ne suis pas un robot|confirm you are human|complete the security check/i;

/** Classe un relevé. Fonction pure : aucune lecture de la page, aucune date. */
export function classe(r: Releve): Obstacle | null {
  const base = { url: r.url };
  for (const u of r.cadres) {
    // Le cadre d'ancrage d'un reCAPTCHA invisible veille sur des pages ordinaires sans rien demander à l'humain : ce
    // n'est pas un obstacle. Quand il pose un défi, son cadre « bframe » paraît, et c'est lui qui est nommé.
    if (CAPTCHA_INVISIBLE.test(u)) continue;
    for (const [re, nom] of CADRES_CAPTCHA) if (re.test(u)) return { ...base, sorte: 'captcha', fournisseur: nom, indice: `cadre ${u}` };
  }
  for (const m of r.marqueurs) {
    const connu = MARQUEURS_CAPTCHA.find(([sel]) => sel === m);
    if (connu) return { ...base, sorte: 'captcha', fournisseur: connu[1], indice: `marqueur ${m}` };
  }
  if (TEXTES_CAPTCHA.test(r.extrait) || TEXTES_CAPTCHA.test(r.titre)) {
    return { ...base, sorte: 'captcha', fournisseur: null, indice: 'texte de défi humain', extrait: r.extrait.slice(0, 300) };
  }
  if (TITRES_DEFI.test(r.titre)) {
    return { ...base, sorte: 'defi', fournisseur: /just a moment|attention required|checking your browser/i.test(r.titre) ? 'Cloudflare' : null, indice: `titre « ${r.titre} »`, extrait: r.extrait.slice(0, 300) };
  }
  if (r.statut === 403 || r.statut === 429) {
    return { ...base, sorte: 'inconnu', fournisseur: null, indice: `statut HTTP ${r.statut} sans marqueur connu`, extrait: r.extrait.slice(0, 300) };
  }
  if (r.cookies) return { ...base, sorte: 'cookies', fournisseur: r.cookies.fournisseur, indice: 'bannière de consentement', refus: r.cookies.refus };
  if (r.motDePasse) return { ...base, sorte: 'connexion', fournisseur: null, indice: 'champ de mot de passe visible : connexion attendue' };
  return null;
}

/** Collecte le relevé de la page pilotée. `statut` : le statut HTTP du document principal, gardé par la session. */
export async function releve(page: Page, statut: number | null): Promise<Releve> {
  const marqueursConnus = [...MARQUEURS_CAPTCHA.map(([s]) => s), ...MARQUEURS_COOKIES.map(([s]) => s)];
  const dansLaPage = await page.evaluate(({ marqueursConnus, cookies, refus }) => {
    const visible = (el: Element | null) => !!el && !!((el as HTMLElement).offsetWidth || (el as HTMLElement).offsetHeight || el.getClientRects().length);
    const presents = marqueursConnus.filter((s) => { try { return !!document.querySelector(s); } catch { return false; } });
    let banniere: { fournisseur: string | null; refus: string | null } | null = null;
    for (const [sel, nom] of cookies) if (visible(document.querySelector(sel))) { banniere = { fournisseur: nom, refus: (refus.find(([n]) => n === nom) || [null, null])[1] }; break; }
    if (banniere && banniere.refus && !document.querySelector(banniere.refus)) banniere.refus = null;
    if (!banniere) {
      // un bouton dont le texte dit « refuser » ou « reject », dans un conteneur qui parle de cookies
      const boutons = Array.from(document.querySelectorAll('button, [role="button"], a')).filter((b) => visible(b) && /^(tout )?refuser|reject( all)?|decline|continuer sans accepter/i.test((b.textContent || '').trim()));
      const b = boutons.find((x) => /cookie|consent/i.test((x.closest('[id], [class]')?.textContent || '').slice(0, 2000)));
      if (b) banniere = { fournisseur: null, refus: b.id ? '#' + CSS.escape(b.id) : `text=${(b.textContent || '').trim()}` };
    }
    const mdp = Array.from(document.querySelectorAll('input[type="password"]')).some(visible);
    return { presents, banniere, mdp, extrait: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 1000) };
  }, { marqueursConnus, cookies: MARQUEURS_COOKIES, refus: REFUS_COOKIES }).catch(() => ({ presents: [] as string[], banniere: null, mdp: false, extrait: '' }));
  return {
    url: page.url(),
    titre: await page.title().catch(() => ''),
    statut,
    cadres: page.frames().filter((f) => f !== page.mainFrame()).map((f) => f.url()),
    marqueurs: dansLaPage.presents,
    extrait: dansLaPage.extrait,
    cookies: dansLaPage.banniere,
    motDePasse: dansLaPage.mdp,
  };
}
