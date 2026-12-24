/* Il caso dei test, ripetibile.
 *
 * I test del ring e della slitta sono simulazioni che pescano da Math.random: con
 * numeri sempre diversi cadevano a turno per sfortuna, e un rosso in CI non diceva
 * più niente (24/12/2026: lo stesso commit verde su un ramo e rosso su `main`; con
 * semi diversi ne cadevano da zero a quattro per giro, quasi mai gli stessi).
 *
 * Qui ogni test riceve la sua sequenza, ricavata dal nome del test e dal seme: lo
 * stesso codice dà sempre lo stesso esito, in locale come in CI, e aggiungere un
 * test non sposta la fortuna degli altri. Chi cade si riprova con altri due semi:
 * un errore vero cade con tutti e tre, la sfortuna no. Una prova fallita resta
 * scritta come nota del test («seme 1: …»).
 *
 * Uso: `const test = require("./caso.cjs");` al posto di `node:test`.
 * Per dare la caccia ai casi rari: `SEME=7 PROVE=1 node --test tests/ring.test.cjs`.
 */
"use strict";

const base = require("node:test");

const SEME = Number(process.env.SEME) || 1;
const PROVE = Math.max(1, Number(process.env.PROVE) || 3);

function sequenza(testo) {
  let a = 2166136261;
  for (let i = 0; i < testo.length; i++) a = Math.imul(a ^ testo.charCodeAt(i), 16777619);
  return () => { // mulberry32
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

module.exports = function test(nome, fn) {
  return base(nome, async (t) => {
    const vero = Math.random;
    try {
      for (let i = 0; i < PROVE; i++) {
        Math.random = sequenza((SEME + i) + "|" + nome);
        try { return await fn(t); } catch (errore) {
          t.diagnostic("seme " + (SEME + i) + ": " + String(errore && errore.message).split("\n")[0]);
          if (i === PROVE - 1) throw errore;
        }
      }
    } finally { Math.random = vero; }
  });
};
module.exports.sequenza = sequenza;
