// Schnell umschaltbare Darstellungsoptionen.
// Zurückdrehen: Wert hier auf false setzen – oder ohne Codeänderung per URL testen:
//   http://localhost:8080/?farben=sommerrot → umgedrehte Monatsfarben (Sommer Rot, Winter Gelb; v7, verworfen)
const q = (() => {
  try { return new URLSearchParams(globalThis.location ? globalThis.location.search : ''); } catch (_) { return new URLSearchParams(''); }
})();

export const CONFIG = {
  // false (Standard): Sommer = Gelb, Winter = Dunkelrot
  // true: Sommer = Rot, Winter = Gelb (v7 – war verwirrend, nur noch per URL)
  summerRed: q.get('farben') === 'sommerrot',
};
