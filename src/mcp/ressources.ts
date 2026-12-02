// Le fichier original d'une image ou d'une ressource (lot 5, E7) : agent_save_resource. Une capture d'écran n'est
// jamais le fichier d'origine ; ici on enregistre les octets que le serveur a envoyés, et l'on dit comment on les a eus.
// Pour chaque URL candidate, quatre moyens dans l'ordre :
//   1. la réponse déjà reçue par le navigateur, gardée par un enregistreur branché dès l'ouverture ;
//   2. context.request.get avec les cookies du contexte, le Referer de la page et le User-Agent du navigateur ;
//   3. fetch() exécuté dans la page (vraie pile réseau de Chromium ; soumis à CORS) ;
//   4. ouverture dans un onglet d'arrière-plan avec un en-tête Accept d'image, puis fermeture de l'onglet.
// Le type se contrôle par les premiers octets ; un corps HTML (une visionneuse au lieu de l'image) est refusé.
// Le résultat liste TOUS les essais et ce que chacun a donné (cinquième règle d'or).
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import type { BrowserContext, Page, Response } from 'playwright';
import { ErreurOutil } from './erreurs.js';

interface Gardee { url: string; corps: Buffer; type: string; statut: number }

/**
 * L'enregistreur de réponses : garde en mémoire les derniers corps de ressources de type image (et média), bornés par
 * un nombre d'entrées et un total d'octets ; la plus ancienne est évincée À L'ARRIVÉE d'une nouvelle (un événement,
 * jamais un délai).
 */
export class EnregistreurReponses {
  private gardees = new Map<string, Gardee>();
  private total = 0;
  constructor(private maxEntrees = 200, private maxOctets = 64 * 1024 * 1024) {}

  branche(context: BrowserContext): void {
    context.on('response', (r) => { void this.recoit(r); });
  }

  private async recoit(r: Response): Promise<void> {
    const type = r.request().resourceType();
    if (type !== 'image' && type !== 'media') return;
    if (r.status() < 200 || r.status() >= 300) return;
    let corps: Buffer;
    try { corps = await r.body(); } catch { return; }
    if (corps.length > this.maxOctets / 4) return;
    const url = r.url();
    const ancienne = this.gardees.get(url);
    if (ancienne) { this.total -= ancienne.corps.length; this.gardees.delete(url); }
    this.gardees.set(url, { url, corps, type: r.headers()['content-type'] || '', statut: r.status() });
    this.total += corps.length;
    while (this.gardees.size > this.maxEntrees || this.total > this.maxOctets) {
      const [cle, plusAncienne] = this.gardees.entries().next().value as [string, Gardee];
      this.gardees.delete(cle);
      this.total -= plusAncienne.corps.length;
    }
  }

  trouve(url: string): Gardee | undefined {
    return this.gardees.get(url);
  }
}

/** Le type d'un fichier d'après ses premiers octets ; null s'il n'est pas reconnu ; « html » pour une page. */
export function typeParOctets(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 6 && /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length >= 12 && b.subarray(4, 8).toString('latin1') === 'ftyp' && /avi[fs]/.test(b.subarray(8, 12).toString('latin1'))) return 'image/avif';
  const debut = b.subarray(0, 512).toString('utf8').replace(/^﻿/, '').trimStart().toLowerCase();
  if (debut.startsWith('<svg') || (debut.startsWith('<?xml') && debut.includes('<svg'))) return 'image/svg+xml';
  if (debut.startsWith('<!doctype html') || debut.startsWith('<html') || debut.startsWith('<head') || debut.startsWith('<body')) return 'html';
  return null;
}

export interface Essai { url: string; moyen: string; resultat: string }

export interface ResultatRessource {
  chemin: string;
  url: string;
  moyen: string;
  statut: number | null;
  type: string;
  taille: number;
  sha256: string;
  essais: Essai[];
  corps: Buffer;
}

/** Les URL candidates d'un élément : lien vers un fichier, currentSrc, plus grande entrée de srcset et des sources, src. */
export async function candidatsDeLElement(page: Page, locator: import('playwright').Locator): Promise<string[]> {
  return locator.evaluate((el: Element) => {
    const out: string[] = [];
    const abs = (u: string | null | undefined) => { try { return u ? new URL(u, document.baseURI).href : null; } catch { return null; } };
    const plusGrande = (srcset: string | null) => {
      if (!srcset) return null;
      const entrees = srcset.split(',').map((s) => s.trim().split(/\s+/)).filter((p) => p[0]).map(([u, d]) => ({ u, n: d ? parseFloat(d) : 1 }));
      entrees.sort((a, b) => b.n - a.n);
      return entrees[0] ? entrees[0].u : null;
    };
    const lien = el.closest('a');
    const href = lien ? abs(lien.getAttribute('href')) : null;
    if (href && /\.(jpe?g|png|gif|webp|avif|svg|bmp|mp4|webm|pdf)(\?|#|$)/i.test(href)) out.push(href);
    const img = el.tagName === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img');
    if (img) {
      const pic = img.closest('picture');
      if (pic) Array.from(pic.querySelectorAll('source')).forEach((s) => { const u = abs(plusGrande(s.getAttribute('srcset'))); if (u) out.push(u); });
      const g = abs(plusGrande(img.getAttribute('srcset')));
      if (g) out.push(g);
      if (img.currentSrc) out.push(img.currentSrc);
      const s = abs(img.getAttribute('src'));
      if (s) out.push(s);
    }
    const media = el.tagName === 'VIDEO' || el.tagName === 'AUDIO' ? (el as HTMLMediaElement) : null;
    if (media && media.currentSrc) out.push(media.currentSrc);
    return Array.from(new Set(out.filter(Boolean)));
  });
}

function nomDeFichier(url: string, type: string): string {
  let nom = 'ressource';
  try { nom = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || 'ressource'); } catch { /* garde le défaut */ }
  nom = nom.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120);
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/avif': '.avif', 'image/svg+xml': '.svg' }[type];
  if (ext && !path.extname(nom)) nom += ext;
  return nom;
}

/** Essaie les moyens dans l'ordre pour chaque candidat ; rend le premier corps accepté, ou une erreur qui liste tout. */
export async function recupere(page: Page, enregistreur: EnregistreurReponses, candidats: string[], destination: string | undefined, accepteTout: boolean): Promise<ResultatRessource> {
  const essais: Essai[] = [];
  const context = page.context();
  const ua = await page.evaluate(() => navigator.userAgent).catch(() => undefined);
  const referer = page.url();
  const accepte = (corps: Buffer): { ok: boolean; type: string | null; raison?: string } => {
    const t = typeParOctets(corps);
    if (t === 'html') return { ok: false, type: t, raison: 'corps HTML (une page, pas le fichier) : refusé' };
    if (!t && !accepteTout) return { ok: false, type: t, raison: 'type non reconnu par ses premiers octets : refusé (anyType: true pour l\'accepter)' };
    return { ok: true, type: t };
  };

  for (const url of candidats) {
    const moyens: [string, () => Promise<{ corps: Buffer; statut: number | null } | string>][] = [
      ['reponse_enregistree', async () => { const g = enregistreur.trouve(url); return g ? { corps: g.corps, statut: g.statut } : 'aucune réponse gardée pour cette URL'; }],
      ['requete_avec_cookies', async () => {
        const r = await context.request.get(url, { headers: { ...(ua ? { 'user-agent': ua } : {}), referer, accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' }, timeout: 20000, failOnStatusCode: false });
        if (!r.ok()) return `statut HTTP ${r.status()}`;
        return { corps: await r.body(), statut: r.status() };
      }],
      ['fetch_dans_la_page', async () => {
        const r = await page.evaluate(async (u) => {
          try {
            const rep = await fetch(u, { credentials: 'include' });
            if (!rep.ok) return { erreur: `statut HTTP ${rep.status}` };
            const tampon = new Uint8Array(await rep.arrayBuffer());
            let s = '';
            for (let i = 0; i < tampon.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(tampon.subarray(i, i + 0x8000)));
            return { b64: btoa(s), statut: rep.status };
          } catch (e) { return { erreur: String(e) }; }
        }, url);
        if ('erreur' in r) return `fetch refusé : ${r.erreur}`;
        return { corps: Buffer.from(r.b64 as string, 'base64'), statut: r.statut as number };
      }],
      ['onglet_arriere_plan', async () => {
        const onglet = await context.newPage();
        try {
          await onglet.route('**/*', (route) => route.continue({ headers: { ...route.request().headers(), accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', referer } }));
          const r = await onglet.goto(url, { timeout: 20000 });
          if (!r) return 'aucune réponse';
          if (!r.ok()) return `statut HTTP ${r.status()}`;
          return { corps: await r.body(), statut: r.status() };
        } finally {
          await onglet.close().catch(() => undefined);
        }
      }],
    ];
    for (const [moyen, essaie] of moyens) {
      let obtenu: { corps: Buffer; statut: number | null } | string;
      try { obtenu = await essaie(); } catch (e) { obtenu = `erreur : ${(e as Error).message.split('\n')[0]}`; }
      if (typeof obtenu === 'string') { essais.push({ url, moyen, resultat: obtenu }); continue; }
      const verdict = accepte(obtenu.corps);
      if (!verdict.ok) { essais.push({ url, moyen, resultat: verdict.raison! }); continue; }
      essais.push({ url, moyen, resultat: `réussi : ${obtenu.corps.length} octets` });
      const type = verdict.type ?? 'application/octet-stream';
      const chemin = path.resolve(destination || path.join('output', 'ressources', nomDeFichier(url, type)));
      fs.mkdirSync(path.dirname(chemin), { recursive: true });
      fs.writeFileSync(chemin, obtenu.corps);
      return {
        chemin, url, moyen, statut: obtenu.statut, type, taille: obtenu.corps.length,
        sha256: createHash('sha256').update(obtenu.corps).digest('hex'), essais, corps: obtenu.corps,
      };
    }
  }
  throw new ErreurOutil(`Aucun moyen n'a rendu le fichier (${candidats.length} URL candidate(s)).`, { essais });
}
