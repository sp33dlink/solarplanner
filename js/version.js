// Versionsnummer der laufenden App, Prüfung auf eine neuere und Neuladen am Browser-Cache vorbei.
// Beim Veröffentlichen setzt der Pages-Workflow VERSION auf den Release-Tag (Zeilenform nicht ändern).
export const VERSION = '0.3.2';

const VERSION_RE = /export const VERSION = '(\d+(?:\.\d+)*)'/;
export const parseVersion = (src) => (VERSION_RE.exec(src) || [])[1] || null;

/** Ist Version a neuer als b? ('0.10' > '0.9', '0.3' = '0.3.0') */
export function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

/** Eigene Dateien, auf die ein JS-Quelltext verweist (Importe und Worker), als absolute URLs. */
export function localRefs(src, base) {
  return [...src.matchAll(/['"](\.{1,2}\/[\w./-]+\.js)['"]/g)].map((m) => new URL(m[1], base).href);
}

/** Veröffentlichte Version, am Cache vorbei gelesen. null = nicht erreichbar. */
export async function latestVersion() {
  try {
    const r = await fetch(new URL('./version.js', import.meta.url), { cache: 'no-store' });
    return r.ok ? parseVersion(await r.text()) : null;
  } catch (e) { return null; }
}

/**
 * Lädt Seite, CSS und alle eigenen Module frisch vom Server in den Browser-Cache (cache: 'reload').
 * Ein einfaches Neuladen reicht nicht: Module und Worker kämen bis zu 10 Minuten lang aus dem Cache,
 * auch gemischt alt/neu. Wirft bei Netz- oder Serverfehler, dann nicht neu laden.
 */
export async function refreshCache() {
  const page = location.href.split(/[?#]/)[0];
  const seen = new Set();
  const load = async (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    const r = await fetch(url, { cache: 'reload' });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const text = await r.text();
    if (url.endsWith('.js')) await Promise.all(localRefs(text, url).map(load));
  };
  const css = [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href).filter((h) => h.startsWith(location.origin));
  await Promise.all([page, ...css, new URL('./main.js', import.meta.url).href].map(load));
  return seen.size;
}
