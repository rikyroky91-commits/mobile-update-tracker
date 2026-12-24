/* I due lottatori della home (static/ring.js) senza browser.
 *
 * Si carica lo script in una sandbox con un DOM finto — una finestra di
 * 1200×800, la striscia dell'ultim'ora come pavimento, qualche «tasto»
 * come elemento solido della pagina, un puntatore che si muove a comando
 * — e si fa girare la fisica per qualche minuto simulato.
 *
 * Quello che si difende:
 *   - i lottatori restano dentro la finestra e non esplodono (coordinate
 *     NaN: il guasto tipico di queste simulazioni);
 *   - è una lotta vera: qualcuno va K.O.;
 *   - si prendono col puntatore, si portano in giro e si lanciano;
 *   - gli elementi della pagina reggono chi ci atterra sopra;
 *   - per raggiungere l'avversario ci si arrampica;
 *   - chi ha chiesto meno movimento non ha né animazione né presa;
 *   - a scheda nascosta il ciclo si ferma.
 */
"use strict";

const test = require("./caso.cjs");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SORGENTE = fs.readFileSync(path.join(__dirname, "..", "web", "static", "ring.js"), "utf8");

function riquadro(l, t, r, b) {
  return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
}

// (`nuovo`: un giocatore che non ha mai giocato, con la prima corsa guidata e le schede dei nemici nuovi. Di serie no:
// i test della corsa vogliono l'orda subito, senza schede che fermano il gioco. Vedi «LA PRIMA CORSA GUIDATA».)
const GIA_VISTI = JSON.stringify({ lento: 1, svelto: 1, corvo: 1, striscia: 1, botto: 1, dragoFuoco: 1, gonfio: 1, saltatore: 1, dragoFulmine: 1, corazzato: 1, gelido: 1,
  grosso: 1, dragoVeleno: 1, sputatore: 1, rabbioso: 1, bruto: 1, saiba: 1, capo: 1, doro: 1, letale: 1, motosega: 1 });
function ambiente({ ridotto = false, larghezza = 1200, altezza = 800, solidi = [], campo = null, memoria = {}, estensione = false, premio = null, pannello = false, audio = null, arena = null, globali = {}, nuovo = false, lotte = null } = {}) {
  if (!nuovo) { if (!("mut-ring-guida" in memoria)) memoria["mut-ring-guida"] = "fatta"; if (!("mut-ring-presentati" in memoria)) memoria["mut-ring-presentati"] = GIA_VISTI; }
  const richieste = [];
  const ascoltatori = {};
  const contesto2d = new Proxy({}, {
    get(obj, nome) {
      if (nome in obj) return obj[nome];
      // Come un canvas vero, una sfumatura con un colore che non è un colore ferma il disegno
      // (10/10/2026: «rgb(NaN,NaN,56)» da un colore mescolato due volte bloccava tutto il ring).
      if (nome === "createRadialGradient" || nome === "createLinearGradient") {
        return () => ({ addColorStop(k, colore) { if (typeof colore !== "string" || /NaN|undefined/.test(colore)) throw new Error("addColorStop(" + k + ", " + colore + "): un canvas vero qui si ferma"); } });
      }
      // Un canvas vero rifiuta un arco col raggio negativo (o che non è un numero) e l'eccezione
      // ferma il disegno di tutta la pagina: qui deve succedere lo stesso, sennò non ce ne accorgiamo.
      if (nome === "arc") return (x, y, r) => { if (!(r >= 0) || !Number.isFinite(x + y + r)) throw new Error("arc(" + x + ", " + y + ", " + r + "): un canvas vero qui si ferma"); };
      if (nome === "ellipse") return (x, y, rx, ry) => { if (!(rx >= 0) || !(ry >= 0) || !Number.isFinite(x + y + rx + ry)) throw new Error("ellipse(" + [x, y, rx, ry].join(", ") + "): un canvas vero qui si ferma"); };
      return () => {};
    },
    set(obj, nome, valore) { obj[nome] = valore; return true; },
  });
  const tela = { clientWidth: larghezza, clientHeight: altezza, width: 0, height: 0, style: {},
                 getContext: () => contesto2d };
  // `data-lotte="a-richiesta"` sul canvas, come nella home di M.U.T. (02/11/2026).
  if (lotte) tela.getAttribute = (k) => (k === "data-lotte" ? lotte : null);
  const pavimento = altezza - 44;
  const barra = { getBoundingClientRect: () => riquadro(0, pavimento, larghezza, altezza) };
  const elementi = solidi.map(([l, t, r, b]) => ({
    getBoundingClientRect: () => riquadro(l, t, r, b), closest: () => null,
  }));
  const classi = new Set();
  // Il pannello del ring, ridotto ai tasti della corsa: basta a far girare il codice che li collega
  // mentre lo script si avvia (lì il 09/10/2026 si leggeva lo stato della corsa prima che esistesse).
  const tastoPannello = (attr) => ({ attr, hidden: false, ascolta: {}, addEventListener(t, fn) { this.ascolta[t] = fn; }, setAttribute() {}, getAttribute: () => null });
  const tastiPannello = { "[data-corsa]": [tastoPannello("data-corsa")], "[data-classifica]": [tastoPannello("data-classifica")], "[data-audio]": [tastoPannello("data-audio")],
                          "[data-libero]": [tastoPannello("data-libero")], "[data-solo-libero]": [tastoPannello("data-solo-libero"), tastoPannello("data-solo-libero")] };
  const tastoOpzioni = { hidden: true, addEventListener() {}, setAttribute() {}, focus() {} };
  const finto = pannello ? { hidden: true, querySelectorAll: (sel) => tastiPannello[sel] || [], querySelector: () => null, setAttribute() {}, addEventListener() {},
                             classList: { contains: () => false, add() {}, remove() {}, toggle() {} } } : null;
  const tasto = { hidden: true, attr: {}, title: "", ascolta: {},
    addEventListener(t, fn) { this.ascolta[t] = fn; }, setAttribute(k, v) { this.attr[k] = v; } };
  const documento = {
    hidden: false,
    documentElement: { classList: { add: (c) => classi.add(c), remove: (c) => classi.delete(c) } },
    fonts: null,
    body: { querySelectorAll: () => elementi },
    querySelector(sel) {
      // Nell'estensione i pezzi del ring non stanno nella pagina.
      if (!estensione) {
        if (sel === "[data-ring]") return tela;
        if (sel === ".ultimora-barra") return barra;
        if (sel === "[data-gioca]") return tasto;
        if (sel === "[data-pannello]") return finto;
        if (sel === "[data-opzioni]" && finto) return tastoOpzioni;
      }
      if (sel === ".ricerca-grande input" && campo) return { getBoundingClientRect: () => riquadro(...campo) };
      return null;
    },
    addEventListener(tipo, fn) { (ascoltatori["doc:" + tipo] = ascoltatori["doc:" + tipo] || []).push(fn); },
  };
  const finestra = {
    devicePixelRatio: 1, innerWidth: larghezza, innerHeight: altezza, scrollY: 0,
    matchMedia: () => ({ matches: ridotto }),
    localStorage: { getItem: (k) => (k in memoria ? memoria[k] : null), setItem: (k, v) => { memoria[k] = String(v); } },
    addEventListener(tipo, fn) { (ascoltatori[tipo] = ascoltatori[tipo] || []).push(fn); },
  };
  if (estensione) {
    // Come fa `estensione/pacchetto/prepara.js`: i pezzi in una radice a parte
    // (senza striscia: il pavimento è il fondo della finestra) e una memoria propria.
    finestra.__ringRadice = { host: {}, querySelector: (sel) => (sel === "[data-ring]" ? tela : sel === "[data-gioca]" ? tasto : null) };
    finestra.__ringDeposito = finestra.localStorage;
    finestra.localStorage = { getItem() { throw new Error("il ring dell'estensione non deve usare localStorage"); }, setItem() { throw new Error("no"); } };
  }
  if (premio) finestra.__ringPremium = premio;
  if (arena) finestra.__ringArena = arena;
  Object.assign(finestra, globali);
  if (audio) finestra.AudioContext = audio;
  const sandbox = {
    window: finestra, document: documento, Math, Date, Object, JSON, String, Number,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    requestAnimationFrame: (fn) => { richieste.push(fn); return richieste.length; },
    setInterval: () => 0, setTimeout: () => 0, clearTimeout: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(SORGENTE, sandbox);
  let adesso = 0;
  const lancia = (tipo, evento) => {
    for (const fn of ascoltatori[tipo] || []) fn(evento);
  };
  const evento = (x, y, extra = {}) => Object.assign({
    clientX: x, clientY: y, button: 0, pointerType: "mouse",
    preventDefault() { this.bloccato = true; }, stopPropagation() {},
  }, extra);
  const amb = {
    finestra, documento, richieste, ascoltatori, classi, pavimento,
    tela, tasto, memoria, tastiPannello,
    stato: () => finestra.__ring.stato(),
    lottatore: (tipo) => finestra.__ring.stato().lottatori.find((f) => f.tipo === tipo),
    // Fa girare N fotogrammi da ~16,7 ms, come farebbe il browser.
    avanza(fotogrammi, ognuno) {
      for (let i = 0; i < fotogrammi; i++) {
        const fn = richieste.shift();
        if (!fn) return i;
        adesso += 1000 / 60;
        fn(adesso);
        if (ognuno && ognuno(amb.stato()) === false) return i;
      }
      return fotogrammi;
    },
    premi: (x, y) => { const e = evento(x, y); lancia("pointerdown", e); return e; },
    muovi: (x, y) => lancia("pointermove", evento(x, y)),
    rilascia: (x, y) => lancia("pointerup", evento(x, y)),
    // Prende un lottatore per il busto e lo porta in (x, y), un po' alla volta.
    porta(tipo, x, y, passi = 30) {
      const f = amb.lottatore(tipo);
      const da = { x: f.bacino.x, y: f.bacino.y - 8 };
      const e = amb.premi(da.x, da.y);
      for (let i = 1; i <= passi; i++) {
        amb.muovi(da.x + (x - da.x) * i / passi, da.y + (y - da.y) * i / passi);
        amb.avanza(2);
      }
      return e;
    },
  };
  return amb;
}

function dentro(amb) {
  const s = amb.stato();
  for (const f of s.lottatori) {
    for (const punto of [f.testa, f.bacino]) {
      assert.ok(Number.isFinite(punto.x) && Number.isFinite(punto.y), "coordinate non finite");
      assert.ok(punto.y <= s.pavimento + 0.01, "sotto il pavimento");
      // Un'eccezione sola, voluta: nel colpo finale «in orbita» chi lo prende esce dall'alto per un secondo.
      assert.ok((punto.y >= 0 || f.fatVola) && punto.x >= 0 && punto.x <= s.larghezza, "fuori dalla finestra");
    }
  }
}

test("i lottatori restano dentro la finestra e non esplodono", () => {
  const amb = ambiente({ solidi: [[300, 600, 700, 630], [900, 690, 1100, 720]] });
  for (let blocco = 0; blocco < 60; blocco++) { amb.avanza(60); dentro(amb); }
});

test("in piedi la testa sta sopra il bacino", () => {
  const amb = ambiente();
  amb.avanza(90);
  for (const f of amb.stato().lottatori) {
    if (!f.ko) assert.ok(f.testa.y < f.bacino.y, f.tipo + " a testa in giù da sveglio");
  }
});

test("è una lotta vera: prima o poi qualcuno va K.O.", () => {
  const amb = ambiente();
  let ko = false;
  for (let blocco = 0; blocco < 240 && !ko; blocco++) {
    amb.avanza(60);
    const p = amb.stato().punteggio;
    ko = p.robot + p.mela > 0;
  }
  assert.ok(ko, "in quattro minuti nessuno è andato al tappeto");
});

test("si prende col puntatore e si porta dove si vuole", () => {
  const amb = ambiente();
  amb.avanza(30);
  const e = amb.porta("mela", 200, 150);
  assert.ok(e.bloccato, "la presa non ha trattenuto il gesto");
  assert.ok(amb.classi.has("ring-trascina"), "il cursore non dice che si sta trascinando");
  const mela = amb.lottatore("mela");
  assert.ok(mela.preso);
  assert.ok(Math.abs(mela.bacino.x - 200) < 40 && mela.bacino.y < 220,
    "la mela non ha seguito il puntatore: " + JSON.stringify(mela.bacino));
  amb.rilascia(200, 150);
  assert.ok(!amb.classi.has("ring-trascina"));
  amb.avanza(240);
  dentro(amb);
  assert.ok(amb.lottatore("mela").bacino.y > 600, "lasciata in aria, la mela non è caduta");
});

test("un clic lontano dai lottatori non viene trattenuto", () => {
  const amb = ambiente();
  amb.avanza(30);
  const e = amb.premi(50, 50);
  assert.ok(!e.bloccato, "un clic sulla pagina è stato rubato dal ring");
});

test("si lancia: la velocità del gesto diventa la velocità del volo", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.porta("robot", 300, 400, 10);
  // Uno strattone veloce verso destra, poi si lascia.
  for (const x of [360, 440, 520]) { amb.muovi(x, 380); amb.avanza(1); }
  amb.rilascia(520, 380);
  const prima = amb.lottatore("robot").bacino.x;
  amb.avanza(12);
  assert.ok(amb.lottatore("robot").bacino.x - prima > 40, "il lancio non ha portato velocità");
  amb.avanza(400);
  dentro(amb);
});

test("un elemento della pagina regge chi ci atterra sopra", () => {
  const amb = ambiente({ solidi: [[450, 400, 950, 430]] });
  amb.avanza(30);
  amb.porta("mela", 700, 300);
  amb.rilascia(700, 300);
  let sopra = false;
  amb.avanza(240, (s) => {
    const m = s.lottatori.find((f) => f.tipo === "mela");
    if (m.sopraUnElemento && Math.abs(m.base - 400) < 1) { sopra = true; return false; }
  });
  assert.ok(sopra, "la mela è passata attraverso l'elemento");
  const m = amb.lottatore("mela");
  assert.ok(m.bacino.y < 400, "il corpo è dentro l'elemento");
});

test("per raggiungere l'avversario ci si arrampica", () => {
  // Un gradino largo e basso: il robot ci arriva, la mela ci mette un po'
  // a scenderne. Il caso fa la sua parte, quindi si riprova qualche volta.
  let scalato = false;
  for (let prova = 0; prova < 6 && !scalato; prova++) {
    const amb = ambiente({ solidi: [[300, 710, 1100, 740]] });
    amb.avanza(20);
    amb.porta("mela", 700, 640);
    amb.rilascia(700, 640);
    amb.avanza(1800, (s) => {
      if (s.lottatori.find((f) => f.tipo === "robot").scalando) { scalato = true; return false; }
    });
    dentro(amb);
  }
  assert.ok(scalato, "il robot non si è mai arrampicato");
});

test("chi ha chiesto meno movimento trova le lotte spente: niente animazione né presa", () => {
  const amb = ambiente({ ridotto: true });
  assert.strictEqual(amb.richieste.length, 0);
  assert.strictEqual(amb.stato().lottatori.length, 0);
  assert.strictEqual(amb.tela.style.display, "none");
  const e = amb.premi(300, 300);
  assert.ok(!e.bloccato);
});

test("il tasto spegne tutto il livello delle lotte e lo riaccende", () => {
  const amb = ambiente();
  amb.avanza(60);
  assert.strictEqual(amb.tasto.hidden, false);
  assert.strictEqual(amb.stato().lottatori.length, 2);
  amb.tasto.ascolta.click();
  assert.strictEqual(amb.stato().lottatori.length, 0, "dopo lo spegnimento ci sono ancora lottatori");
  assert.strictEqual(amb.tela.style.display, "none");
  assert.strictEqual(amb.memoria["mut-ring"], "off");
  assert.strictEqual(amb.stato().telefoni.length, 0);
  amb.avanza(5);
  assert.strictEqual(amb.richieste.length, 0, "il ciclo gira ancora da spento");
  const e = amb.premi(300, 300);
  assert.ok(!e.bloccato, "da spento il ring ruba ancora i clic");
  amb.tasto.ascolta.click();
  assert.strictEqual(amb.memoria["mut-ring"], "on");
  assert.strictEqual(amb.stato().lottatori.length, 2);
  assert.notStrictEqual(amb.tela.style.display, "none");
  amb.avanza(120); dentro(amb);
});

test("lotte a richiesta (home di M.U.T.): partono spente anche con «mut-ring» acceso, il tasto le accende per la scheda", () => {
  const scheda = {};
  const sessionStorage = { getItem: (k) => (k in scheda ? scheda[k] : null), setItem: (k, v) => { scheda[k] = String(v); } };
  const amb = ambiente({ lotte: "a-richiesta", memoria: { "mut-ring": "on" }, globali: { sessionStorage } });
  amb.avanza(30);
  assert.strictEqual(amb.stato().lottatori.length, 0, "all'avvio del sito le lotte sono spente");
  assert.strictEqual(amb.tela.style.display, "none");
  assert.strictEqual(amb.tasto.attr["aria-pressed"], "false");
  assert.strictEqual(amb.tasto.title, "Accendi le lotte");
  amb.tasto.ascolta.click();
  assert.strictEqual(amb.stato().lottatori.length, 2, "il tasto le accende");
  assert.strictEqual(scheda["mut-ring-lotte"], "on");
  assert.strictEqual(amb.memoria["mut-ring"], "on", "la scelta di sempre non si tocca");
  amb.avanza(60); dentro(amb);
  // Nella stessa scheda, tornando in home, restano accese; in una scheda nuova si riparte spenti.
  assert.strictEqual(ambiente({ lotte: "a-richiesta", globali: { sessionStorage } }).stato().lottatori.length, 2);
  assert.strictEqual(ambiente({ lotte: "a-richiesta", memoria: { "mut-ring": "on" } }).stato().lottatori.length, 0);
  // Spente col tasto, la scheda lo ricorda.
  amb.tasto.ascolta.click();
  assert.strictEqual(scheda["mut-ring-lotte"], "off");
  assert.strictEqual(amb.memoria["mut-ring"], "on");
  // E nella home vera il canvas lo chiede.
  const casa = fs.readFileSync(path.join(__dirname, "..", "web", "templates", "home.html"), "utf8");
  assert.ok(/<canvas class="ultimora-ring" data-ring data-lotte="a-richiesta"/.test(casa), "la home non chiede le lotte a richiesta");
});

test("la scelta «spento» si ricorda alla visita dopo; «acceso» batte il movimento ridotto", () => {
  assert.strictEqual(ambiente({ memoria: { "mut-ring": "off" } }).stato().lottatori.length, 0);
  const acceso = ambiente({ ridotto: true, memoria: { "mut-ring": "on" } });
  assert.strictEqual(acceso.stato().lottatori.length, 2);
  assert.ok(acceso.richieste.length > 0);
});

test("gli eventi non scrivono più scritte grandi sulla pagina", () => {
  const amb = ambiente();
  for (let blocco = 0; blocco < 30; blocco++) amb.avanza(60);
  amb.finestra.__ring.avviaEvento("luna");
  assert.ok(!/PIOGGIA|LUNARE|RALLENTATORE|TERREMOTO|FURIA/.test(SORGENTE.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")),
    "ci sono ancora annunci a schermo");
});

test("a scheda nascosta il ciclo si ferma, e riparte quando torna visibile", () => {
  const amb = ambiente();
  amb.avanza(10);
  amb.documento.hidden = true;
  amb.avanza(1);
  assert.strictEqual(amb.richieste.length, 0, "il ciclo gira ancora a scheda nascosta");
  amb.documento.hidden = false;
  for (const fn of amb.ascoltatori["doc:visibilitychange"] || []) fn();
  assert.strictEqual(amb.richieste.length, 1);
});

test("i telefoni compaiono a caso, restano nella finestra e non esplodono", () => {
  const amb = ambiente({ solidi: [[300, 600, 700, 630]] });
  let visti = 0;
  for (let blocco = 0; blocco < 120; blocco++) {
    amb.avanza(60);
    const s = amb.stato();
    visti = Math.max(visti, s.telefoni.length);
    for (const t of s.telefoni) {
      assert.ok(Number.isFinite(t.x) && Number.isFinite(t.y), "telefono con coordinate non finite");
      assert.ok(t.x >= 0 && t.x <= s.larghezza && t.y <= s.pavimento + 0.5, "telefono fuori dalla finestra");
    }
  }
  assert.ok(visti > 0, "in due minuti non è comparso nessun telefono");
});

test("un telefono lanciato addosso a un lottatore gli fa male", () => {
  const amb = ambiente();
  amb.avanza(30);
  const m = amb.lottatore("mela");
  amb.finestra.__ring.lanciaTelefono(m.testa.x - 60, m.testa.y - 2, 8, 0);
  const prima = m.danni;
  let colpito = false;
  amb.avanza(30, (s) => {
    if (s.lottatori.find((f) => f.tipo === "mela").danni > prima || s.punteggio.robot + s.punteggio.mela > 0) { colpito = true; return false; }
  });
  assert.ok(colpito, "il telefono è passato attraverso la mela");
});

test("un telefono si prende col puntatore e si lancia", () => {
  const amb = ambiente();
  amb.avanza(10);
  const i = amb.finestra.__ring.lanciaTelefono(200, 100, 0, 0);
  amb.avanza(1);
  let t = amb.stato().telefoni[i];
  const e = amb.premi(t.x, t.y);
  assert.ok(e.bloccato, "la presa sul telefono non ha trattenuto il gesto");
  for (const x of [260, 340, 440]) { amb.muovi(x, 90); amb.avanza(1); }
  assert.strictEqual(amb.stato().telefoni[i].stato, "preso");
  amb.rilascia(440, 90);
  const prima = amb.stato().telefoni[i].x;
  amb.avanza(8);
  assert.ok(amb.stato().telefoni[i].x - prima > 20, "il lancio non ha dato velocità al telefono");
});

test("gli eventi cambiano le regole: la gravità lunare rallenta la caduta", () => {
  const amb = ambiente();
  amb.avanza(5);
  amb.finestra.__ring.avviaEvento("luna");
  assert.strictEqual(amb.stato().moltG, 0.45);
  assert.strictEqual(amb.stato().evento, "luna");
  for (let blocco = 0; blocco < 20; blocco++) { amb.avanza(60); dentro(amb); }
});

test("il robot si presenta con un costume tra quelli previsti", () => {
  const amb = ambiente();
  assert.ok(["nessuno", "ninja", "cuoco", "astronauta", "mago", "pirata", "eroe"].includes(amb.stato().costume));
});

test("un lottatore raccoglie un telefono da terra e lo lancia", () => {
  let lanciato = false;
  for (let prova = 0; prova < 8 && !lanciato; prova++) {
    const amb = ambiente();
    amb.avanza(10);
    const r = amb.lottatore("robot");
    const i = amb.finestra.__ring.lanciaTelefono(r.bacino.x + 40, amb.pavimento - 12, 0, 0);
    amb.avanza(1500, (s) => {
      if (s.lottatori.some((f) => f.tel)) { lanciato = true; return false; }
    });
    dentro(amb);
  }
  assert.ok(lanciato, "nessuno ha mai raccolto un telefono da terra");
});

test("la partenza è sul bordo alto della barra di ricerca", () => {
  const amb = ambiente({ campo: [100, 320, 1000, 380], solidi: [[100, 320, 1000, 380]] });
  const s = amb.stato();
  assert.ok(s.campoRicerca);
  for (const f of s.lottatori) {
    assert.ok(Math.abs(f.bacino.y - 320) < 70, f.tipo + " non parte dalla barra: " + f.bacino.y);
    assert.ok(f.bacino.x > 300 && f.bacino.x < 800);
  }
  amb.avanza(60);
  for (const f of amb.stato().lottatori) assert.ok(f.base < 400, "è già caduto giù dalla barra");
});

test("chi si schianta sulle notizie le danneggia, e poi si riparano", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.porta("robot", 600, 120, 10);
  amb.rilascia(600, 120);
  let danneggiata = false;
  amb.avanza(240, (s) => { if (s.danniStriscia > 0) { danneggiata = true; return false; } });
  assert.ok(danneggiata, "una caduta dall'alto non ha lasciato segni sulla striscia");
  amb.avanza(120); dentro(amb);
  // Con le crepe disegnate niente deve esplodere; i danni non superano il
  // massimo e, col tempo, si riparano (almeno una volta la striscia è intatta).
  let intatta = false;
  for (let blocco = 0; blocco < 300; blocco++) {
    amb.avanza(60); dentro(amb);
    const n = amb.stato().danniStriscia;
    assert.ok(n <= 5, "troppi danni insieme: " + n);
    if (n === 0) intatta = true;
  }
  assert.ok(intatta, "i danni non si riparano mai");
});

test("il canvas ha la dimensione esatta dell'area visibile, non 100vh (iPhone)", () => {
  const amb = ambiente({ larghezza: 390, altezza: 664 });
  assert.strictEqual(amb.tela.style.width, "390px");
  assert.strictEqual(amb.tela.style.height, "664px");
});

test("col dito si prende anche un po' più lontano che col mouse", () => {
  const amb = ambiente();
  amb.avanza(30);
  const f = amb.lottatore("robot");
  const lontano = { x: f.bacino.x + 24, y: f.bacino.y - 8 };
  const mouse = amb.premi(lontano.x, lontano.y);
  amb.rilascia(lontano.x, lontano.y);
  const e = Object.assign({ clientX: lontano.x, clientY: lontano.y, button: 0, pointerType: "touch",
    preventDefault() { this.bloccato = true; }, stopPropagation() {} });
  for (const fn of amb.ascoltatori.pointerdown || []) fn(e);
  assert.ok(e.bloccato, "il dito non ha preso il lottatore");
  amb.rilascia(lontano.x, lontano.y);
});

test("col jetpack si decolla e si resta in quota, dentro la finestra", () => {
  // Un colpo dell'avversario può spegnere il jetpack: si riprova.
  let riuscito = false, ultimo = "";
  for (let prova = 0; prova < 4 && !riuscito; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const prima = amb.lottatore("robot").bacino.y;
    amb.finestra.__ring.decolla("robot", false);
    amb.avanza(150);
    const f = amb.lottatore("robot");
    dentro(amb);
    if (f.vola && f.bacino.y < prima - 40 && f.testa.y < f.bacino.y) riuscito = true;
    else ultimo = prima + " → " + f.bacino.y + (f.vola ? "" : " (non in volo)");
  }
  assert.ok(riuscito, "il robot non si è alzato in volo: " + ultimo);
});

test("col jetpack impazzito si sbatte in giro ma non si esce dalla finestra né si esplode", () => {
  const amb = ambiente({ solidi: [[300, 500, 700, 530], [800, 300, 1000, 330]] });
  amb.avanza(20);
  amb.finestra.__ring.decolla("robot", true);
  amb.finestra.__ring.decolla("mela", true);
  let visto = false;
  for (let blocco = 0; blocco < 30; blocco++) {
    amb.avanza(60); dentro(amb);
    if (amb.stato().lottatori.some((f) => f.caos)) visto = true;
  }
  assert.ok(visto, "il jetpack non è mai impazzito");
});

test("finito il carburante si torna giù e si continua a lottare", () => {
  const amb = ambiente();
  amb.avanza(20);
  amb.finestra.__ring.decolla("mela", false);
  let atterrata = false;
  amb.avanza(60 * 25, (s) => { if (!s.lottatori.find((f) => f.tipo === "mela").vola) { atterrata = true; return false; } });
  dentro(amb);
  assert.ok(atterrata, "il jetpack non finisce mai");
});

test("lottando prima o poi qualcuno si alza in volo da solo", () => {
  let volato = false;
  for (let prova = 0; prova < 6 && !volato; prova++) {
    const amb = ambiente();
    // Il primo minuto è calmo: il jetpack si accende solo dopo.
    amb.avanza(60 * 120, (s) => { if (s.lottatori.some((f) => f.vola)) { volato = true; return false; } });
    dentro(amb);
  }
  assert.ok(volato, "in dodici minuti nessuno ha mai acceso il jetpack");
});

test("imparano: i colpi a segno alzano il peso della mossa e l'esperienza, e si ricorda", () => {
  const memoria = {};
  const amb = ambiente({ memoria });
  const r = amb.finestra.__ring;
  assert.strictEqual(r.livello("robot"), 0);
  for (let i = 0; i < 40; i++) r.impara("robot", "montante", 1, 1);
  const c = r.cervello();
  assert.ok(c.robot.pesi.montante > 1.5, "il montante non è diventato la mossa preferita");
  assert.ok(c.robot.pesi.montante <= 2.6, "il peso non ha un tetto");
  assert.ok(c.robot.pesi.pugno < 1.01 && c.robot.pesi.pugno > 0.9, "le altre mosse devono restare vicine a 1");
  assert.ok(r.livello("robot") >= 2, "l'esperienza non alza il livello");
  assert.ok(JSON.parse(memoria["mut-ring-cervello"]).robot.exp >= 30, "il cervello non viene salvato");
  // alla visita dopo si riparte da quello che hanno imparato
  const dopo = ambiente({ memoria });
  assert.strictEqual(dopo.finestra.__ring.livello("robot"), r.livello("robot"));
  assert.ok(dopo.finestra.__ring.cervello().robot.pesi.montante > 1.5);
  // la mela non ne sa niente: ognuno impara per conto suo
  assert.strictEqual(dopo.finestra.__ring.livello("mela"), 0);
});

test("chi sbaglia mossa la usa meno, ma mai fino a zero", () => {
  const amb = ambiente();
  const r = amb.finestra.__ring;
  for (let i = 0; i < 200; i++) r.impara("mela", "calcio", -1, 0);
  const w = r.cervello().mela.pesi.calcio;
  assert.ok(w < 0.6 && w >= 0.4, "peso fuori dai limiti: " + w);
});

test("un cervello salvato male (dati sporchi) non rompe niente", () => {
  const sporco = JSON.stringify({ robot: { exp: "boh", pesi: { pugno: 1e9, calcio: "x", para: -4 } }, mela: 7 });
  const amb = ambiente({ memoria: { "mut-ring-cervello": sporco } });
  const c = amb.finestra.__ring.cervello();
  assert.strictEqual(c.robot.exp, 0);
  assert.strictEqual(c.robot.pesi.pugno, 2.6);
  assert.strictEqual(c.robot.pesi.calcio, 1);
  assert.strictEqual(c.robot.pesi.para, 0.4);
  const rotto = ambiente({ memoria: { "mut-ring-cervello": "{non json" } });
  assert.strictEqual(rotto.finestra.__ring.livello("robot"), 0);
  dentro(rotto);
});

test("lottando davvero l'esperienza cresce e viene salvata", () => {
  const memoria = {};
  const amb = ambiente({ memoria });
  amb.avanza(60 * 90);
  dentro(amb);
  const c = amb.finestra.__ring.cervello();
  assert.ok(c.robot.exp + c.mela.exp > 0, "in un minuto e mezzo nessun colpo ha insegnato nulla");
  assert.ok(memoria["mut-ring-cervello"], "niente salvato");
  const pesi = Object.values(c.robot.pesi).concat(Object.values(c.mela.pesi));
  assert.ok(pesi.every((w) => w >= 0.4 && w <= 2.6));
});

test("il primo minuto è tranquillo: niente eventi, al massimo due oggetti, nessuna arma; in volo solo dopo otto secondi", () => {
  // Dal 13/10/2026 (Riccardo: «volano poco») il volo non aspetta più un minuto: otto secondi.
  for (let prova = 0; prova < 3; prova++) {
    const amb = ambiente();
    amb.avanza(60 * 7.5, (s) => assert.ok(!s.lottatori.some((f) => f.vola), "in volo nei primi otto secondi"));
    amb.avanza(60 * 50, (s) => {
      assert.strictEqual(s.evento, null, "evento nel primo minuto");
      assert.ok(s.telefoni.length <= 2, "troppi oggetti nel primo minuto: " + s.telefoni.length);
      for (const t of s.telefoni) assert.ok(["classico", "grande", "pieghevole", "orologio"].includes(t.tipo), "oggetto grosso nel primo minuto: " + t.tipo);
    });
    dentro(amb);
  }
});

test("dopo 70 secondi arrivano le armi; si impugnano, si usano e restano dentro la finestra", () => {
  const amb = ambiente();
  amb.avanza(10);
  amb.finestra.__ring.tempo(70);
  let viste = false, impugnata = false, sparato = false;
  for (let blocco = 0; blocco < 120 && !(impugnata && sparato); blocco++) {
    amb.avanza(60, (s) => {
      if (s.telefoni.some((t) => t.tipo === "pistola" || t.tipo === "spada")) viste = true;
      if (s.lottatori.some((f) => f.arma)) impugnata = true;
      if (s.proiettili > 0) sparato = true;
    });
    dentro(amb);
    if (blocco === 20 && !impugnata) amb.finestra.__ring.dai("robot", "pistola");
  }
  assert.ok(viste, "in due minuti dopo i 70 secondi non è caduta nessuna arma");
  assert.ok(impugnata, "nessuno ha mai impugnato un'arma");
  assert.ok(sparato, "con la pistola in mano non si è mai sparato");
});

test("la spada colpisce da più lontano di un pugno", () => {
  let colpito = false;
  for (let prova = 0; prova < 5 && !colpito; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    amb.finestra.__ring.dai("robot", "spada");
    amb.avanza(60 * 20, (s) => { if (s.lottatori.find((f) => f.tipo === "mela").danni > 0 || s.punteggio.robot > 0) { colpito = true; return false; } });
    dentro(amb);
  }
  assert.ok(colpito, "con la spada il robot non ha mai colpito la mela");
});

test("si lanciano anche tablet, portatili e smartwatch, e fanno male", () => {
  for (const forma of ["tablet", "pc", "orologio"]) {
    const amb = ambiente();
    amb.avanza(30);
    const m = amb.lottatore("mela");
    const i = amb.finestra.__ring.lanciaTelefono(m.testa.x - 60, m.testa.y - 2, 8, 0, forma);
    assert.strictEqual(amb.stato().telefoni[i].tipo, forma);
    let colpito = false;
    amb.avanza(30, (s) => { if (s.lottatori.find((f) => f.tipo === "mela").danni > 0 || s.punteggio.robot + s.punteggio.mela > 0) { colpito = true; return false; } });
    assert.ok(colpito, forma + " è passato attraverso la mela");
    amb.avanza(120); dentro(amb);
  }
});

test("chi manda K.O. l'altro fa un balletto", () => {
  let ballato = false;
  for (let prova = 0; prova < 4 && !ballato; prova++) {
    const amb = ambiente();
    for (let blocco = 0; blocco < 240 && !ballato; blocco++) {
      amb.avanza(60, (s) => { if (s.lottatori.some((f) => f.ballo)) { ballato = true; return false; } });
    }
    dentro(amb);
  }
  assert.ok(ballato, "nessun balletto dopo un K.O.");
});

test("si afferra l'avversario, lo si tiene e lo si scaglia via", () => {
  for (const mossa of ["sopra", "rotea", "suplex"]) {
    const amb = ambiente();
    amb.avanza(30);
    assert.ok(amb.finestra.__ring.afferra("robot", mossa));
    assert.ok(amb.lottatore("mela").tenuto, "la mela non risulta presa");
    amb.avanza(10);
    assert.ok(amb.lottatore("robot").tiene, "il robot ha mollato subito");
    let lanciata = false;
    amb.avanza(80, (s) => { if (!s.lottatori.find((f) => f.tipo === "mela").tenuto) { lanciata = true; return false; } });
    assert.ok(lanciata, "con la mossa " + mossa + " la mela non viene mai lasciata");
    assert.ok(!amb.lottatore("robot").tiene);
    amb.avanza(240); dentro(amb);
  }
});

test("lottando, prima o poi uno afferra l'altro da solo", () => {
  // Dal 05/10/2026 dopo un minuto e mezzo-due arriva l'orda, e durante la tregua non ci si afferra:
  // di ogni prova resta meno lotta vera, quindi le prove passano da quattro a sei.
  let preso = false;
  for (let prova = 0; prova < 6 && !preso; prova++) {
    const amb = ambiente();
    amb.finestra.__ring.tempo(60);
    amb.avanza(60 * 120, (s) => { if (s.lottatori.some((f) => f.tenuto)) { preso = true; return false; } });
    dentro(amb);
  }
  assert.ok(preso, "nessuna presa in sei prove da due minuti di lotta");
});

test("chi scende apposta da una piattaforma alta apre il paracadute; chi viene lanciato no", () => {
  const amb = ambiente({ solidi: [[400, 300, 800, 330]], campo: [400, 300, 800, 330] });
  amb.avanza(30);
  let aperto = false;
  // il robot cammina giù dal bordo per andare dalla mela, messa in basso
  amb.porta("mela", 1000, amb.pavimento - 60, 10); amb.rilascia(1000, amb.pavimento - 60);
  amb.avanza(60 * 30, (s) => { if (s.lottatori.some((f) => f.paracadute)) { aperto = true; return false; } });
  assert.ok(aperto, "scendendo dalla piattaforma nessuno ha aperto il paracadute");
  amb.avanza(60 * 6); dentro(amb);
  // lanciato dal puntatore: niente paracadute
  const lanciato = ambiente();
  lanciato.avanza(30);
  lanciato.porta("robot", 600, 100, 10); lanciato.rilascia(600, 100);
  lanciato.avanza(200, (s) => { assert.ok(!s.lottatori.find((f) => f.tipo === "robot").paracadute, "paracadute aperto da lanciato"); });
});

test("il pieghevole della mela fa esplodere il robot, che si rimonta pezzo per pezzo", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.finestra.__ring.esplodi();
  let s = amb.stato();
  assert.ok(s.lottatori.find((f) => f.tipo === "robot").esploso, "il robot non risulta esploso");
  assert.ok(s.pezzi >= 15, "troppi pochi pezzi: " + s.pezzi);
  assert.strictEqual(s.punteggio.mela, 1, "l'esplosione non conta come K.O.");
  let rimontato = false;
  amb.avanza(60 * 12, (st) => {
    for (const f of st.lottatori) assert.ok(Number.isFinite(f.testa.x) && Number.isFinite(f.bacino.y));
    if (!st.lottatori.find((f) => f.tipo === "robot").esploso) { rimontato = true; return false; }
  });
  assert.ok(rimontato, "il robot non si è mai rimontato");
  assert.strictEqual(amb.stato().pezzi, 0);
  amb.avanza(300); dentro(amb);
});

test("la mela tira fuori il pieghevole dal jetpack e lo lancia", () => {
  let esploso = false;
  for (let prova = 0; prova < 6 && !esploso; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    amb.finestra.__ring.tempo(61);
    amb.finestra.__ring.duo();
    amb.avanza(60 * 4, (s) => { if (s.lottatori.find((f) => f.tipo === "robot").esploso) { esploso = true; return false; } });
    dentro(amb);
  }
  assert.ok(esploso, "il pieghevole non ha mai fatto esplodere il robot");
});

test("un'esplosione vera: fuoco, fumo, detriti e braci, e chi è vicino viene sbalzato", () => {
  const amb = ambiente();
  amb.avanza(30);
  const m = amb.lottatore("mela");
  amb.finestra.__ring.scoppia(m.bacino.x - 30, m.bacino.y);
  amb.avanza(2);
  const tipi = amb.stato().particelleTipi;
  for (const t of ["fuoco", "fumo", "detrito", "brace"]) assert.ok(tipi[t] > 0, "manca " + t);
  amb.avanza(10);
  assert.ok(Math.abs(amb.lottatore("mela").bacino.x - m.bacino.x) > 15, "la mela non è stata sbalzata");
  amb.avanza(60 * 4); dentro(amb);
});

test("una bomba messa in campo prima o poi scoppia", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.finestra.__ring.comandi.metti("bomba");
  assert.ok(amb.stato().telefoni.some((t) => t.tipo === "bomba"));
  let scoppiata = false;
  amb.avanza(60 * 12, (s) => { if ((s.particelleTipi.fuoco || 0) > 0) { scoppiata = true; return false; } });
  assert.ok(scoppiata, "la bomba non è mai scoppiata");
  amb.avanza(60 * 3); dentro(amb);
});

test("un arto staccato vola via e poi torna al suo posto; con gli effetti spenti non si stacca niente", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.finestra.__ring.smembra("robot");
  assert.strictEqual(amb.lottatore("robot").staccati.length, 1);
  assert.strictEqual(amb.stato().arti, 1);
  let tornato = false;
  amb.avanza(60 * 10, (s) => { if (s.arti === 0 && s.lottatori.find((f) => f.tipo === "robot").staccati.length === 0) { tornato = true; return false; } });
  assert.ok(tornato, "l'arto non è mai tornato");
  amb.finestra.__ring.comandi.cruento(false);
  amb.finestra.__ring.smembra("mela");
  assert.strictEqual(amb.lottatore("mela").staccati.length, 0);
  assert.strictEqual(amb.memoria["mut-ring-cruento"], "off");
  dentro(amb);
});

test("i colpi lasciano segni sul corpo", () => {
  let segnato = false;
  for (let prova = 0; prova < 3 && !segnato; prova++) {
    const amb = ambiente();
    amb.avanza(60 * 60, (s) => { if (s.lottatori.some((f) => f.segni > 0)) { segnato = true; return false; } });
  }
  assert.ok(segnato, "in un minuto di lotta nessun segno");
});

test("imprevisti a mano: pioggia, palle di neve col tema natalizio, uragano, gravità; tutto resta stabile", () => {
  const amb = ambiente({ solidi: [[300, 600, 700, 630]] });
  amb.avanza(30);
  const c = amb.finestra.__ring.comandi;
  c.gravita(0.12); assert.strictEqual(amb.stato().moltG, 0.12);
  c.gravita(1);
  c.imprevisto("acquazzone", true);
  amb.avanza(60 * 20); dentro(amb);
  assert.ok(amb.stato().pioggia > 0, "non piove");
  c.imprevisto("acquazzone", false);
  // Il tema natalizio lo accende il sito (natale.js) con un evento: ai
  // lottatori dà cappellini e palle di neve; la neve non è più del ring.
  for (const fn of amb.ascoltatori["mut:natale"] || []) fn({ detail: { acceso: true } });
  assert.strictEqual(amb.stato().natale, true, "l'evento del tema natalizio non arriva al ring");
  let palla = false;
  amb.avanza(60 * 60, (s) => { if (s.lottatori.some((f) => f.azione === "palla")) palla = true; });
  dentro(amb);
  assert.ok(!(amb.stato().particelleTipi.fiocco > 0), "il ring nevica ancora per conto suo");
  assert.ok(palla, "a Natale nessuno ha tirato palle di neve");
  for (const fn of amb.ascoltatori["mut:natale"] || []) fn({ detail: { acceso: false } });
  assert.strictEqual(amb.stato().natale, false);
  c.imprevisto("uragano", true);
  let alzato = false;
  amb.avanza(60 * 40, (s) => { if (s.lottatori.some((f) => f.bacino.y < s.pavimento - 120)) alzato = true; dentro(amb); });
  assert.ok(alzato, "l'uragano non ha sollevato nessuno");
  c.imprevisto("uragano", false);
  assert.strictEqual(amb.stato().uragano, false);
  c.imprevisto("rallenta", true); assert.strictEqual(amb.stato().ritmo, 0.45);
  c.imprevisto("rallenta", false); assert.strictEqual(amb.stato().ritmo, 1);
});

test("i comandi della tendina riaccendono le lotte se erano spente", () => {
  const amb = ambiente({ memoria: { "mut-ring": "off" } });
  assert.strictEqual(amb.stato().lottatori.length, 0);
  amb.finestra.__ring.comandi.metti("spada");
  assert.strictEqual(amb.stato().lottatori.length, 2);
  assert.ok(amb.stato().telefoni.some((t) => t.tipo === "spada"));
});

test("anche la mela va in pezzi e si rimonta; la vittoria va al robot", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.finestra.__ring.esplodi("mela");
  const s = amb.stato();
  assert.ok(s.lottatori.find((f) => f.tipo === "mela").esploso);
  assert.ok(s.pezzi >= 15, "troppi pochi pezzi: " + s.pezzi);
  assert.strictEqual(s.punteggio.robot, 1);
  let rimontata = false;
  amb.avanza(60 * 12, (st) => {
    for (const f of st.lottatori) assert.ok(Number.isFinite(f.testa.x) && Number.isFinite(f.bacino.y));
    if (!st.lottatori.find((f) => f.tipo === "mela").esploso) { rimontata = true; return false; }
  });
  assert.ok(rimontata, "la mela non si è mai rimontata");
  assert.strictEqual(amb.stato().pezzi, 0);
  amb.avanza(300); dentro(amb);
});

test("tutti e due in pezzi insieme: ognuno si rimonta coi suoi", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.finestra.__ring.esplodi("robot");
  amb.finestra.__ring.esplodi("mela");
  assert.ok(amb.stato().lottatori.every((f) => f.esploso));
  amb.avanza(60 * 12);
  assert.ok(amb.stato().lottatori.every((f) => !f.esploso), "qualcuno è rimasto in pezzi");
  assert.strictEqual(amb.stato().pezzi, 0);
  amb.avanza(120); dentro(amb);
});

test("una bomba che scoppia addosso fa a pezzi chi la prende in pieno, non chi è lontano", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.lottatore("robot");
  amb.finestra.__ring.scoppia(r.bacino.x, r.bacino.y, true);
  const s = amb.stato();
  assert.ok(s.lottatori.find((f) => f.tipo === "robot").esploso, "preso in pieno, il robot non è andato in pezzi");
  assert.ok(!s.lottatori.find((f) => f.tipo === "mela").esploso, "la mela era lontana");
  amb.avanza(60 * 12); dentro(amb);
  assert.ok(amb.stato().lottatori.every((f) => !f.esploso));
});

test("i bordi e il tetto della pagina si rompono quando ci si sbatte forte, e poi si riparano", () => {
  const amb = ambiente();
  amb.avanza(30);
  amb.porta("robot", 1050, 300, 40);
  // lanciato forte contro il bordo destro, da vicino
  for (const x of [1090, 1130, 1170]) { amb.muovi(x, 300); amb.avanza(1); }
  amb.rilascia(1170, 300);
  let rotto = false;
  amb.avanza(120, (s) => { if (s.danniBordi.includes("destra")) { rotto = true; return false; } });
  assert.ok(rotto, "sbattendo forte sul bordo destro non si è rotto niente");
  amb.finestra.__ring.danneggiaBordo("tetto", 400, 1);
  amb.finestra.__ring.danneggiaBordo("sinistra", 300, 0.5);
  assert.ok(amb.stato().danniBordi.includes("tetto") && amb.stato().danniBordi.includes("sinistra"));
  // Il tetto lo si colpisce di rado: il suo danno deve sparire da solo.
  let riparato = false;
  for (let blocco = 0; blocco < 60 && !riparato; blocco++) { amb.avanza(60); riparato = !amb.stato().danniBordi.includes("tetto"); }
  assert.ok(riparato, "il tetto non si ripara mai");
  dentro(amb);
});

test("gravità sottosopra: si cade verso il tetto e lì si sta in piedi a testa in giù", () => {
  const amb = ambiente({ solidi: [[0, 0, 1200, 64]] });
  amb.avanza(30);
  amb.finestra.__ring.comandi.gravita("su");
  assert.strictEqual(amb.stato().verso, -1);
  amb.avanza(60 * 6);
  const aTestaInGiu = { robot: false, mela: false };
  amb.avanza(60 * 20, (st) => {
    for (const f of st.lottatori) {
      assert.ok(f.bacino.y < 260, f.tipo + " non sta verso il tetto: " + f.bacino.y);
      if (f.testa.y > f.bacino.y + 10) aTestaInGiu[f.tipo] = true;
    }
  });
  assert.ok(aTestaInGiu.robot && aTestaInGiu.mela, "qualcuno non si è mai messo a testa in giù: " + JSON.stringify(aTestaInGiu));
  dentro(amb);
  amb.finestra.__ring.comandi.gravita("1");
  assert.strictEqual(amb.stato().verso, 1);
  // (senza colpo finale in questi secondi: «in orbita» e «schiacciata» mandano in alto apposta)
  amb.avanza(60 * 8, () => { amb.finestra.__ring.roundFatale(false); });
  // (dal 16/10/2026 si lotta più fitto e tornata la gravità qualcuno riparte col jetpack: in volo va bene, appeso al tetto no)
  for (const f of amb.stato().lottatori) assert.ok(f.bacino.y > 600 || f.vola, f.tipo + " non è tornato giù");
  dentro(amb);
});

test("barre della vita: si accendono dalla tendina, si ricordano, e la vita scende coi colpi", () => {
  const memoria = {};
  const amb = ambiente({ memoria });
  amb.avanza(30);
  amb.finestra.__ring.comandi.barre(true);
  assert.strictEqual(memoria["mut-ring-barre"], "on");
  assert.strictEqual(ambiente({ memoria }).stato().barreVita, true);
  const m = amb.lottatore("mela");
  assert.strictEqual(m.vita, 1);
  amb.finestra.__ring.lanciaTelefono(m.testa.x - 60, m.testa.y - 2, 8, 0, "pc");
  let scesa = false;
  amb.avanza(60, (s) => { if (s.lottatori.find((f) => f.tipo === "mela").vita < 1) { scesa = true; return false; } });
  assert.ok(scesa, "la vita della mela non è scesa");
  amb.finestra.__ring.ko("mela");
  assert.strictEqual(amb.lottatore("mela").vita, 0, "a K.O. la barra non è vuota");
  // (dal 16/10/2026 si lotta più fitto: rialzata, la mela può prendere un colpo nuovo prima dei cinque secondi;
  // quello che conta è che la barra torni piena, non che lo sia ancora alla fine)
  let piena = false;
  amb.avanza(60 * 5, (s) => { if (s.lottatori.find((f) => f.tipo === "mela").vita === 1) { piena = true; return false; } });
  assert.ok(piena, "dopo il K.O. la barra non torna piena");
});

test("super guerrieri: energia, onda energetica che colpisce e rompe il bordo, raffica, teletrasporto, potenziamento", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  r.comandi.anime(true);
  assert.strictEqual(amb.stato().anime, true);
  assert.strictEqual(amb.stato().barreVita, true, "le barre non si accendono con la modalità anime");
  let onda = false, colpita = false, bordo = false, teletr = false, potenziato = false, energia = false;
  for (let prova = 0; prova < 6; prova++) {
    r.comandi.colpo("onda");
    amb.avanza(150, (s) => {
      if (s.lottatori.some((f) => f.onda)) onda = true;
      if (s.danniBordi.length) bordo = true;
      if (s.lottatori.some((f) => f.danni > 0) || s.punteggio.robot + s.punteggio.mela > 0) colpita = true;
    });
  }
  const prima = amb.lottatore("robot").bacino.x;
  r.comandi.colpo("teletrasporto");
  for (const f of amb.stato().lottatori) if (Math.abs(f.bacino.x - (f.tipo === "robot" ? prima : -1e9)) > 40) teletr = true;
  for (let prova = 0; prova < 4 && !potenziato; prova++) {
    r.comandi.colpo("carica");
    amb.avanza(60 * 4, (s) => { if (s.lottatori.some((f) => f.potenziato)) { potenziato = true; return false; } });
  }
  amb.avanza(60 * 90, (s) => { if (s.proiettili > 0) { energia = true; return false; } });
  dentro(amb);
  assert.ok(onda, "nessuna onda energetica");
  assert.ok(colpita || bordo, "l'onda non ha colpito niente");
  assert.ok(teletr, "il teletrasporto non ha spostato nessuno");
  assert.ok(potenziato, "caricando l'aura nessuno si è potenziato");
  assert.ok(energia, "in 90 secondi nessuna sfera di energia");
  r.comandi.anime(false);
  assert.strictEqual(amb.memoria["mut-ring-anime"], "off");
  dentro(amb);
});

test("robot e mela sono alti uguali: il frutto va dal bacino alla testa e i colpi lo prendono", () => {
  const amb = ambiente();
  amb.avanza(8);           // appena in piedi, prima che comincino a darsele
  const r = amb.lottatore("robot"), m = amb.lottatore("mela");
  assert.ok(Math.abs((r.bacino.y - r.testa.y) - (m.bacino.y - m.testa.y)) < 6, "altezze diverse");
  assert.ok(Math.abs(r.testa.y - m.testa.y) < 12, "teste a quote diverse: " + r.testa.y + " / " + m.testa.y);
});

test("super guerrieri: niente jetpack, si vola, si scatta con le immagini residue e si torna giù", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  r.comandi.anime(true);
  r.scatta("robot");
  let volato = false, alto = false;
  amb.avanza(60 * 6, (s) => {
    const f = s.lottatori.find((l) => l.tipo === "robot");
    if (f.volo) volato = true;
    if (f.bacino.y < s.pavimento - 120) alto = true;
    dentro(amb);
  });
  assert.ok(volato, "il robot non ha preso il volo");
  // In modalità anime in campo ci sono i personaggi inventati, e il loro jetpack si disegna solo fuori dal motore a energia.
  assert.ok(SORGENTE.includes("(stile ? disegnaUmano : f.tipo === \"robot\" ? disegnaRobot : disegnaMela)(f);"), "con uno stile acceso si disegnano ancora robot e mela");
  assert.ok(SORGENTE.includes("if (!anime) zaino(f, 9.5 * S);"), "il jetpack si disegna ancora in modalità anime");
  let atterrati = false;
  r.comandi.anime(false);
  amb.avanza(60 * 6, (s) => { if (s.lottatori.every((f) => !f.volo)) { atterrati = true; return false; } });
  assert.ok(atterrati, "spenta la modalità si resta in volo");
  assert.ok(alto || volato);
});

test("super guerrieri: la raffica di pugni colpisce e il colpo finale scaraventa via", () => {
  let lanciata = false;
  for (let prova = 0; prova < 9 && !lanciata; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.anime(true);
    // i due a contatto
    const m = amb.lottatore("mela");
    amb.porta("robot", m.bacino.x - 26, m.bacino.y - 8, 20); amb.rilascia(m.bacino.x - 26, m.bacino.y - 8);
    amb.avanza(70);
    r.rush("robot");
    amb.avanza(60, (s) => { const f = s.lottatori.find((l) => l.tipo === "mela"); if (f.ko > 0 || f.danni > 0) { lanciata = true; return false; } });
    dentro(amb);
  }
  assert.ok(lanciata, "la raffica non ha mai colpito");
});

test("super guerrieri in combattimento libero: volano, scattano e restano stabili", () => {
  const amb = ambiente({ solidi: [[300, 500, 700, 530]] });
  amb.avanza(30);
  amb.finestra.__ring.comandi.anime(true);
  let volo = false;
  amb.avanza(60 * 60, (s) => { if (s.lottatori.some((f) => f.volo)) volo = true; dentro(amb); });
  assert.ok(volo, "in un minuto in modalità anime nessuno ha volato");
});

test("la mela si smembra: morsi che si richiudono, taglio in due che si rincolla, picciolo che salta", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  r.mordi();
  assert.strictEqual(amb.lottatore("mela").morsi, 1, "nessun morso");
  assert.ok(r.taglia(), "la mela non si taglia");
  assert.ok(amb.lottatore("mela").tagliata);
  let rincollata = false;
  amb.avanza(60 * 8, (s) => { if (!s.lottatori.find((f) => f.tipo === "mela").tagliata) { rincollata = true; return false; } });
  assert.ok(rincollata, "le due metà non si rincollano");
  let picciolo = false;
  for (let i = 0; i < 30 && !picciolo; i++) {
    r.smembra("mela");
    if (amb.lottatore("mela").staccati.includes("P")) picciolo = true;
    amb.avanza(60 * 8);
  }
  assert.ok(picciolo, "il picciolo non salta mai");
  amb.finestra.__ring.comandi.cruento(false);
  r.mordi();
  dentro(amb);
});

test("un omino portato col puntatore colpisce l'altro se ci sbatte contro", () => {
  let colpita = false;
  for (let prova = 0; prova < 4 && !colpita; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    let m = amb.lottatore("mela");
    amb.porta("robot", m.bacino.x - 110, m.bacino.y - 14, 12);
    // lo si sbatte contro la mela, inseguendola
    for (let i = 1; i <= 24 && !colpita; i++) {
      m = amb.lottatore("mela");
      amb.muovi(m.bacino.x + 60, m.bacino.y - 14); amb.avanza(1);
      const s = amb.stato(), f = s.lottatori.find((l) => l.tipo === "mela");
      if (f.danni > 0 || f.ko > 0 || s.punteggio.robot > 0) colpita = true;
    }
    amb.rilascia(m.bacino.x + 60, m.bacino.y - 14);
    amb.avanza(120); dentro(amb);
  }
  assert.ok(colpita, "portato col puntatore, il robot non ha colpito la mela");
});

test("sfera gigante: si carica sopra la testa, parte ed esplode", () => {
  // Un colpo dell'avversario durante la carica la fa svanire: si riprova.
  let carica = false, partita = false, esplosa = false;
  for (let prova = 0; prova < 6 && !esplosa; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    amb.finestra.__ring.comandi.colpo("sfera");
    let vista = false;
    amb.avanza(60 * 12, (s) => {
      if (s.lottatori.some((f) => f.sfera)) carica = true;
      if (s.sfereGrandi > 0) { partita = true; vista = true; }
      if (vista && s.sfereGrandi === 0 && (s.particelleTipi.fuoco || 0) > 0) { esplosa = true; return false; }
    });
    amb.avanza(60 * 6); dentro(amb);
  }
  assert.ok(carica, "la sfera non si carica");
  assert.ok(partita, "la sfera non parte");
  assert.ok(esplosa, "la sfera non esplode");
});

test("autodistruzione: avvinghiato all'altro salta in aria, l'altro resta nel cratere e poi si rialza", () => {
  let cratere = false, pezzi = false, punto = false;
  for (let prova = 0; prova < 4 && !cratere; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.colpo("autodistruzione");
    let vittima = null;
    amb.avanza(60 * 9, (s) => {
      const esploso = s.lottatori.find((f) => f.esploso);
      if (esploso) { pezzi = true; vittima = s.lottatori.find((f) => !f.esploso); }
      if (vittima && s.lottatori.find((f) => f.tipo === vittima.tipo).cratere) { cratere = true; }
      if (s.punteggio.robot + s.punteggio.mela === 1) punto = true;
    });
    if (cratere) {
      // la vittima si rialza da sola e chi è saltato in aria si rimonta
      let rialzata = false, rimontato = false;
      amb.avanza(60 * 14, (s) => {
        if (!s.lottatori.find((f) => f.tipo === vittima.tipo).ko) rialzata = true;
        if (s.lottatori.every((f) => !f.esploso)) rimontato = true;
        if (rialzata && rimontato) return false;
      });
      assert.ok(rialzata, "la vittima resta nel cratere per sempre");
      assert.ok(rimontato, "chi si è fatto esplodere non si rimonta");
    }
    dentro(amb);
  }
  assert.ok(pezzi, "nessuno è saltato in aria");
  assert.ok(cratere, "la vittima non è finita nel cratere");
  assert.ok(punto, "l'autodistruzione non ha dato un punto solo");
});

test("disco tagliente, lampo accecante e barriera", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  let disco = false;
  for (let i = 0; i < 5 && !disco; i++) {
    r.comandi.colpo("disco");
    amb.avanza(120, (s) => { if (s.dischi > 0) { disco = true; return false; } });
  }
  assert.ok(disco, "il disco non parte");
  amb.avanza(60 * 8);
  let accecato = false;
  for (let i = 0; i < 10 && !accecato; i++) {
    r.comandi.colpo("lampo");
    amb.avanza(60 * 4, (s) => { if (s.lottatori.some((f) => f.accecato)) { accecato = true; return false; } });
  }
  assert.ok(accecato, "il lampo non acceca nessuno");
  amb.avanza(60 * 5);
  // la barriera ferma un telefono lanciato addosso
  let retto = false;
  for (let i = 0; i < 10 && !retto; i++) {
    r.comandi.colpo("barriera");
    const f = amb.stato().lottatori.find((l) => l.azione === "barriera");
    if (!f) { amb.avanza(60); continue; }
    const prima = f.danni;
    r.lanciaTelefono(f.testa.x - 70, f.testa.y, 9, 0, "pc");
    amb.avanza(20);
    const dopo = amb.stato().lottatori.find((l) => l.tipo === f.tipo);
    if (dopo.danni === prima && !dopo.ko) retto = true;
    amb.avanza(60 * 3);
  }
  assert.ok(retto, "la barriera non ha fermato il colpo");
  dentro(amb);
});

test("presa a distanza: l'avversario viene sollevato e poi va in pezzi", () => {
  let sollevato = false, pezzi = false;
  for (let prova = 0; prova < 5 && !pezzi; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    amb.finestra.__ring.comandi.colpo("telecinesi");
    let base = null;
    amb.avanza(60 * 4, (s) => {
      const v = s.lottatori.find((f) => f.sollevato);
      if (v) { sollevato = true; if (base === null) base = v.bacino.y; if (v.bacino.y < base - 80) sollevato = true; }
      if (s.lottatori.some((f) => f.esploso)) { pezzi = true; return false; }
      dentro(amb);
    });
    // Nessuno resta sospeso per sempre. (Si conta quanto dura ogni presa: a
    // un istante fisso può essercene in corso una nuova, e il test cadeva una volta su venti.)
    const fila = {};
    amb.avanza(60 * 12, (st) => {
      for (const f of st.lottatori) {
        fila[f.tipo] = f.sollevato ? (fila[f.tipo] || 0) + 1 : 0;
        assert.ok(fila[f.tipo] < 60 * 6, "qualcuno resta sospeso per sempre");
      }
    });
    dentro(amb);
  }
  assert.ok(sollevato, "nessuno viene sollevato");
  assert.ok(pezzi, "chi è sollevato non va mai in pezzi");
});

test("nell'estensione: i pezzi stanno in una radice a parte, il pavimento è il fondo della finestra, la memoria è la sua", () => {
  const memoria = { "mut-ring": "on" };
  const amb = ambiente({ estensione: true, memoria, ridotto: true });
  const s = amb.stato();
  assert.strictEqual(s.lottatori.length, 2, "il ring non parte dalla radice dell'estensione");
  assert.strictEqual(s.pavimento, 800, "senza striscia il pavimento è il fondo della finestra");
  amb.avanza(60 * 20); dentro(amb);
  amb.finestra.__ring.comandi.barre(true);
  assert.strictEqual(memoria["mut-ring-barre"], "on", "le opzioni non finiscono nella memoria dell'estensione");
  // un clic dentro l'ospite (tasti e tendina) non deve prendere un lottatore
  const f = amb.lottatore("robot");
  const e = { clientX: f.bacino.x, clientY: f.bacino.y - 8, button: 0, pointerType: "mouse", target: amb.finestra.__ringRadice.host,
              preventDefault() { this.bloccato = true; }, stopPropagation() {} };
  for (const fn of amb.ascoltatori.pointerdown || []) fn(e);
  assert.ok(!e.bloccato, "un clic sui tasti dell'estensione ha preso un lottatore");
});

test("Premium: senza sblocco armi, super guerrieri e meteo restano chiusi (e si chiede), il resto è libero", () => {
  let attivo = false;
  const chieste = [];
  const premio = { bloccate: { guerrieri: true, armi: true, meteo: true }, attivo: () => attivo, chiedi: (g) => chieste.push(g) };
  const amb = ambiente({ premio, memoria: { "mut-ring-anime": "on" } });
  amb.avanza(30);
  const c = amb.finestra.__ring.comandi;
  assert.strictEqual(amb.stato().anime, false, "la modalità a pagamento salvata si riaccende da sola senza Premium");
  assert.strictEqual(c.metti("spada"), false);
  assert.strictEqual(c.anime(true), false);
  assert.strictEqual(c.colpo("sfera"), false);
  assert.strictEqual(c.colpo("esplodi-robot"), false);
  assert.strictEqual(c.gravita("0.45"), false);
  assert.strictEqual(c.imprevisto("uragano", true), false);
  assert.deepStrictEqual(chieste, ["armi", "guerrieri", "guerrieri", "armi", "meteo", "meteo"]);
  const s = amb.stato();
  assert.ok(!s.telefoni.some((t) => t.tipo === "spada") && !s.anime && s.moltG === 1 && !s.uragano && !s.lottatori.some((f) => f.esploso));
  // quello che è gratis funziona
  c.metti("tablet"); c.barre(true); c.colpo("terremoto");
  assert.ok(amb.stato().telefoni.some((t) => t.tipo === "tablet"));
  assert.strictEqual(amb.stato().barreVita, true);
  // e in tre minuti di lotta non compare da sola nessuna arma né esplosione da jetpack
  amb.finestra.__ring.tempo(70);
  amb.avanza(60 * 180, (st) => {
    for (const t of st.telefoni) assert.ok(!["pistola", "spada", "bomba", "duo"].includes(t.tipo), "arma comparsa senza Premium: " + t.tipo);
  });
  dentro(amb);
  // con Premium attivo si apre tutto
  attivo = true;
  assert.notStrictEqual(c.metti("spada"), false);
  assert.notStrictEqual(c.anime(true), false);
  assert.strictEqual(amb.stato().anime, true);
  assert.notStrictEqual(c.gravita("0.45"), false);
  assert.strictEqual(amb.stato().moltG, 0.45);
});

test("sul sito (senza Premium dichiarato) è tutto libero", () => {
  const amb = ambiente();
  amb.avanza(30);
  const c = amb.finestra.__ring.comandi;
  assert.notStrictEqual(c.metti("spada"), false);
  assert.notStrictEqual(c.anime(true), false);
  assert.ok(amb.stato().telefoni.some((t) => t.tipo === "spada"));
});

// --- I personaggi nuovi (02/10/2026): trasformazione, maghi, duellanti ---

test("super guerrieri: la trasformazione accende la prima forma, poi la seconda, e cambiando personaggi finisce", () => {
  let prima = false, seconda = false;
  for (let prova = 0; prova < 5 && !seconda; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.mossa("robot", "trasforma");
    assert.strictEqual(amb.stato().stile, "", "una mossa di prova non deve cambiare lo stile da sola");
    r.comandi.stile("guerrieri");
    r.mossa("robot", "trasforma");
    amb.avanza(110, (s) => { if (s.lottatori[0].forma === 1 && s.lottatori[0].potenziato) { prima = true; return false; } });
    if (!prima) continue;
    for (let i = 0; i < 4 && !seconda; i++) {
      r.mossa("robot", "trasforma");
      amb.avanza(110, (s) => { if (s.lottatori[0].forma === 2) { seconda = true; return false; } });
    }
    dentro(amb);
    if (seconda) {
      r.comandi.stile("");
      assert.strictEqual(amb.stato().lottatori[0].forma, 0);
      assert.strictEqual(amb.stato().lottatori[0].potenziato, false);
      assert.strictEqual(amb.stato().anime, false);
    }
  }
  assert.ok(prima, "la trasformazione non parte");
  assert.ok(seconda, "la seconda forma non arriva");
});

test("super guerrieri: dalla tendina la trasformazione parte e, lottando, prima o poi ci si trasforma da soli", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  r.comandi.colpo("trasforma");
  assert.strictEqual(amb.stato().stile, "guerrieri");
  assert.ok(amb.stato().lottatori.some((f) => f.azione === "trasforma"));
  let daSoli = false;
  for (let prova = 0; prova < 3 && !daSoli; prova++) {
    r.comandi.ricomincia();
    amb.avanza(60 * 240, (s) => { if (s.lottatori.some((f) => f.forma > 0)) { daSoli = true; return false; } });
    dentro(amb);
  }
  assert.ok(daSoli, "in quattro minuti nessuno si è trasformato da solo");
});

test("maghi: lo stile si sceglie e si ricorda; il gelo blocca e poi si scioglie, il rimpicciolimento passa", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  r.comandi.stile("maghi");
  assert.strictEqual(amb.stato().stile, "maghi");
  assert.strictEqual(amb.stato().anime, true, "i maghi usano il motore a energia");
  assert.strictEqual(amb.memoria["mut-ring-stile"], "maghi");
  assert.strictEqual(amb.memoria["mut-ring-anime"], "off");
  r.incanta("mela", "gelo");
  assert.strictEqual(amb.lottatore("mela").gelato, true);
  // (Si aspetta finché si scioglie: l'altro mago può congelarla di nuovo.)
  amb.avanza(60 * 5);
  amb.avanza(60 * 30, (st) => (st.lottatori.find((l) => l.tipo === "mela").gelato ? undefined : false));
  assert.strictEqual(amb.lottatore("mela").gelato, false, "il ghiaccio non si scioglie");
  dentro(amb);
  r.incanta("robot", "piccolo");
  amb.avanza(40);
  assert.ok(amb.lottatore("robot").piccolo && amb.lottatore("robot").scala < 0.7, "non rimpicciolisce");
  // (Si aspetta finché torna: l'altro mago può rimpicciolirlo di nuovo, e i colpi fermano l'azione per qualche fotogramma.)
  amb.avanza(60 * 40, (st) => { const f = st.lottatori.find((l) => l.tipo === "robot"); return f.piccolo || f.scala <= 0.95 ? undefined : false; });
  assert.ok(!amb.lottatore("robot").piccolo && amb.lottatore("robot").scala > 0.95, "non torna grande");
  dentro(amb);
  // Un altro ambiente con lo stile salvato riparte da maghi.
  const amb2 = ambiente({ memoria: { "mut-ring-stile": "maghi" } });
  amb2.avanza(10);
  assert.strictEqual(amb2.stato().stile, "maghi");
});

test("maghi: nel ghiaccio non ci si muove, e un colpo lo manda in pezzi", () => {
  // Il ghiaccio si scioglie da solo dopo 190 fotogrammi: se va in pezzi prima, è stato un colpo.
  let colpito = false;
  for (let prova = 0; prova < 8 && !colpito; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.stile("lame");                     // l'altro ha una lama: prima o poi il colpo arriva
    amb.avanza(60);
    r.incanta("mela", "gelo");
    assert.strictEqual(amb.lottatore("mela").gelato, true);
    let schegge = false;
    amb.avanza(150, (s) => {
      const m = s.lottatori.find((f) => f.tipo === "mela");
      if (m.gelato) assert.strictEqual(m.azione, null, "nel ghiaccio non si agisce");
      if (s.particelleTipi.scheggia) schegge = true;
      if (!m.gelato && schegge) { colpito = true; return false; }
    });
    dentro(amb);
  }
  assert.ok(colpito, "il ghiaccio non è mai andato in pezzi sotto i colpi");
});

test("maghi: dardi, gelo, fulmine e levitazione dalla tendina", () => {
  let dardi = false, gelato = false, fulmine = false, tetto = false, sollevato = false, sceso = false;
  for (let prova = 0; prova < 6 && !(dardi && gelato && fulmine && sollevato && sceso); prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.colpo("dardi");
    assert.strictEqual(amb.stato().stile, "maghi", "una mossa da mago non accende i maghi");
    amb.avanza(60, (s) => { if (s.proiettili > 0) { dardi = true; return false; } });
    for (let i = 0; i < 4 && !gelato; i++) {
      r.comandi.colpo("gelo");
      amb.avanza(120, (s) => { if (s.lottatori.some((f) => f.gelato)) { gelato = true; return false; } });
    }
    r.comandi.colpo("fulmine");
    amb.avanza(90, (s) => { if (s.fulmini > 0) fulmine = true; if (s.danniBordi.includes("tetto")) tetto = true; });
    for (let i = 0; i < 4 && !sceso; i++) {
      r.comandi.colpo("levita");
      amb.avanza(160, (s) => {
        if (s.lottatori.some((f) => f.sollevato)) sollevato = true;
        if (sollevato && !s.lottatori.some((f) => f.sollevato)) { sceso = true; return false; }
      });
    }
    amb.avanza(60 * 4); dentro(amb);
  }
  assert.ok(dardi, "nessun dardo");
  assert.ok(gelato, "il gelo non ha preso nessuno");
  assert.ok(fulmine && tetto, "il fulmine non è caduto dal tetto");
  assert.ok(sollevato && sceso, "la levitazione non alza e non lascia cadere");
});

test("maghi in combattimento libero: incantesimi, e tutto resta stabile", () => {
  const amb = ambiente({ solidi: [[300, 560, 700, 590]] });
  amb.avanza(30);
  amb.finestra.__ring.comandi.stile("maghi");
  let incanti = false, colpi = false;
  amb.avanza(60 * 120, (s) => {
    if (s.proiettili > 0 || s.fulmini > 0 || s.lottatori.some((f) => f.gelato || f.piccolo || f.sollevato)) incanti = true;
    if (s.punteggio.robot + s.punteggio.mela > 0) colpi = true;
  });
  dentro(amb);
  assert.ok(incanti, "in due minuti nessun incantesimo");
  assert.ok(colpi, "in due minuti nessun K.O. fra maghi");
});

test("duellanti: hanno la lama, si colpiscono, lo scatto attraversa l'avversario, la lama lanciata torna", () => {
  let lame = false, passato = false, lanciata = false, tornata = false, danno = false;
  for (let prova = 0; prova < 6 && !(passato && tornata && danno); prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.stile("lame");
    const s0 = amb.stato();
    assert.strictEqual(s0.stile, "lame");
    assert.strictEqual(s0.anime, false, "i duellanti non usano il motore a energia");
    lame = s0.lottatori.every((f) => f.lama);
    // Lo scatto: chi lo fa finisce dall'altra parte.
    for (let i = 0; i < 4 && !passato; i++) {
      const a = amb.lottatore("robot").bacino.x < amb.lottatore("mela").bacino.x;
      r.mossa("robot", "scattoLama");
      amb.avanza(16);
      const b = amb.lottatore("robot").bacino.x < amb.lottatore("mela").bacino.x;
      if (a !== b) passato = true;
      amb.avanza(60, (s) => { if (s.lottatori.some((f) => f.danni > 0) || s.punteggio.robot + s.punteggio.mela > 0) danno = true; });
    }
    r.comandi.colpo("lancio-lama");
    amb.avanza(300, (s) => {
      if (s.lottatori.some((f) => f.lamaLanciata)) lanciata = true;
      if (lanciata && !s.lottatori.some((f) => f.lamaLanciata)) { tornata = true; return false; }
    });
    amb.avanza(60 * 20, (s) => { if (s.lottatori.some((f) => f.danni > 0) || s.punteggio.robot + s.punteggio.mela > 0) danno = true; });
    dentro(amb);
    r.comandi.stile("");
    assert.ok(amb.stato().lottatori.every((f) => !f.lama), "tolto lo stile la lama resta");
  }
  assert.ok(lame, "non hanno la lama");
  assert.ok(passato, "lo scatto non attraversa l'avversario");
  assert.ok(lanciata && tornata, "la lama lanciata non parte o non torna");
  assert.ok(danno, "con le lame nessuno si fa male");
});

test("duellanti: le lame si incrociano; con gli effetti spenti non si stacca niente, accesi sì", () => {
  let pressa = false;
  // (l'incrocio capita di rado, un duello di 12 s su tre circa: col motore del 19/10 e con questo; 10 prove, non 5)
  for (let prova = 0; prova < 10 && !pressa; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.colpo("duello");
    assert.strictEqual(amb.stato().stile, "lame");
    amb.avanza(60 * 12, (s) => { if (s.lottatori.every((f) => f.azione === "pressa")) { pressa = true; return false; } });
    amb.avanza(120); dentro(amb);
  }
  assert.ok(pressa, "le lame non si incrociano");
  const spento = ambiente({ memoria: { "mut-ring-cruento": "off" } });
  spento.avanza(30);
  spento.finestra.__ring.comandi.stile("lame");
  spento.avanza(60 * 60, (s) => {
    assert.strictEqual(s.arti, 0, "un arto staccato con gli effetti spenti");
    assert.ok(!s.lottatori.some((f) => f.tagliata), "mela tagliata con gli effetti spenti");
  });
  dentro(spento);
  let tagli = false;
  for (let prova = 0; prova < 4 && !tagli; prova++) {
    const acceso = ambiente();
    acceso.avanza(30);
    acceso.finestra.__ring.comandi.stile("lame");
    acceso.avanza(60 * 90, (s) => { if (s.arti > 0 || s.lottatori.some((f) => f.tagliata || f.staccati.length)) { tagli = true; return false; } });
    dentro(acceso);
  }
  assert.ok(tagli, "in un minuto e mezzo di lame nessun taglio");
});

test("Premium: maghi, duellanti e le loro mosse sono chiusi come i super guerrieri", () => {
  let attivo = false;
  const chieste = [];
  const premio = { bloccate: { guerrieri: true, armi: true, meteo: true }, attivo: () => attivo, chiedi: (g) => chieste.push(g) };
  const amb = ambiente({ premio, memoria: { "mut-ring-stile": "maghi" } });
  amb.avanza(30);
  const c = amb.finestra.__ring.comandi;
  assert.strictEqual(amb.stato().stile, "", "lo stile a pagamento salvato si riaccende da solo senza Premium");
  assert.strictEqual(c.stile("maghi"), false);
  assert.strictEqual(c.stile("lame"), false);
  for (const mossa of ["trasforma", "gelo", "fulmine", "levita", "scatto-lama", "duello"]) assert.strictEqual(c.colpo(mossa), false, mossa);
  assert.ok(chieste.length === 8 && chieste.every((g) => g === "guerrieri"));
  assert.strictEqual(amb.stato().stile, "");
  attivo = true;
  assert.notStrictEqual(c.stile("lame"), false);
  assert.strictEqual(amb.stato().stile, "lame");
});

// --- 02/10/2026: gambe, piattaforme, gran finale, fumogeni e barattoli ----
function incrociano(a, b, c, d) {                 // i segmenti ab e cd si tagliano?
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b) && o(a, b, c) !== 0 && o(c, d, a) !== 0;
}

test("in piedi su una pagina piena: le gambe non restano incrociate, le ginocchia non si piegano all'indietro, nessuno resta piegato", () => {
  // Una pagina vera: righe di testo, tasti e immagini all'altezza del corpo e della testa.
  const solidi = [[60, 700, 420, 730], [460, 690, 700, 760], [720, 640, 1100, 700], [100, 600, 380, 640], [500, 560, 900, 600], [900, 730, 1180, 770]];
  for (const stile of ["", "guerrieri", "lame"]) {
    const amb = ambiente({ estensione: true, altezza: 800, solidi, memoria: { "mut-ring": "on", "mut-ring-cruento": "off" } });
    amb.avanza(20);
    if (stile) amb.finestra.__ring.comandi.stile(stile);
    let fot = 0, incrociate = 0, ginocchia = 0, piegato = 0, fila = {}, filaMax = 0;
    amb.avanza(60 * 45, (s) => {
      for (const f of s.lottatori) {
        // «In piedi»: non a terra, non in mano a qualcuno, non in volo, non stordito, non nella scena di un colpo finale
        // (lì le pose sono recitate) né dentro il buco nero.
        if (f.inScena || f.fuoriCampo || f.schiacciato > 0) { fila[f.tipo] = 0; continue; }
        if (f.esploso || f.ko > 0 || f.preso || f.tenuto || f.vola || f.scalando || f.stordito > 0 || f.rialzo > 0 || f.inVolo || f.gelato || f.fuori || f.azione === "balla") { fila[f.tipo] = 0; continue; }
        fot++;
        const p = f.punti, gv = f.ginocchiaViste;
        if (Math.hypot(p.piedeA[0] - p.piedeD[0], p.piedeA[1] - p.piedeD[1]) > 5 * s.scala &&
            (incrociano(gv[0], p.piedeA, gv[1], p.piedeD) || incrociano(p.bacino, gv[0], gv[1], p.piedeD) || incrociano(gv[0], p.piedeA, p.bacino, gv[1]))) incrociate++;
        if ([[gv[0], p.piedeA], [gv[1], p.piedeD]].some(([g, pd]) => (g[0] - (p.bacino[0] + pd[0]) / 2) * f.dir < -3 * s.scala)) ginocchia++;
        const storto = Math.abs(Math.atan2(p.collo[0] - p.bacino[0], p.bacino[1] - p.collo[1])) > 0.7 || p.testa[1] > p.collo[1] + 2 * s.scala;
        if (storto) { piegato++; fila[f.tipo] = (fila[f.tipo] || 0) + 1; filaMax = Math.max(filaMax, fila[f.tipo]); } else fila[f.tipo] = 0;
      }
    });
    dentro(amb);
    assert.ok(fot > 600, "quasi mai in piedi (" + fot + ") con lo stile «" + stile + "»");
    // prima della correzione: gambe incrociate 16–55%, ginocchia al contrario 24–61%, piegati fino a 24 secondi di fila
    // (i numeri su 46 pagine vere li dà `node tests/misura-posture.cjs`)
    assert.ok(incrociate / fot < 0.08, "gambe incrociate per il " + Math.round(100 * incrociate / fot) + "% del tempo («" + stile + "»)");
    assert.ok(ginocchia / fot < 0.04, "ginocchia all'indietro per il " + Math.round(100 * ginocchia / fot) + "% del tempo («" + stile + "»)");
    assert.ok(piegato / fot < 0.12, "piegati per il " + Math.round(100 * piegato / fot) + "% del tempo («" + stile + "»)");
    assert.ok(filaMax < 300, "qualcuno resta piegato per " + filaMax + " fotogrammi di fila («" + stile + "»)");
  }
});

test("chi è in piedi passa davanti agli elementi della pagina e ci si posa solo da sopra", () => {
  // Un muro davanti a ciascuno, all'altezza del busto: camminando non ci si ferma né ci si arrampica.
  const amb = ambiente({ solidi: [[560, 640, 640, 756]] });
  amb.avanza(30);
  let scalate = 0;
  amb.avanza(60 * 25, (s) => { if (s.lottatori.some((f) => f.scalando)) scalate++; });
  assert.strictEqual(scalate, 0, "ci si arrampica su un elemento qualunque incontrato camminando");
  dentro(amb);
  // Da sopra invece regge: lasciato cadere sul muro, ci si posa.
  const amb2 = ambiente({ solidi: [[520, 640, 680, 756]] });
  amb2.avanza(30);
  amb2.porta("robot", 600, 520);
  amb2.rilascia(600, 520);
  let sopra = 0;
  amb2.avanza(60 * 2, (s) => { const f = s.lottatori.find((l) => l.tipo === "robot"); if (f.sopraUnElemento && Math.abs(f.base - 640) < 2) sopra++; });
  assert.ok(sopra > 5, "lasciato sopra un elemento, ci è passato attraverso");
});

test("a dieci K.O. la partita finisce: lo sconfitto vola fuori dal ring, il conto riparte da zero e lui rientra", () => {
  for (const stile of ["", "guerrieri"]) {
    const amb = ambiente({ memoria: stile ? { "mut-ring-stile": stile, "mut-ring-anime": "on" } : {} });
    amb.avanza(60);
    const r = amb.finestra.__ring;
    r.punti(9, 4);
    r.ko("mela");
    let s = amb.stato();
    assert.ok(s.finale && s.finale.tipo === "robot" && s.finale.lancio, "il decimo K.O. non apre il finale");
    assert.strictEqual(s.punteggio.robot, 10);
    let volo = 0, uscito = false, sparito = false, rientrato = false;
    amb.avanza(60 * 9, (st) => {
      dentro(amb);
      const m = st.lottatori.find((f) => f.tipo === "mela");
      if (m.fuori) volo++;
      if (st.finale && st.finale.uscito) uscito = true;
      if (uscito && m.esploso) sparito = true;
      if (sparito && !m.esploso) rientrato = true;
    });
    assert.ok(volo > 3 && volo < 90, "il volo fuori dal ring dura " + volo + " fotogrammi");
    assert.ok(uscito && sparito && rientrato, "uscita " + uscito + ", sparito " + sparito + ", rientrato " + rientrato);
    s = amb.stato();
    assert.strictEqual(s.finale, null, "il finale non si chiude");
    assert.ok(s.punteggio.robot + s.punteggio.mela <= 2 && s.punteggio.robot < 10, "il conto non riparte da zero: " + JSON.stringify(s.punteggio));
    amb.avanza(60 * 20); dentro(amb);
    assert.ok(amb.stato().lottatori.every((f) => !f.fuori), "qualcuno resta fuori dal ring");
  }
  // Sotto i dieci non succede niente di speciale.
  const amb = ambiente();
  amb.avanza(60);
  amb.finestra.__ring.punti(3, 4);
  amb.finestra.__ring.ko("mela");
  assert.strictEqual(amb.stato().finale, null);
});

test("il barattolo lanciato libera una creatura che combatte per chi l'ha lanciato e poi se ne va; il fumogeno acceca chi sta nella nube", () => {
  const amb = ambiente();
  amb.avanza(60);
  const r = amb.finestra.__ring;
  // Messi in campo dalla tendina cadono dal cielo e restano interi: si aprono solo se lanciati.
  r.comandi.metti("barattolo-fuoco"); r.comandi.metti("fumogeno");
  amb.avanza(150);
  let s = amb.stato();
  assert.strictEqual(s.telefoni.map((t) => t.tipo).sort().join(","), "barattolo,fumogeno");
  assert.strictEqual(s.creature.length + s.nubi, 0, "un oggetto caduto dal cielo si è aperto da solo");
  // Lanciati: il barattolo si rompe e nasce la creatura del suo elemento, il fumogeno apre la nube.
  const amb1 = ambiente();
  amb1.avanza(60);
  amb1.finestra.__ring.lanciaTelefono(120, 600, 0, 9, "barattolo-acqua");
  amb1.finestra.__ring.lanciaTelefono(1080, 600, 0, 9, "fumogeno");
  amb1.avanza(40);
  s = amb1.stato();
  assert.strictEqual(s.creature.map((c) => c.el).join(","), "acqua", "il barattolo lanciato non libera la sua creatura");
  assert.strictEqual(s.nubi, 1, "il fumogeno lanciato non apre la nube");
  assert.ok(!s.telefoni.some((t) => t.tipo === "barattolo" || t.tipo === "fumogeno"), "l'oggetto aperto resta in giro");
  // Una creatura per parte: quella del robot attacca la mela, e viceversa; quella di nessuno il più vicino.
  r.creatura("fuoco", "robot", 200); r.creatura("acqua", "mela", 1000); r.creatura("scossa", null, 600);
  assert.strictEqual(amb.stato().creature.map((c) => c.el + ":" + c.per).join(" "), "fuoco:robot acqua:mela scossa:null");
  const attacchi = {};
  amb.avanza(60 * 9, (st) => { for (const c of st.creature) if (c.colpo) attacchi[c.el] = 1; dentro(amb); });
  assert.strictEqual(Object.keys(attacchi).sort().join(","), "acqua,fuoco,scossa", "non tutte le creature attaccano");
  // Dopo una decina di secondi se ne vanno (i colpi fermano l'azione per qualche fotogramma: si aspetta con margine).
  amb.avanza(60 * 20, (st) => (st.creature.length ? undefined : false));
  assert.strictEqual(amb.stato().creature.length, 0, "le creature non se ne vanno");
  // il fumogeno: chi è nella nube non vede, tranne chi l'ha lanciato
  const amb2 = ambiente();
  amb2.avanza(60);
  amb2.finestra.__ring.nube(amb2.lottatore("mela").bacino.x, "robot");
  let ciecoMela = 0, ciecoRobot = 0;
  amb2.avanza(60 * 3, (st) => { if (st.lottatori.find((f) => f.tipo === "mela").accecato) ciecoMela++; if (st.lottatori.find((f) => f.tipo === "robot").accecato) ciecoRobot++; });
  assert.ok(ciecoMela > 20, "chi sta nella nube ci vede benissimo");
  assert.strictEqual(ciecoRobot, 0, "il fumogeno acceca anche chi l'ha lanciato");
  amb2.avanza(60 * 8);
  assert.strictEqual(amb2.stato().nubi, 0, "la nube non si dirada");
  assert.ok(!amb2.lottatore("mela").accecato, "accecato per sempre");
});

test("nell'estensione non piovono telefoni: solo fumogeni e barattoli, e con Premium anche le armi", () => {
  const TELEFONI = ["classico", "grande", "pieghevole", "orologio", "tablet", "pc"];
  let attivo = false;
  const premio = { bloccate: { guerrieri: true, armi: true, meteo: true }, attivo: () => attivo, chiedi() {} };
  const amb = ambiente({ estensione: true, premio, memoria: { "mut-ring": "on" } });
  amb.avanza(30);
  const r = amb.finestra.__ring, visti = {};
  r.tempo(75);
  const guarda = (st) => { for (const t of st.telefoni) { visti[t.tipo] = 1; assert.ok(!TELEFONI.includes(t.tipo), "nell'estensione è comparso un telefono: " + t.tipo); } };
  amb.avanza(60 * 60, guarda);
  r.comandi.colpo("telefoni");
  amb.avanza(60 * 8, guarda);
  assert.ok(visti.fumogeno || visti.barattolo, "non cade niente");
  assert.ok(!visti.pistola && !visti.spada && !visti.bomba, "armi senza Premium");
  // la pioggia arriva innescata: si aprono nubi e barattoli
  attivo = true;
  let aperti = 0;
  for (let giro = 0; giro < 4; giro++) {
    r.comandi.colpo("telefoni");
    amb.avanza(60 * 8, (st) => { guarda(st); if (st.nubi || st.creature.length) aperti++; });
  }
  assert.ok(aperti > 0, "nella pioggia di oggetti non si apre niente");
  assert.ok(visti.pistola || visti.spada || visti.bomba, "con Premium nella pioggia non arrivano le armi");
  dentro(amb);
  // sul sito i telefoni restano
  const sito = ambiente();
  sito.avanza(30);
  sito.finestra.__ring.comandi.colpo("telefoni");
  sito.avanza(60 * 4);
  assert.ok(sito.stato().telefoni.some((t) => TELEFONI.includes(t.tipo)), "sul sito la pioggia di telefoni è sparita");
});

test("nessuno resta a terra per sempre: il conto del K.O. riparte anche per chi trema sul posto", () => {
  // Il caso trovato il 02/10/2026: steso nel cratere (tenuto in posa) e rimesso «in volo» da uno
  // scoppio vicino, il corpo tremava sul posto, la velocità non scendeva mai sotto la soglia e il
  // conto alla rovescia non ripartiva: restava in fondo alla pagina finché non lo si prendeva.
  // Col ring di prima succedeva una volta su due.
  let crateri = 0;
  for (let giro = 0; giro < 8; giro++) {
    const amb = ambiente({ memoria: { "mut-ring-anime": "on", "mut-ring-stile": "guerrieri" } });
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.mossa("robot", "avvinghia");
    let nel = false;
    amb.avanza(60 * 6, (s) => { if (s.lottatori.find((f) => f.tipo === "mela").cratere) { nel = true; return false; } });
    if (!nel) continue;
    crateri++;
    amb.avanza(20);
    const m = amb.lottatore("mela");
    r.scoppia(m.bacino.x + 60, m.bacino.y - 10);
    const fermo = {};
    amb.avanza(60 * 20, (s) => {
      for (const f of s.lottatori) {
        const conta = f.ko > 0 && f.ko < 1e5 && !f.esploso && !f.preso && !f.tenuto;
        fermo[f.tipo] = conta && fermo[f.tipo] && fermo[f.tipo].ko === f.ko ? { ko: f.ko, n: fermo[f.tipo].n + 1 } : { ko: f.ko, n: 0 };
        assert.ok(fermo[f.tipo].n < 60 * 6, "a terra col conto fermo da sei secondi: " + f.tipo);
      }
    });
    dentro(amb);
  }
  assert.ok(crateri >= 3, "il cratere non si forma quasi mai: " + crateri);
});

test("gli oggetti entrano anche dai lati, e quelli rimasti dove nessuno arriva scivolano giù", () => {
  // Una pagina con la testata e un titolo larghi quanto la finestra: tutto quello che cade
  // dall'alto ci si ferma sopra. Prima restava lì, e in campo non arrivava più niente.
  for (const estensione of [false, true]) {
    const amb = ambiente({ estensione, solidi: [[0, 60, 1200, 100], [0, 170, 1200, 210]], memoria: { "mut-ring": "on" } });
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.tempo(75);
    let dalLato = 0, dallAlto = 0, inCampo = 0;
    const fermi = new Map();
    amb.avanza(60 * 150, (s) => {
      const aTerra = s.lottatori.every((f) => f.esploso || f.base >= s.pavimento - 1);
      const visti = new Set();
      for (const t of s.telefoni) {
        assert.ok(Number.isFinite(t.x) && Number.isFinite(t.y) && t.x >= 0 && t.x <= s.larghezza && t.y <= s.pavimento + 0.5, "oggetto fuori dalla finestra");
        if ((t.x <= 1 || t.x >= s.larghezza - 1) && t.y > 20) dalLato++;
        if (t.y < 0) dallAlto++;
        if (t.stato === "libero" && t.y > s.pavimento - 40) inCampo++;
        if (aTerra && t.stato === "libero" && t.y < 215) {
          const k = Math.round(t.x) + ":" + Math.round(t.y);
          visti.add(k);
          const n = (fermi.get(k) || 0) + 1;
          fermi.set(k, n);
          assert.ok(n < 60 * 9, "un oggetto resta fermo in alto, dove nessuno arriva");
        }
      }
      for (const k of fermi.keys()) if (!visti.has(k)) fermi.delete(k);
    });
    // (dall'alto ne arriva poco meno di uno su due, a caso: con pochi oggetti capita che entrino tutti dai lati; si guarda ancora)
    if (dallAlto === 0 || dalLato === 0) amb.avanza(60 * 150, (s) => {
      for (const t of s.telefoni) { if (t.y < 0) dallAlto++; if ((t.x <= 1 || t.x >= s.larghezza - 1) && t.y > 20) dalLato++; }
      if (dallAlto > 0 && dalLato > 0) return false;
    });
    assert.ok(dalLato > 0, "nessun oggetto è entrato da un lato");
    assert.ok(dallAlto > 0, "nessun oggetto è caduto dall'alto");
    assert.ok(inCampo > 60, "in campo, all'altezza dei lottatori, non arriva quasi niente");
    dentro(amb);
  }
});

// --- Le novità del 05/10/2026: imprevisti rifatti, lottatori senza gambe, scontro di energie, orda di zombie ---

test("la pioggia arriva in fondo anche con una testata larga quanto la finestra, e non toglie le scintille ai colpi", () => {
  // Il guasto: ogni goccia moriva sul primo elemento che incontrava. Sul sito il primo è la
  // testata, larga quanto la finestra e attaccata al tetto: le gocce duravano un fotogramma e
  // la pioggia, accesa, non si vedeva. In più contavano fra le particelle e ne riempivano l'elenco.
  for (const estensione of [false, true]) {
    const amb = ambiente({ estensione, solidi: [[0, 0, 1200, 64], [300, 500, 700, 540]], memoria: { "mut-ring": "on" } });
    amb.avanza(30);
    const c = amb.finestra.__ring.comandi;
    c.sorprese(false);
    assert.notStrictEqual(c.imprevisto("acquazzone", true), false);
    amb.avanza(60 * 4);
    let s = amb.stato();
    assert.ok(s.piovendo && s.pioggia > 150, "piove poco o niente: " + s.pioggia);
    assert.ok(s.pioggiaInFondo > 40, "le gocce non arrivano in fondo alla finestra: " + s.pioggiaInFondo);
    assert.ok(!s.particelleTipi.pioggia && s.particelle < 150, "la pioggia riempie ancora l'elenco delle particelle");
    assert.ok(s.bagnato > 0.5, "il pavimento non si bagna");
    // dopo un po' il temporale porta i fulmini
    let fulmini = 0;
    amb.avanza(60 * 30, (st) => { fulmini = Math.max(fulmini, st.fulmini); });
    assert.ok(fulmini > 0, "in mezzo minuto di pioggia nemmeno un fulmine");
    dentro(amb);
    c.imprevisto("acquazzone", false);
    amb.avanza(60 * 3);
    s = amb.stato();
    assert.ok(!s.piovendo && s.pioggia === 0, "ha smesso di piovere ma le gocce restano");
  }
});

test("il terremoto si sente e arriva con l'eruzione: scosse, vulcano, lapilli, poi tutto torna fermo", () => {
  // Prima era una spinta di un pixel e mezzo ogni sei fotogrammi, che i muscoli assorbivano.
  let caduti = 0;
  for (let giro = 0; giro < 3; giro++) {
    const amb = ambiente({ solidi: [[300, 500, 700, 540]] });
    amb.avanza(60);
    const r = amb.finestra.__ring, c = r.comandi;
    c.sorprese(false);
    assert.notStrictEqual(c.colpo("terremoto"), false);
    assert.ok(amb.stato().sisma, "il terremoto non parte");
    assert.ok(amb.classi.has("ring-trema"), "la pagina non trema");
    let alto = 0, lapilli = 0, colate = 0, tremato = false, fuoco = false, fuori = false;
    amb.avanza(60 * 11, (s) => {
      if (!s.sisma) return;
      alto = Math.max(alto, s.sisma.alto); lapilli = Math.max(lapilli, s.lapilli); colate = Math.max(colate, s.colate);
      if (s.lottatori.some((f) => f.trema)) tremato = true;
      if (s.lottatori.some((f) => f.ko > 0 || f.stordito > 0)) caduti++;
      if (s.particelleTipi.fuoco > 0) fuoco = true;
      for (const f of s.lottatori) if (!(f.bacino.y <= s.pavimento + 0.01) || !Number.isFinite(f.bacino.x)) fuori = true;
    });
    assert.ok(tremato, "le scosse non arrivano ai lottatori");
    assert.ok(alto > 0.99, "il vulcano non spunta: " + alto);
    assert.ok(lapilli > 0 && fuoco, "il vulcano non erutta");
    assert.ok(colate > 0, "i lapilli non lasciano pozze di lava");
    assert.ok(!fuori, "qualcuno è finito sotto il pavimento");
    amb.avanza(60 * 6);
    const s = amb.stato();
    assert.strictEqual(s.sisma, null, "il terremoto non finisce");
    assert.ok(!amb.classi.has("ring-trema"), "la pagina continua a tremare");
    assert.strictEqual(s.lapilli, 0);
    dentro(amb);
  }
  assert.ok(caduti > 0, "in tre terremoti nessuno ha perso l'equilibrio né si è scottato");
});

test("chi vola non sente le scosse", () => {
  const amb = ambiente();
  amb.avanza(60);
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  r.tempo(70); r.decolla("robot", false);
  amb.avanza(40);
  r.comandi.colpo("terremoto");
  let inVolo = 0, tremaInVolo = 0;
  amb.avanza(100, (s) => { const f = s.lottatori.find((l) => l.tipo === "robot"); if (f.vola) { inVolo++; if (f.trema) tremaInVolo++; } });
  assert.ok(inVolo > 30, "il robot non vola abbastanza a lungo per la prova");
  assert.strictEqual(tremaInVolo, 0, "le scosse arrivano anche a chi vola");
});

test("i meteoriti cadono, si annunciano col mirino, scoppiano e lasciano il segno", () => {
  let sassi = 0, colpiti = 0;
  for (let giro = 0; giro < 3; giro++) {
    const amb = ambiente({ solidi: [[300, 500, 700, 540]] });
    amb.avanza(60);
    const r = amb.finestra.__ring, c = r.comandi;
    c.sorprese(false);
    const danni0 = amb.stato().lottatori.reduce((n, f) => n + f.danni, 0);
    assert.notStrictEqual(c.colpo("meteoriti"), false);
    assert.ok(amb.stato().sciame >= 9, "lo sciame non parte");
    let insieme = 0, grossa = false, bruciature = 0, male = false;
    amb.avanza(60 * 13, (s) => {
      insieme = Math.max(insieme, s.meteore.length); bruciature = Math.max(bruciature, s.bruciature);
      for (const m of s.meteore) {
        if (m.grossa) grossa = true;
        assert.ok(Number.isFinite(m.x) && Number.isFinite(m.y) && m.by <= s.pavimento + 0.5, "meteorite senza un posto dove cadere");
      }
      if (s.lottatori.some((f) => f.ko > 0) || s.lottatori.reduce((n, f) => n + f.danni, 0) > danni0) male = true;
    });
    const s = amb.stato();
    assert.ok(insieme >= 1 && grossa, "non cade niente, o manca il meteorite grosso");
    assert.ok(bruciature >= 3, "gli impatti non lasciano il segno: " + bruciature);
    assert.strictEqual(s.sciame, 0); assert.strictEqual(s.meteore.length, 0);
    if (s.telefoni.some((t) => t.tipo === "sasso")) sassi++;
    if (male) colpiti++;
    dentro(amb);
  }
  assert.ok(colpiti > 0, "tre sciami e mai nessuno colpito o sbalzato");
});

// Quanto sta alto il collo di chi è in piedi: la mediana di un secondo, perché
// un fotogramma solo può cadere su un salto (collo più su) o su una caduta.
function altezzaInPiedi(amb, tipo) {
  const campioni = [];
  amb.avanza(60, (s) => { const f = s.lottatori.find((l) => l.tipo === tipo); if (!f.ko && !f.vola && !f.inVolo) campioni.push(f.base - f.collo.y); });
  campioni.sort((a, b) => a - b);
  return campioni.length ? campioni[Math.floor(campioni.length / 2)] : 46 * amb.stato().scala;
}

test("senza gambe ci si trascina sulle mani o si vola; con una gamba sola si resta in piedi; tornate le gambe ci si rialza", () => {
  // Prima chi perdeva le gambe restava ritto a mezz'aria, sulle gambe che non si vedevano più.
  for (const stile of ["", "lame"]) {
    let colpiDaTerra = 0, bassoTot = 0, nTot = 0;
    for (let giro = 0; giro < 3 && !colpiDaTerra; giro++) {
      const amb = ambiente({ memoria: stile ? { "mut-ring-stile": stile } : {} });
      const r = amb.finestra.__ring;
      r.comandi.sorprese(false);
      const alto = altezzaInPiedi(amb, "robot");
      assert.ok(alto > 40 * amb.stato().scala, "in piedi il collo dovrebbe stare in alto: " + alto);
      // (prima si rimette a posto: una gamba persa nella lotta di prima tornerebbe da sola dopo sette secondi, «CLICK!»)
      r.riattacca("robot");
      r.stacca("robot", ["gA", "gD"], "striscia");
      let punti = amb.stato().punteggio.robot, danni = amb.lottatore("mela").danni, rientrato = false;
      amb.avanza(60 * 25, (s) => {
        const f = s.lottatori.find((l) => l.tipo === "robot"), m = s.lottatori.find((l) => l.tipo === "mela");
        // (esploso o volato fuori dalla pagina rientra intero, con le gambe: quel giro finisce lì)
        if (f.esploso) { rientrato = true; return false; }
        assert.strictEqual(f.gambe, 0);
        if (!f.ko && !f.vola && !f.inVolo && f.forza >= 1) { nTot++; if (f.base - f.collo.y < alto * 0.6) bassoTot++; }
        if (s.punteggio.robot > punti || m.danni > danni) { if (f.striscia) colpiDaTerra++; }
        punti = s.punteggio.robot; danni = m.danni;
      });
      dentro(amb);
      if (rientrato) continue;
      // tornate le gambe, in un paio di secondi è di nuovo in piedi
      r.riattacca("robot");
      let ritto = false;
      // (se le gambe tornano mentre è in volo col jetpack, prima finisce il volo: fino a nove secondi)
      amb.avanza(60 * 12, (s) => { const f = s.lottatori.find((l) => l.tipo === "robot"); if (!f.ko && !f.vola && f.forza >= 1 && f.base - f.collo.y > alto * 0.8) { ritto = true; return false; } });
      assert.ok(ritto, "riavute le gambe non si rialza");
    }
    assert.ok(nTot > 200 && bassoTot / nTot > 0.7, "senza gambe non sta per terra (" + stile + "): " + bassoTot + "/" + nTot);
    assert.ok(colpiDaTerra > 0, "da terra non riesce mai a colpire (" + stile + ")");
  }
  // in volo
  const amb = ambiente();
  amb.avanza(60);
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  r.stacca("mela", ["gA", "gD"], "vola");
  let vola = false;
  amb.avanza(60 * 3, (s) => { if (s.lottatori.find((l) => l.tipo === "mela").vola) vola = true; });
  assert.ok(vola, "senza gambe, col piano di volare, non decolla");
  // una gamba sola: in piedi, saltellando
  const una = ambiente();
  una.finestra.__ring.comandi.sorprese(false);
  const alto = altezzaInPiedi(una, "robot");
  una.finestra.__ring.stacca("robot", ["gA"]);
  // (un salto o un calcio già partiti quando la gamba si stacca finiscono: contano quelli cominciati dopo)
  let su = 0, n = 0, calci = 0, inCorso = true;
  una.avanza(60 * 15, (s) => {
    const f = s.lottatori.find((l) => l.tipo === "robot");
    assert.strictEqual(f.gambe, 1);
    if (f.azione !== "calcio" && f.azione !== "salto") inCorso = false;
    else if (!inCorso) calci++;
    if (!f.ko && !f.vola && !f.inVolo && f.forza >= 1 && !f.scalando) { n++; if (f.base - f.collo.y > alto * 0.75) su++; }
  });
  assert.ok(n > 100 && su / n > 0.7, "con una gamba sola non resta in piedi: " + su + "/" + n);
  assert.strictEqual(calci, 0, "con una gamba sola non si tirano calci né si salta");
  dentro(una);
});

test("senza braccia niente pugni: calci e testate", () => {
  const amb = ambiente();
  amb.avanza(60);
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  r.stacca("robot", ["A", "D"]);
  const viste = {};
  amb.avanza(60 * 40, (s) => { const f = s.lottatori.find((l) => l.tipo === "robot"); if (f.azione) viste[f.azione] = true; });
  for (const no of ["pugno", "diretto", "montante", "presa", "para"]) assert.ok(!viste[no], "senza braccia ha fatto: " + no);
  assert.ok(viste.testata || viste.calcio, "senza braccia non attacca più");
  dentro(amb);
});

// Fa partire lo scontro a comando e aspetta che finisca: restituisce com'è andata (o null).
function scontro(prepara, durante) {
  const amb = ambiente({ memoria: { "mut-ring-stile": "guerrieri" } });
  amb.avanza(40);
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  if (prepara(r, amb) === false) return null;
  r.comandi.colpo("scontro");
  let partito = false, max = null, danni = null;
  amb.avanza(60 * 14, (s) => {
    if (s.sfida) {
      if (!partito) danni = s.lottatori.map((f) => f.danni);
      partito = true; max = s.sfida;
      if (durante) durante(r, s);
    } else if (partito) return false;
  });
  const s = amb.stato();
  if (!partito || s.sfida || !s.ultimaSfida) return null;
  dentro(amb);
  return Object.assign({ fiatoInizio: max, danniPrima: danni, stato: s }, s.ultimaSfida);
}
// Riprova se uno dei due ha mollato per un colpo arrivato da fuori (un telefono in testa).
function scontroPulito(prepara, durante) {
  for (let i = 0; i < 6; i++) { const e = scontro(prepara, durante); if (e && e.come !== "molla") return e; }
  assert.fail("lo scontro di energie non parte, o finisce sempre perché uno molla");
}

test("scontro di energie: a parità di spinta vince chi ha più energia, e chi perde paga", () => {
  for (const [robot, mela, atteso] of [[100, 50, "robot"], [50, 100, "mela"]]) {
    const e = scontroPulito((r) => { r.energia("robot", robot); r.energia("mela", mela); });
    assert.strictEqual(e.tipo, "onda");
    assert.strictEqual(e.vince, atteso, "con " + robot + " contro " + mela + " ha vinto " + e.vince + " (" + e.come + ")");
    assert.ok(e.strattoni[atteso === "robot" ? 0 : 1] > e.strattoni[atteso === "robot" ? 1 : 0], "chi ha più fiato non ha dato più strattoni");
    // chi perde prende il colpo (uno, o due se travolto, o va K.O.), chi vince niente
    const perde = e.stato.lottatori.find((f) => f.tipo !== atteso), i = e.stato.lottatori.indexOf(perde);
    const vince = e.stato.lottatori.find((f) => f.tipo === atteso), j = e.stato.lottatori.indexOf(vince);
    assert.ok(perde.danni > e.danniPrima[i] || e.stato.punteggio[atteso] > 0 || perde.ko > 0, "chi ha perso non ha pagato");
    assert.strictEqual(vince.danni, e.danniPrima[j], "chi ha vinto si è fatto male");
  }
});

test("scontro di energie: a parità di energia vince chi spinge di più (il trasformato), anche se risponde", () => {
  for (const forte of ["robot", "mela"]) {
    const e = scontroPulito((r, amb) => {
      r.mossa(forte, "trasforma");
      let fatto = false;
      amb.avanza(60 * 4, (s) => { if (s.lottatori.find((f) => f.tipo === forte).potenziato) { fatto = true; return false; } });
      if (!fatto) return false;
      amb.avanza(60);
      assert.ok(Math.abs(r.spinta(forte) / r.spinta(forte === "robot" ? "mela" : "robot") - 1.3) < 0.31, "la spinta del trasformato non è quella delle regole");
      r.energia("robot", 80); r.energia("mela", 80);
    });
    assert.strictEqual(e.vince, forte, "a pari energia ha vinto il più debole (" + e.come + ", u=" + e.u.toFixed(2) + ")");
  }
});

test("scontro di energie: il tifo conta, e le regole danno sempre lo stesso esito", () => {
  // Stessa energia, stessa spinta: senza tifo finisce sempre allo stesso modo...
  const esiti = new Set();
  for (let i = 0; i < 3; i++) { const e = scontroPulito((r) => { r.energia("robot", 70); r.energia("mela", 70); }); esiti.add(String(e.vince)); }
  assert.strictEqual(esiti.size, 1, "a parità di tutto l'esito cambia da una volta all'altra: " + Array.from(esiti).join(", "));
  // ...ma col pubblico che tifa per la mela vince lei, anche partendo con meno energia.
  const e = scontroPulito((r) => { r.energia("robot", 80); r.energia("mela", 60); }, (r, s) => { if (s.sfida.t % 6 === 0) assert.ok(r.tifa("mela"), "il tifo non arriva"); });
  assert.strictEqual(e.vince, "mela", "col tifo non è cambiato niente");
  assert.ok(e.tifo[1] > 10 && e.tifo[0] === 0);
});

test("quando uno carica un colpo d'energia l'altro prova a caricare lo stesso, e i due colpi si scontrano", () => {
  for (const [stile, mossa] of [["guerrieri", "onda"], ["maghi", "onda"], ["guerrieri", "sfera"]]) {
    // La risposta è una scelta col caso dentro (dal 74% in su, se è in condizione di
    // rispondere): si contano parecchie prove e si chiede che non sia un'eccezione.
    let prove = 0, risposte = 0, scontri = 0;
    for (let giro = 0; giro < 24; giro++) {
      const amb = ambiente({ memoria: { "mut-ring-stile": stile } });
      amb.avanza(40);
      const r = amb.finestra.__ring;
      r.comandi.sorprese(false);
      const prima = amb.stato().lottatori;
      if (prima.some((f) => f.ko || f.vola || f.stordito) || Math.abs(prima[0].bacino.x - prima[1].bacino.x) < 110 * amb.stato().scala) continue;
      r.energia("mela", 90);
      if (!r.mossa("robot", mossa)) continue;
      prove++;
      let risposto = false, scontro = false;
      amb.avanza(mossa === "sfera" ? 60 * 6 : 60 * 2, (s) => {
        const m = s.lottatori.find((f) => f.tipo === "mela");
        if (m.azione === mossa && m.risposta) risposto = true;
        if (s.sfida) scontro = true;
      });
      if (risposto) risposte++;
      if (scontro) scontri++;
      dentro(amb);
    }
    assert.ok(prove >= 12, "troppo poche prove valide: " + prove);
    assert.ok(risposte >= prove * 0.35, stile + "/" + mossa + ": l'altro risponde troppo di rado: " + risposte + "/" + prove);
    assert.ok(scontri >= risposte * 0.6, stile + "/" + mossa + ": i due colpi non si scontrano: " + scontri + "/" + risposte);
  }
});

test("colpi uguali che si incontrano a mezz'aria si annullano", () => {
  let annullati = 0;
  for (let giro = 0; giro < 6 && !annullati; giro++) {
    const amb = ambiente({ memoria: { "mut-ring-stile": "guerrieri" } });
    amb.avanza(40);
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false);
    r.energia("mela", 90);
    r.mossa("robot", "raffica"); r.mossa("mela", "raffica");
    let max = 0, scesi = false;
    amb.avanza(90, (s) => { if (s.proiettili < max - 1) scesi = true; max = Math.max(max, s.proiettili); if (s.lottatori.some((f) => f.danni > 0)) return; });
    const s = amb.stato();
    // tutte e due le raffiche partite e nessuno colpito: si sono mangiate a vicenda
    if (max >= 4 && scesi && s.lottatori.every((f) => f.danni === 0 && !f.ko)) annullati++;
  }
  assert.ok(annullati > 0, "due raffiche una contro l'altra arrivano sempre a segno");
});

test("orda di zombie: tregua, spalle a spalla, ci si copre; finita l'orda si ricomincia", () => {
  for (const stile of ["", "guerrieri"]) {
    const amb = ambiente({ memoria: stile ? { "mut-ring-stile": stile } : {} });
    amb.avanza(60);
    const r = amb.finestra.__ring, c = r.comandi;
    c.sorprese(false);
    const punti = JSON.stringify(amb.stato().punteggio);
    r.orda(2, 7 + stile.length);                       // due ondate, come quando arriva a sorpresa (lì sono tre)
    assert.ok(amb.stato().orda, "l'orda non parte");
    // durante la tregua un colpo dell'uno non fa niente all'altro
    assert.strictEqual(r.colpo("robot", "mela"), 0, "durante la tregua i due si fanno ancora male");
    assert.strictEqual(r.colpo("mela", "robot"), 0);
    let lotta = 0, spalle = 0, insieme = 0, uccisi = 0, festa = false, aTerra = 0, inCoppia = 0;
    amb.avanza(60 * 90, (s) => {
      if (!s.orda) return false;
      if (s.orda.fase === "festa") { festa = true; return; }
      if (s.orda.fase !== "lotta") return;
      lotta++; uccisi = s.orda.uccisi;
      insieme = Math.max(insieme, s.orda.zombie.filter((z) => z.stato !== "giu").length);
      const [x, y] = s.lottatori, sin = x.cx <= y.cx ? x : y, des = sin === x ? y : x;
      if (x.ko || y.ko) aTerra++;
      else if (x.coppia || y.coppia) inCoppia++;                 // una mossa in coppia: stanno collaborando lo stesso
      else if (Math.abs(x.cx - y.cx) < 56 * s.scala && sin.dir === -1 && des.dir === 1) spalle++;
      for (const z of s.orda.zombie) assert.ok(Number.isFinite(z.x) && z.x >= 0 && z.x <= s.larghezza, "zombie fuori dalla finestra");
    });
    const s = amb.stato();
    assert.strictEqual(s.orda, null, "l'orda non finisce mai");
    assert.ok(festa, "finita l'orda non si festeggia");
    // I guerrieri li abbattono a raffiche appena spuntano: in piedi nello stesso momento ne restano meno.
    assert.ok(insieme >= (stile ? 2 : 3), "arrivano troppo pochi zombie insieme: " + insieme);
    assert.ok(uccisi >= 8, "ne abbattono troppo pochi: " + uccisi);
    // Con le mosse in coppia (05/10/2026) la formazione si rompe e si rifà di continuo: misurato su 40 orde,
    // spalle a spalla o in una mossa in coppia per il 66% del tempo in mediana, mai sotto il 35%.
    assert.ok(spalle + inCoppia > (lotta - aTerra) * 0.25, "non stanno quasi mai spalle a spalla: " + spalle + "+" + inCoppia + "/" + (lotta - aTerra));
    assert.ok(spalle > (lotta - aTerra) * 0.12, "spalle a spalla non ci stanno più: " + spalle + "/" + (lotta - aTerra));
    assert.strictEqual(JSON.stringify(s.punteggio), punti, "i morsi degli zombie hanno cambiato il punteggio della partita");
    dentro(amb);
    // finita la tregua i colpi tornano a contare
    amb.avanza(30);
    let conta = 0;
    for (let i = 0; i < 8 && !conta; i++) { conta = r.colpo("robot", "mela"); amb.avanza(20); }
    assert.ok(conta > 0, "finita l'orda i due non si fanno più male");
  }
});

test("l'alleato a terra viene coperto e aiutato a rialzarsi", () => {
  let aiutati = 0;
  for (let giro = 0; giro < 6 && !aiutati; giro++) {
    const amb = ambiente();
    amb.avanza(60);
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false);
    r.orda(0, 11 + giro);
    // il tempo di mettersi spalle a spalla
    amb.avanza(60 * 3);
    const [x0, y0] = amb.stato().lottatori;
    if (x0.ko || y0.ko || Math.abs(x0.cx - y0.cx) > 60 * amb.stato().scala) continue;
    // la mela va al tappeto: da sola ci resterebbe almeno 110 fotogrammi
    r.ko("mela");
    assert.ok(amb.lottatore("mela").ko >= 110);
    let vicino = 0, n = 0, durata = 0;
    amb.avanza(60 * 8, (s) => {
      const m = s.lottatori.find((f) => f.tipo === "mela"), rb = s.lottatori.find((f) => f.tipo === "robot");
      if (!s.orda || s.orda.fase !== "lotta" || !(m.ko > 0)) return false;
      durata++;
      if (!rb.ko) { n++; if (Math.abs(rb.cx - m.bacino.x) < 70 * s.scala) vicino++; }
    });
    if (n > 10 && vicino / n > 0.5 && durata < 100) aiutati++;
    dentro(amb);
  }
  assert.ok(aiutati > 0, "con l'alleato a terra l'altro non gli resta accanto, o non lo aiuta a rialzarsi prima");
});

test("Premium: meteoriti e orda stanno col meteo, il terremoto con l'eruzione resta libero", () => {
  const chieste = [];
  const premio = { bloccate: { guerrieri: true, armi: true, meteo: true }, attivo: () => false, chiedi: (g) => chieste.push(g) };
  const amb = ambiente({ premio, estensione: true, memoria: { "mut-ring": "on" } });
  amb.avanza(30);
  const c = amb.finestra.__ring.comandi;
  assert.strictEqual(c.colpo("meteoriti"), false);
  assert.strictEqual(c.colpo("zombie"), false);
  assert.strictEqual(c.colpo("scontro"), false);
  assert.deepStrictEqual(chieste, ["meteo", "meteo", "guerrieri"]);
  let s = amb.stato();
  assert.ok(!s.sciame && !s.orda && !s.sfida);
  assert.notStrictEqual(c.colpo("terremoto"), false);
  assert.ok(amb.stato().sisma, "il terremoto, che è gratis, non parte");
  // e a sorpresa, senza Premium, non arrivano né sciami né orde né temporali
  amb.finestra.__ring.tempo(61);
  amb.avanza(60 * 240, (st) => { assert.ok(!st.sciame && !st.orda && !st.piovendo, "imprevisto a pagamento arrivato a sorpresa senza Premium"); });
  dentro(amb);
});

test("l'orda arriva a ondate generate: stesso seme stessa ondata, semi diversi ondate diverse, e crescono", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  const tipi = new Set(), temi = new Set(), arrivi = new Set();
  for (const seme of [1, 2, 3, 99]) {
    let prima = 0;
    for (let n = 1; n <= 12; n++) {
      const a = r.ricettaOndata(n, seme), b = r.ricettaOndata(n, seme);
      assert.deepStrictEqual(a, b, "lo stesso seme deve dare la stessa ondata");
      assert.ok(a.coda.length >= 3 && a.coda.length <= 34, "ondata " + n + " di " + a.coda.length);
      assert.ok(a.insieme >= 5 && a.insieme <= 10);
      if (n === 1) { prima = a.coda.length; assert.ok(a.coda.every((v) => /^(lento|svelto)/.test(v)), "alla prima ondata arrivano già i tipi difficili: " + a.coda); }
      if (n === 12) assert.ok(a.coda.length > prima, "le ondate non crescono");
      temi.add(a.tema); arrivi.add(a.arrivo);
      for (const v of a.coda) tipi.add(v.replace(/[<>].*/, ""));
    }
  }
  assert.notDeepStrictEqual(r.ricettaOndata(5, 1), r.ricettaOndata(5, 2), "semi diversi danno la stessa ondata");
  assert.ok(tipi.size >= 5, "pochi tipi di zombie: " + [...tipi]);
  assert.ok(temi.size >= 3 && arrivi.size >= 3, "ondate tutte uguali: " + [...temi] + " / " + [...arrivi]);
});

test("ondate: fra una e l'altra c'è una pausa, il conto sale, a comando non finiscono e il primato resta", () => {
  const memoria = {};
  const amb = ambiente({ memoria });
  amb.avanza(60);
  const r = amb.finestra.__ring, c = r.comandi;
  c.sorprese(false);
  c.anime(true);                                     // i super guerrieri reggono qualche ondata
  amb.avanza(30);
  assert.notStrictEqual(c.colpo("zombie"), false);
  let s = amb.stato();
  assert.ok(s.orda && s.orda.ondate === 0, "dalla tendina l'orda deve essere senza fine");
  assert.ok(s.orda.ondata <= 1);
  let pause = 0, massima = 1, tipi = new Set(), prima = "lotta";
  amb.avanza(60 * 150, (st) => {
    if (!st.orda || st.orda.fase === "festa") return false;
    if (st.orda.fase === "pausa" && prima !== "pausa") pause++;
    prima = st.orda.fase;
    massima = Math.max(massima, st.orda.ondata);
    for (const z of st.orda.zombie) tipi.add(z.tipo);
    if (st.orda.superate >= 3) return false;
  });
  s = amb.stato();
  assert.ok(massima >= 2 && pause >= 1, "non si arriva mai alla seconda ondata: " + massima + " (pause " + pause + ")");
  assert.ok(s.primatoOrda >= 1 && memoria["mut-ring-ondate"] === String(s.primatoOrda), "il primato delle ondate non resta: " + s.primatoOrda + " / " + memoria["mut-ring-ondate"]);
  // un altro clic sullo stesso tasto la chiude
  if (s.orda && s.orda.fase !== "festa") { c.colpo("zombie"); assert.strictEqual(amb.stato().orda.fase, "festa"); }
  amb.avanza(60 * 6);
  assert.strictEqual(amb.stato().orda, null, "chiusa a mano, l'orda non se ne va");
  dentro(amb);
});

test("controller ad angolo: sta nell'angolo in basso a destra, comanda il personaggio scelto e lo cambia", () => {
  const memoria = {};
  const amb = ambiente({ memoria });
  amb.avanza(60);
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  let s = amb.stato();
  assert.strictEqual(s.radiale.aperto, false, "il controller parte chiuso");
  // chiuso, un clic nell'angolo non è suo
  let e = amb.premi(s.larghezza - 20, amb.pavimento - 20); amb.rilascia(0, 0);
  assert.ok(!e.bloccato);
  r.radiale(true);
  assert.strictEqual(memoria["mut-ring-radiale"], "on");
  amb.avanza(40);
  s = amb.stato();
  const g = s.radiale;
  assert.strictEqual(g.x, s.larghezza, "non è attaccato al bordo destro");
  assert.strictEqual(g.y, amb.pavimento, "non è appoggiato in basso");
  assert.strictEqual(g.spicchi.length, 8);
  // un quarto di giro e basta: tutti gli spicchi stanno dentro l'angolo
  for (const q of g.spicchi) assert.ok(q.x < g.x && q.y < g.y && q.x > g.x - g.largo && q.y > g.y - g.largo, "spicchio fuori dall'angolo");
  assert.strictEqual(g.voci.join(), "pugno,calcio,montante,presa,para,salto,jet,lancia");
  // un clic su uno spicchio: il robot (è lui il primo che si comanda) fa quella mossa, e il clic non passa alla pagina
  let fatto = false;
  for (let giro = 0; giro < 20 && !fatto; giro++) {
    amb.avanza(50);
    const st = amb.stato(), para = st.radiale.voci.indexOf("para");
    if (!st.radiale.accese[para]) continue;
    e = amb.premi(g.spicchi[para].x, g.spicchi[para].y); amb.rilascia(0, 0);
    assert.ok(e.bloccato, "il clic sul controller arriva alla pagina");
    assert.strictEqual(amb.lottatore("robot").azione, "para");
    fatto = true;
  }
  assert.ok(fatto, "il robot non è mai stato in grado di parare");
  // una mossa da vicino chiesta da lontano: prima ci va, poi colpisce
  let arrivato = false;
  for (let giro = 0; giro < 12 && !arrivato; giro++) {
    r.sposta("robot", 200); r.sposta("mela", 900);
    amb.avanza(30);
    if (!r.ordina("robot", "pugno")) continue;
    assert.strictEqual(amb.lottatore("robot").ordine, "pugno", "da lontano il pugno deve restare in sospeso");
    amb.avanza(260, (st) => { const f = st.lottatori.find((l) => l.tipo === "robot"); if (f.azione === "pugno") { arrivato = Math.abs(f.cx - st.lottatori.find((l) => l.tipo === "mela").cx) < 70 * st.scala; return false; } });
  }
  assert.ok(arrivato, "chiesto da lontano, il pugno non arriva mai a segno");
  // il ritratto nell'angolo: un clic e si comanda l'altro
  e = amb.premi(g.x - 15, g.y - 15); amb.rilascia(g.x - 15, g.y - 15);
  assert.ok(e.bloccato);
  assert.strictEqual(amb.stato().radiale.chi, "mela");
  // trascinato oltre metà finestra passa nell'angolo di sinistra
  amb.premi(g.x - 15, g.y - 15); amb.muovi(g.x - 200, g.y - 40); amb.muovi(100, g.y - 40); amb.rilascia(100, g.y - 40);
  s = amb.stato();
  assert.strictEqual(s.radiale.lato, "sx"); assert.strictEqual(s.radiale.x, 0); assert.strictEqual(s.radiale.chi, "mela");
  for (const q of s.radiale.spicchi) assert.ok(q.x > 0 && q.x < s.radiale.largo && q.y < s.radiale.y);
  r.radiale(false);
  assert.strictEqual(memoria["mut-ring-radiale"], "off");
  dentro(amb);
});

test("controller: le mosse sono quelle dei personaggi scelti, quelle a energia si spengono se l'energia non basta", () => {
  // Ci sono tutte le mosse della tendina: la presa a distanza, il lampo e l'autodistruzione
  // dei guerrieri, la sparizione e le magie del 10/10/2026 dei maghi, l'incrocio di lame dei duellanti.
  // (dal 16/10/2026 i maghi hanno anche la respinta)
  // (e dal 16/10/2026 tutti hanno la parata, per il parry anche senza tastiera)
  const attese = { guerrieri: 13, maghi: 15, lame: 9 }, devono = { guerrieri: ["telecinesi", "lampo", "avvinghia"], maghi: ["teletrasporto", "falene", "catene", "stelle", "smeraldo", "respinta"], lame: ["duello"] };
  for (const stile of Object.keys(attese)) {
    const amb = ambiente({ memoria: { "mut-ring-stile": stile, "mut-ring-radiale": "on" } });
    amb.avanza(60);
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false);
    let s = amb.stato();
    assert.strictEqual(s.radiale.aperto, true, "il controller non si ricorda di essere aperto");
    assert.strictEqual(s.radiale.voci.length, attese[stile], stile);
    for (const id of devono[stile]) assert.ok(s.radiale.voci.indexOf(id) >= 0, stile + ": nel controller manca " + id);
    assert.strictEqual(s.radiale.spicchi.filter((q) => q.giro === 1).length, Math.ceil(attese[stile] * 0.58));
    // tutti dentro l'angolo, nessuno sopra un altro
    for (const q of s.radiale.spicchi) assert.ok(q.x < s.radiale.x && q.y < s.radiale.y && q.x > s.radiale.x - s.radiale.largo && q.y > s.radiale.y - s.radiale.largo, "spicchio fuori dall'angolo");
    for (let i = 0; i < s.radiale.spicchi.length; i++) for (let j = 0; j < i; j++) {
      const a = s.radiale.spicchi[i], b = s.radiale.spicchi[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 24 * s.scala, stile + ": due spicchi troppo vicini per cliccarli");
    }
    if (stile === "lame") continue;
    const onda = s.radiale.voci.indexOf("onda");
    let provato = false;
    for (let giro = 0; giro < 20 && !provato; giro++) {
      r.sposta("robot", 300); r.sposta("mela", 800);
      amb.avanza(40);
      const f = amb.lottatore("robot");
      if (f.ko || f.azione === "onda" || amb.stato().sfida) continue;
      r.energia("robot", 0);
      assert.strictEqual(amb.stato().radiale.accese[onda], false, stile + ": senza energia l'onda deve restare spenta");
      assert.strictEqual(r.ordina("robot", "onda"), false);
      r.energia("robot", 100);
      if (!amb.stato().radiale.accese[onda]) continue;
      const q = amb.stato().radiale.spicchi[onda];
      amb.premi(q.x, q.y); amb.rilascia(0, 0);
      assert.strictEqual(amb.lottatore("robot").azione, "onda", stile + ": con l'energia piena l'onda non parte");
      provato = true;
    }
    assert.ok(provato, stile + ": non si è mai potuta provare l'onda");
    amb.avanza(400);
    dentro(amb);
  }
});

test("controller durante l'orda: i comandi valgono contro gli zombie, mai contro l'alleato", () => {
  const amb = ambiente();
  amb.avanza(60);
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  r.radiale(true);
  r.orda(0, 5);
  amb.avanza(60 * 4);
  let colpi = 0;
  for (let giro = 0; giro < 30; giro++) {
    amb.avanza(25);
    const s = amb.stato();
    if (!s.orda || s.orda.fase !== "lotta") break;
    assert.strictEqual(s.radiale.voci.indexOf("presa"), -1, "durante la tregua la presa (che è sull'alleato) non va offerta");
    assert.ok(s.radiale.voci.indexOf("cavallina") >= 0, "durante la tregua il controller deve offrire le mosse in coppia");
    if (r.ordina("robot", "pugno")) colpi++;
    assert.strictEqual(r.colpo("robot", "mela"), 0, "comandato a mano, il robot fa male all'alleato");
  }
  assert.ok(colpi > 0, "durante l'orda il controller non comanda mai");
  dentro(amb);
});

test("controller: la presa a distanza c'è e afferra l'altro da lontano; durante la tregua resta spenta", () => {
  let presi = 0, prove = 0;
  for (let giro = 0; giro < 10 && presi < 2; giro++) {
    const amb = ambiente({ memoria: { "mut-ring-stile": "guerrieri" } });
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false);
    amb.avanza(60);
    r.sposta("robot", 300); r.sposta("mela", 800); r.energia("robot", 100);
    amb.avanza(3);
    const g = amb.stato().radiale, k = g.voci.indexOf("telecinesi");
    if (!g.accese[k]) continue;
    r.radiale(true); amb.avanza(30);
    const q = amb.stato().radiale.spicchi[k];
    amb.premi(q.x, q.y); amb.rilascia(0, 0);
    if (amb.lottatore("robot").azione !== "telecinesi") continue;
    prove++;
    let preso = false;
    amb.avanza(150, (s) => { if (s.lottatori.find((f) => f.tipo === "mela").tenuto) { preso = true; return false; } });
    if (preso) presi++;
    amb.avanza(300); dentro(amb);
  }
  assert.ok(prove >= 2, "la presa a distanza dal controller non parte: " + prove);
  assert.ok(presi >= 1, "la presa a distanza non afferra mai: " + presi + "/" + prove);
  // senza energia è spenta; durante l'orda sparisce (è una mossa sull'altro, che ora è un alleato) e al suo posto ci sono le mosse in coppia
  const amb = ambiente({ memoria: { "mut-ring-stile": "guerrieri" } });
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(60);
  r.energia("robot", 10);
  let s = amb.stato();
  assert.strictEqual(s.radiale.accese[s.radiale.voci.indexOf("telecinesi")], false);
  r.orda(0, 9); amb.avanza(90); r.energia("robot", 100);
  s = amb.stato();
  for (const id of ["telecinesi", "avvinghia", "teletrasporto"]) assert.strictEqual(s.radiale.voci.indexOf(id), -1, id + " offerta durante la tregua");
  for (const id of ["cavallina", "trottola", "insieme", "bolide"]) assert.ok(s.radiale.voci.indexOf(id) >= 0, id + " manca dal controller durante la tregua");
  assert.strictEqual(s.radiale.voci.length, s.radiale.accese.length);
});

test("l'orda arriva da sola, col suo orologio: non nel primo minuto e mezzo, ma entro pochi minuti sì", () => {
  // Riccardo, 05/10/2026: «l'ondata di zombie non arriva mai». Era pescata una volta su dieci fra gli imprevisti.
  let arrivate = 0;
  for (let giro = 0; giro < 3; giro++) {
    const amb = ambiente();
    let quando = -1, n = 0;
    amb.avanza(60 * 190, (s) => { n++; if (s.orda) { quando = n / 60; return false; } });
    const s = amb.stato();
    if (!s.orda) continue;
    arrivate++;
    assert.ok(quando >= 88, "l'orda è arrivata troppo presto: " + quando.toFixed(0) + " s");
    assert.strictEqual(s.orda.ondate, 3, "a sorpresa le ondate sono tre");
    assert.strictEqual(s.evento, "zombie");
    // finita, non ne riparte subito un'altra
    amb.avanza(60 * 150, (st) => (st.orda ? undefined : false));
    if (amb.stato().orda) continue;                    // tre ondate lunghe: capita
    amb.avanza(60 * 60, (st) => { assert.ok(!st.orda, "finita un'orda ne è ripartita subito un'altra"); });
    dentro(amb);
  }
  assert.ok(arrivate >= 2, "in tre minuti di lotta l'orda non arriva: " + arrivate + "/3");
  // con le sorprese spente non arriva
  const amb = ambiente();
  amb.finestra.__ring.comandi.sorprese(false);
  amb.avanza(60 * 200, (s) => { assert.ok(!s.orda, "orda a sorpresa con le sorprese spente"); });
});

test("orda: con tutti e due a terra ci si rialza di scatto due volte; alla terza l'orda ha vinto", () => {
  // Prima finiva alla prima caduta in due, spesso già alla seconda ondata: «c'è solo la prima ondata».
  const amb = ambiente();
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  amb.avanza(60);
  r.orda(0, 3);
  amb.avanza(120);
  assert.strictEqual(amb.stato().orda.vite, 3);
  for (const attese of [2, 1]) {
    // giù tutti e due, e ci restano: dopo un secondo e mezzo scatta la riscossa
    let n = 0;
    amb.avanza(60 * 6, (s) => {
      if (!s.orda || s.orda.vite === attese) return false;
      for (const f of s.lottatori) if (!f.ko) r.ko(f.tipo);
      n++;
    });
    let s = amb.stato();
    assert.ok(s.orda && s.orda.fase !== "festa", "alla caduta numero " + (3 - attese) + " l'orda è finita");
    assert.strictEqual(s.orda.vite, attese);
    assert.ok(n >= 85, "la riscossa è scattata troppo presto: " + n);
    // si rialzano subito, e gli zombie vicini sono stati buttati indietro
    let inPiedi = false;
    amb.avanza(60, (st) => { if (st.lottatori.every((f) => !f.ko)) { inPiedi = true; return false; } });
    assert.ok(inPiedi, "dopo la riscossa non si rialzano");
  }
  amb.avanza(60 * 6, (s) => { if (!s.orda || s.orda.fase === "festa") return false; for (const f of s.lottatori) if (!f.ko) r.ko(f.tipo); });
  assert.ok(!amb.stato().orda || amb.stato().orda.fase === "festa", "finite le vite l'orda non finisce");
  amb.avanza(60 * 5);
  assert.strictEqual(amb.stato().orda, null);
  dentro(amb);
});

test("orda: se i due finiscono su un altro piano, gli zombie rispuntano lì", () => {
  // Buttati giù da un elemento della pagina restavano sotto, e gli zombie sopra, fermi fino allo scadere dell'ondata.
  let traslochi = 0;
  for (let giro = 0; giro < 4 && !traslochi; giro++) {
    const amb = ambiente({ solidi: [[250, 420, 950, 450]] });
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false);
    amb.avanza(60);
    // tutti e due a terra, e l'orda comincia lì
    amb.porta("robot", 520, amb.pavimento - 60, 12); amb.rilascia(520, amb.pavimento - 60);
    amb.porta("mela", 640, amb.pavimento - 60, 12); amb.rilascia(640, amb.pavimento - 60);
    amb.avanza(90);
    r.orda(0, 4 + giro);
    amb.avanza(150);
    let s = amb.stato();
    if (!s.orda || Math.abs(s.orda.base - amb.pavimento) > 2) continue;
    // li si porta sopra l'elemento
    amb.porta("robot", 520, 360, 14); amb.rilascia(520, 360);
    amb.porta("mela", 660, 360, 14); amb.rilascia(660, 360);
    let su = false;
    amb.avanza(60 * 5, (st) => { if (st.orda && Math.abs(st.orda.base - 420) < 3) { su = true; return false; } });
    if (!su) continue;
    s = amb.stato();
    assert.ok(s.orda.traslochi >= 1);
    assert.ok(s.orda.l >= 250 && s.orda.r <= 950, "l'orda non si è stretta sull'elemento");
    for (const z of s.orda.zombie) if (z.stato !== "giu") assert.ok(z.x >= 250 && z.x <= 950, "uno zombie è rimasto fuori dall'elemento");
    traslochi++;
    // e lassù si continua a combattere
    const prima = s.orda.uccisi;
    amb.avanza(60 * 25, (st) => (st.orda && st.orda.uccisi > prima + 1 ? false : undefined));
    assert.ok(amb.stato().orda && amb.stato().orda.uccisi > prima, "dopo il trasloco non si abbatte più nessuno");
    dentro(amb);
  }
  assert.ok(traslochi > 0, "l'orda non ha mai seguito i due sull'altro piano");
});

test("scontro di energie: spuntano due tasti, e martellando quello di chi parte sfavorito lo si fa vincere", () => {
  // senza tasti: con 50 contro 100 vince la mela
  const senza = scontroPulito((r) => { r.energia("robot", 50); r.energia("mela", 100); });
  assert.strictEqual(senza.vince, "mela");
  // col tasto del robot cliccato cinque volte al secondo vince lui
  let tasti = null, bloccati = 0, clic = 0;
  const amb0 = { premi: null };
  const e = scontroPulito((r, amb) => { amb0.amb = amb; r.energia("robot", 50); r.energia("mela", 100); tasti = null; bloccati = 0; clic = 0; }, (r, s) => {
    if (!s.sfida.tasti.length) return;
    if (!tasti) {
      tasti = s.sfida.tasti;
      assert.strictEqual(tasti.length, 2);
      assert.ok(tasti[0].x < tasti[1].x, "il tasto di sinistra deve stare a sinistra");
      for (const t of tasti) assert.ok(t.x - t.r >= 0 && t.x + t.r <= s.larghezza && t.y - t.r >= 0 && t.y + t.r <= s.pavimento, "tasto fuori dalla finestra");
      assert.ok(tasti[1].x - tasti[0].x > tasti[0].r * 2, "i due tasti si sovrappongono");
    } else {
      // una volta messi non si spostano: si devono poter cliccare in fretta
      assert.ok(Math.abs(s.sfida.tasti[0].x - tasti[0].x) < 0.5 && Math.abs(s.sfida.tasti[0].y - tasti[0].y) < 0.5, "il tasto si sposta durante lo scontro");
    }
    if (s.sfida.t % 12 === 0) {
      const sinistra = s.sfida.sinistra === "robot" ? 0 : 1;
      const ev = amb0.amb.premi(tasti[sinistra].x, tasti[sinistra].y); amb0.amb.rilascia(tasti[sinistra].x, tasti[sinistra].y);
      clic++; if (ev.bloccato) bloccati++;
    }
  });
  assert.ok(clic >= 5 && bloccati === clic, "i clic sul tasto arrivano alla pagina: " + bloccati + "/" + clic);
  assert.strictEqual(e.vince, "robot", "martellando il tasto non si vince (" + e.come + ", " + clic + " clic)");
  assert.ok(e.tifo[e.stato.ultimaSfida ? 0 : 0] + e.tifo[1] === clic, "non tutti i clic sono diventati tifo");
});

// --- Mosse in coppia durante l'orda (05/10/2026) ---------------------------
// Riccardo: «nella modalità zombie non devono stare solo spalla a spalla,
// devono avere collaborazioni dinamiche». I due in formazione, con gli zombie
// addosso, e la mossa data a comando.
function inFormazione(seme, stile) {
  const amb = ambiente({ memoria: stile ? { "mut-ring-stile": stile } : {} });
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(60);
  r.sposta("robot", 560); r.sposta("mela", 640);
  r.orda(0, seme); amb.avanza(60); r.coppiaAttesa(1e6);       // da soli non ne fanno: le comanda la prova
  for (let i = 0; i < 400; i++) {
    amb.avanza(1);
    const s = amb.stato();
    if (!s.orda || s.orda.fase !== "lotta") continue;
    if (Math.abs(s.lottatori[0].cx - s.lottatori[1].cx) < 60 * s.scala && s.lottatori.every((f) => !f.ko && !f.inVolo && !f.coppia)) {
      const cx = (s.lottatori[0].cx + s.lottatori[1].cx) / 2;
      for (const [tipo, dx] of [["lento", 110], ["lento", 130], ["svelto", 150], ["lento", 185], ["lento", -40], ["lento", 44]]) r.zombie(tipo, cx + dx);
      return amb;
    }
  }
  return null;
}
const saluteOrda = (s) => s.orda.zombie.reduce((t, z) => t + (z.stato !== "giu" ? z.hp : 0), 0) - s.orda.uccisi * 100;

test("orda, mosse in coppia: cavallina, cambio di lato, colpo insieme e palla di cannone fanno quello che dicono", () => {
  const fatte = { cavallina: 0, trottola: 0, insieme: 0, bolide: 0 };
  for (const tipo of Object.keys(fatte)) {
    for (let k = 0; k < 4 && fatte[tipo] < 2; k++) {
      const amb = inFormazione(3 + k);
      if (!amb) continue;
      const r = amb.finestra.__ring;
      if (!r.coppia(tipo, "robot")) continue;
      const s0 = amb.stato(), punti = JSON.stringify(s0.punteggio), salute0 = saluteOrda(s0);
      const robot0 = s0.lottatori.find((f) => f.tipo === "robot"), mela0 = s0.lottatori.find((f) => f.tipo === "mela");
      assert.ok(s0.lottatori.some((f) => f.coppia), tipo + ": partita, ma nessuno la sta facendo");
      let alto = 0, lontano = 0, durata = 0, morsi = 0;
      const danni0 = robot0.danni + mela0.danni;
      amb.avanza(120, (s) => {
        const f = s.lottatori.find((l) => l.tipo === "robot");
        if (!s.orda || !s.lottatori.some((l) => l.coppia)) return false;
        durata++;
        alto = Math.max(alto, f.alto / s.scala); lontano = Math.max(lontano, Math.abs(f.cx - robot0.cx) / s.scala);
        morsi = Math.max(morsi, s.lottatori[0].danni + s.lottatori[1].danni - danni0);
        for (const l of s.lottatori) assert.ok(Number.isFinite(l.cx + l.bacino.x + l.bacino.y), tipo + ": coordinate non finite");
      });
      const s1 = amb.stato(), robot1 = s1.lottatori.find((f) => f.tipo === "robot"), mela1 = s1.lottatori.find((f) => f.tipo === "mela");
      assert.ok(durata >= 20 && durata < 110, tipo + ": dura " + durata + " fotogrammi");
      assert.strictEqual(morsi, 0, tipo + ": durante la mossa in coppia gli zombie mordono lo stesso");
      assert.strictEqual(JSON.stringify(s1.punteggio), punti, tipo + ": ha cambiato il punteggio della partita");
      assert.ok(s1.orda && s1.orda.coppie[tipo] === 1, tipo + ": non viene contata");
      const scambiati = (robot0.cx < mela0.cx) !== (robot1.cx < mela1.cx);
      if (tipo === "cavallina") {
        assert.ok(alto > 30, "cavallina: non salta sopra il compagno (alto " + alto.toFixed(0) + ")");
        assert.ok(scambiati && lontano > 60, "cavallina: non atterra dall'altra parte del compagno");
        assert.ok(saluteOrda(s1) < salute0, "cavallina: atterrando non colpisce nessuno");
        assert.notStrictEqual(s1.orda.latiDi.robot, s0.orda.latiDi.robot, "cavallina: i lati da tenere non si scambiano");
      } else if (tipo === "trottola") {
        assert.ok(scambiati, "cambio di lato: i due non si scambiano di posto");
        assert.notStrictEqual(s1.orda.latiDi.robot, s0.orda.latiDi.robot, "cambio di lato: i lati da tenere non si scambiano");
        assert.strictEqual(s1.orda.latiDi.robot, -s1.orda.latiDi.mela);
      } else if (tipo === "insieme") {
        assert.ok(!scambiati, "colpo insieme: i due si sono scambiati di posto");
        assert.ok(saluteOrda(s1) < salute0, "colpo insieme: non fa male a nessuno zombie");
      } else {
        assert.ok(lontano > 120, "palla di cannone: chi viene lanciato non va lontano (" + lontano.toFixed(0) + ")");
        assert.ok(saluteOrda(s1) < salute0, "palla di cannone: non travolge nessuno zombie");
      }
      amb.avanza(240); dentro(amb);
      fatte[tipo]++;
    }
    assert.ok(fatte[tipo] >= 2, tipo + ": a comando non parte quasi mai (" + fatte[tipo] + ")");
  }
});

test("orda, mosse in coppia: i due le fanno da soli, e durante la tregua il controller le comanda", () => {
  // da soli
  let fatte = 0, tipi = {};
  for (let k = 0; k < 4 && fatte < 3; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(60); r.orda(0, 20 + k);
    amb.avanza(60 * 50, (s) => { if (!s.orda) return false; });
    const s = amb.stato();
    if (s.orda) for (const t in s.orda.coppie) { fatte += s.orda.coppie[t]; tipi[t] = 1; }
    dentro(amb);
  }
  assert.ok(fatte >= 3, "da soli non fanno quasi mai una mossa in coppia: " + fatte);
  assert.ok(Object.keys(tipi).length >= 2, "da soli fanno sempre la stessa: " + Object.keys(tipi));
  // dal controller: lo spicchio «Cavallina» c'è, si accende quando si può e il clic la fa partire
  let partite = 0;
  for (let k = 0; k < 5 && !partite; k++) {
    const amb = inFormazione(11 + k);
    if (!amb) continue;
    const r = amb.finestra.__ring;
    r.radiale(true); amb.avanza(30);
    let g = amb.stato().radiale;
    const i = g.voci.indexOf("cavallina");
    assert.ok(i >= 0, "nel controller, durante la tregua, manca la cavallina");
    // lo spicchio si accende quando i due sono pronti (in piedi, vicini, non storditi da un morso)
    for (let n = 0; n < 240 && !g.accese[i]; n++) { amb.avanza(1); g = amb.stato().radiale; }
    if (!g.accese[i]) continue;
    amb.premi(g.spicchi[i].x, g.spicchi[i].y); amb.rilascia(0, 0);
    amb.avanza(8);
    if (amb.stato().lottatori.some((f) => f.coppia === "cavallina" || f.coppia === "sgabello")) partite++;
  }
  assert.ok(partite > 0, "dal controller la cavallina non parte");
  // fuori dalla tregua le mosse in coppia non ci sono
  const amb = ambiente();
  amb.avanza(60);
  assert.strictEqual(amb.stato().radiale.voci.indexOf("cavallina"), -1);
  assert.strictEqual(amb.finestra.__ring.coppia("cavallina", "robot"), false, "la mossa in coppia parte anche senza orda");
});

// --- Buco nero (05/10/2026) -------------------------------------------------
// Riccardo: «buco nero che risucchia tutto quello che c'è in zona e lo spawna
// dall'altra parte dello schermo».
test("buco nero: risucchia un lottatore e lo fa uscire dall'altra parte dello schermo, senza toccare il punteggio", () => {
  let passati = 0;
  for (let k = 0; k < 4; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(60);
    r.sposta("robot", 300); r.sposta("mela", 1040); amb.avanza(5);
    const f0 = amb.lottatore("robot");
    // una volta all'altezza del busto, una volta più in alto: chi è a terra lì sotto viene preso lo stesso
    r.buco(f0.cx + 30, f0.bacino.y - (k % 2 ? 60 * amb.stato().scala : 10));
    const s0 = amb.stato();
    assert.ok(s0.buco && s0.buco.fase === "apre", "il buco nero non si apre");
    assert.ok(s0.buco.uscita.x > s0.larghezza / 2 && Math.abs(s0.buco.uscita.x - s0.buco.x) > 300, "l'uscita non è dall'altra parte dello schermo");
    let dentroPer = 0, entrato = null, uscito = null, n = 0, chiuso = -1;
    amb.avanza(60 * 14, (s) => {
      n++;
      const f = s.lottatori.find((l) => l.tipo === "robot");
      assert.ok(Number.isFinite(f.cx + f.bacino.x + f.bacino.y), "coordinate non finite");
      if (f.fuoriCampo) { dentroPer++; if (!entrato) entrato = { punti: JSON.stringify(s.punteggio), ko: f.ko }; }
      else if (entrato && !uscito) uscito = { x: f.bacino.x, y: f.bacino.y, punti: JSON.stringify(s.punteggio) };
      if (!s.buco) { chiuso = n; return false; }
    });
    const s = amb.stato();
    assert.ok(chiuso > 0 && chiuso < 60 * 13, "il buco nero non si chiude");
    assert.ok(s.lottatori.every((f) => !f.fuoriCampo), "qualcuno è rimasto dentro il buco nero");
    if (entrato) {
      passati++;
      assert.ok(dentroPer >= 10 && dentroPer < 120, "dentro il buco per " + dentroPer + " fotogrammi");
      assert.ok(uscito, "entrato e mai uscito");
      assert.ok(uscito.x > s.larghezza / 2 + 100, "esce dalla stessa parte: x " + Math.round(uscito.x));
      assert.ok(uscito.y > 0 && uscito.y < s.pavimento, "esce fuori dalla finestra");
      assert.strictEqual(uscito.punti, entrato.punti, "passare nel buco nero ha cambiato il punteggio");
    }
    amb.avanza(200); dentro(amb);
  }
  assert.ok(passati >= 3, "il lottatore accanto al buco non viene quasi mai risucchiato: " + passati + "/4");
});

test("buco nero: passano anche oggetti e zombie; a comando si apre e si richiude, e nessuno resta dentro", () => {
  // un oggetto per aria accanto al buco
  let oggetti = 0;
  for (let k = 0; k < 3 && !oggetti; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(60);
    r.sposta("robot", 150); r.sposta("mela", 250);
    const i = r.lanciaTelefono(600, 400, 0, 0, "classico");
    r.buco(620, 400);
    let p = 0;
    amb.avanza(60 * 13, (s) => { if (!s.buco) return false; p = s.buco.passati; });
    const t = amb.stato().telefoni[i];
    if (p >= 1 && t && Math.abs(t.x - 620) > 250) oggetti++;
    dentro(amb);
  }
  assert.ok(oggetti > 0, "l'oggetto accanto al buco non passa dall'altra parte");
  // gli zombie
  let zombie = 0;
  for (let k = 0; k < 3 && !zombie; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(60);
    r.sposta("robot", 300); r.sposta("mela", 380);
    r.orda(0, 7 + k); amb.avanza(90);
    const s0 = amb.stato();
    for (const dx of [0, 14, 30]) r.zombie("lento", 900 + dx);
    r.buco(910, s0.pavimento - 40);
    let p = 0, sinistra = false;
    amb.avanza(60 * 13, (s) => {
      if (!s.buco) return false;
      p = s.buco.passati;
      if (s.orda) for (const z of s.orda.zombie) { assert.ok(Number.isFinite(z.x) && z.x >= 0 && z.x <= s.larghezza, "zombie fuori dalla finestra"); }
    });
    if (p >= 1) zombie++;
    dentro(amb);
  }
  assert.ok(zombie > 0, "gli zombie accanto al buco non vengono risucchiati");
  // a comando: si apre vicino ai due, e ricliccando si chiude subito lasciando uscire chi c'era
  for (let k = 0; k < 6; k++) {
    const amb = ambiente(k % 2 ? { memoria: { "mut-ring-stile": "guerrieri" } } : {});
    const r = amb.finestra.__ring, c = r.comandi;
    c.sorprese(false); amb.avanza(60 * (1 + k));
    c.colpo("buco");
    const s0 = amb.stato();
    assert.ok(s0.buco, "a comando il buco nero non si apre");
    assert.ok(s0.lottatori.some((f) => Math.abs(f.cx - s0.buco.x) < 200 * s0.scala), "a comando si apre lontano da tutti e due");
    let dentroQualcuno = false;
    amb.avanza(60 + k * 40, (s) => { if (s.lottatori.some((f) => f.fuoriCampo)) { dentroQualcuno = true; return false; } });
    c.colpo("buco");
    let s = amb.stato();
    assert.strictEqual(s.buco, null, "ricliccando il buco nero non si chiude");
    assert.ok(s.lottatori.every((f) => !f.fuoriCampo), "chiuso il buco, qualcuno è rimasto dentro" + (dentroQualcuno ? " (c'era)" : ""));
    amb.avanza(240, (st) => { for (const f of st.lottatori) assert.ok(Number.isFinite(f.cx + f.bacino.x + f.bacino.y), "coordinate non finite"); });
    dentro(amb);
  }
});

test("buco nero: arriva anche da solo, la prima volta poco dopo il primo minuto", () => {
  // Come per l'orda: un imprevisto nuovo che non si vede mai non serve a niente.
  let visti = 0;
  for (let giro = 0; giro < 3 && visti < 2; giro++) {
    const amb = ambiente();
    let n = 0, quando = -1;
    amb.avanza(60 * 260, (s) => { n++; if (s.buco) { quando = n / 60; return false; } });
    if (quando < 0) continue;
    visti++;
    assert.ok(quando >= 70, "il buco nero arriva troppo presto: " + quando.toFixed(0) + " s");
    amb.avanza(60 * 12);
    assert.strictEqual(amb.stato().buco, null, "arrivato a sorpresa, non si chiude più");
    dentro(amb);
  }
  assert.ok(visti >= 2, "in quattro minuti il buco nero non arriva quasi mai: " + visti);
});

// --- Colpo finale (05/10/2026) ----------------------------------------------
// Riccardo: «un sistema di fatality con mosse finali e animazioni particolari
// quando l'avversario ha poca vita, casuale una volta ogni 3 round».
test("colpo finale: ogni scena fa buio, conta un K.O. solo e lascia tutti nella finestra", () => {
  for (const [stile, tipo] of [["", "orbita"], ["", "flipper"], ["", "schiacciata"], ["", "sferona"], ["", "meteora"],
                               ["guerrieri", "onda"], ["maghi", "statua"], ["maghi", "smeraldo"], ["lame", "taglio"]]) {
    let fatte = 0;
    for (let k = 0; k < 4 && fatte < 2; k++) {
      const amb = ambiente({ memoria: stile ? { "mut-ring-stile": stile } : {} });
      const r = amb.finestra.__ring;
      r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50);
      let partita = false;
      for (let i = 0; i < 200 && !partita; i++) { amb.avanza(3); r.roundFatale(false); partita = r.fatale("robot", tipo); }   // solo quello chiesto dalla prova
      if (!partita) continue;
      const s0 = amb.stato(), punti = s0.punteggio.robot + s0.punteggio.mela, robotPunti = s0.punteggio.robot;
      assert.strictEqual(s0.fataliFatti, 0);
      assert.ok(s0.fatale && s0.fatale.tipo === tipo && s0.fatale.fase === "annuncio" && s0.fatale.da === "robot" && s0.fatale.a === "mela", tipo + ": la scena non parte");
      const dx0 = Math.sign(s0.lottatori.find((f) => f.tipo === "mela").cx - s0.lottatori.find((f) => f.tipo === "robot").cx);
      const fasi = [];
      let n = 0, buio = 0, minY = 1e9, minX = 1e9, maxX = -1e9, salto = 0, piatto = 0, gelo = false, oltre = false, colpiInScena = 0;
      amb.avanza(60 * 12, (s) => {
        n++;
        const F = s.fatale;
        if (!F) return false;
        if (fasi[fasi.length - 1] !== F.fase) fasi.push(F.fase);
        const m = s.lottatori.find((f) => f.tipo === "mela"), rb = s.lottatori.find((f) => f.tipo === "robot");
        assert.ok(Number.isFinite(m.bacino.x + m.bacino.y + rb.bacino.x + rb.bacino.y + m.cx + rb.cx), tipo + ": coordinate non finite");
        assert.ok(m.bacino.x >= 0 && m.bacino.x <= s.larghezza && m.bacino.y <= s.pavimento + 1, tipo + ": la vittima esce dalla finestra (" + Math.round(m.bacino.x) + ", " + Math.round(m.bacino.y) + ")");
        if (tipo !== "orbita") assert.ok(m.bacino.y >= 0, tipo + ": la vittima esce dall'alto");
        assert.ok(rb.bacino.y >= 0 && rb.bacino.y <= s.pavimento + 1, tipo + ": chi colpisce esce dalla finestra");
        assert.ok(s.punteggio.robot + s.punteggio.mela - punti <= 1, tipo + ": la scena conta più di un K.O.");
        buio = Math.max(buio, s.fataleBuio); minY = Math.min(minY, m.bacino.y); minX = Math.min(minX, m.bacino.x); maxX = Math.max(maxX, m.bacino.x);
        salto = Math.max(salto, rb.alza / s.scala); piatto = Math.max(piatto, m.schiacciato); gelo = gelo || m.gelato;
        if (Math.sign(m.cx - rb.cx) === -dx0) oltre = true;
        // durante la scena i colpi normali non contano
        if (n % 20 === 5 && !F.contato) colpiInScena += r.colpo("robot", "mela") + r.colpo("mela", "robot");
      });
      const s = amb.stato();
      assert.strictEqual(s.fatale, null, tipo + ": la scena non finisce");
      assert.strictEqual(fasi.join(">"), "annuncio>mossa>fine", tipo + ": fasi " + fasi.join(">"));
      assert.ok(n > 100 && n < 420, tipo + ": dura " + n + " fotogrammi");
      assert.ok(buio > 0.3, tipo + ": la scena non si oscura");
      assert.strictEqual(colpiInScena, 0, tipo + ": durante la scena i colpi normali contano");
      assert.strictEqual(s.punteggio.robot, robotPunti + 1, tipo + ": non vale un K.O. per chi la fa");
      assert.strictEqual(s.punteggio.robot + s.punteggio.mela, punti + 1, tipo + ": K.O. contati " + (s.punteggio.robot + s.punteggio.mela - punti));
      assert.strictEqual(s.fataliFatti, 1);
      if (tipo === "orbita") assert.ok(minY < 0, "in orbita: non esce dall'alto");
      if (tipo === "flipper") assert.ok(maxX - minX > s.larghezza * 0.7, "flipper: non rimbalza da un bordo all'altro (" + Math.round(minX) + ".." + Math.round(maxX) + ")");
      if (tipo === "schiacciata") assert.ok(salto > 30 && piatto > 0, "schiacciata: salto " + salto.toFixed(0) + ", schiacciato " + piatto);
      if (tipo === "onda") assert.ok(minX < 90 * s.scala || maxX > s.larghezza - 90 * s.scala, "onda finale: non lo porta fino al bordo");
      if (tipo === "statua") assert.ok(gelo, "statua: non lo gela");
      if (tipo === "taglio") assert.ok(oltre, "taglio netto: chi colpisce non passa dall'altra parte");
      // poi tutto torna com'era: luce, vittima in piedi e intera, nessuno fuori (e niente altro colpo finale nel frattempo)
      amb.avanza(500, () => { r.roundFatale(false); });
      const s2 = amb.stato(), m2 = s2.lottatori.find((f) => f.tipo === "mela"), r2 = s2.lottatori.find((f) => f.tipo === "robot");
      assert.ok(s2.fataleBuio < 0.03, tipo + ": resta buio");
      assert.ok(!m2.fatVola && !m2.schiacciato && !r2.alza, tipo + ": la vittima resta com'era nella scena");
      if (tipo === "sferona" || tipo === "meteora") assert.ok(s.danniStriscia >= 2 && s.bruciature >= 2, tipo + ": la pagina non si rompe");
      dentro(amb);
      fatte++;
    }
    assert.ok(fatte >= 2, tipo + ": la scena non parte quasi mai (" + fatte + ")");
  }
});

test("colpo finale: tocca a un round su tre, a caso; quello non usato resta buono", () => {
  const amb = ambiente();
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(30);
  r.roundFatale(false);
  const buoni = [];
  for (let i = 0; i < 60; i++) {
    r.ko(i % 2 ? "robot" : "mela");
    if (amb.stato().fataleRound) { buoni.push(i); r.roundFatale(false); }      // come se fosse stato usato
  }
  assert.ok(buoni.length >= 19 && buoni.length <= 21, "su 60 round, quelli buoni sono " + buoni.length);
  const passi = {};
  for (let i = 1; i < buoni.length; i++) { const d = buoni[i] - buoni[i - 1]; passi[d] = 1; assert.ok(d >= 1 && d <= 5, "fra due round buoni ne passano " + d); }
  assert.ok(Object.keys(passi).length >= 2, "il round buono cade sempre allo stesso posto: non è a caso");
  // quello non usato resta buono, e uno uscito nel frattempo resta a credito: alla lunga è sempre uno su tre
  const amb2 = ambiente();
  const r2 = amb2.finestra.__ring;
  r2.comandi.sorprese(false); amb2.avanza(30);
  r2.roundFatale(true);
  let usati = 0;
  for (let i = 0; i < 60; i++) {
    r2.ko(i % 2 ? "robot" : "mela");
    assert.ok(i >= 12 || amb2.stato().fataleRound, "il round buono non usato è andato perso");
    if (i >= 12 && amb2.stato().fataleRound) { usati++; r2.roundFatale(false); }
  }
  assert.ok(usati >= 17 && usati <= 20, "dopo dodici round a vuoto, su 48 se ne usano " + usati);
});

test("colpo finale: nel round buono il colpo che chiuderebbe diventa la mossa finale; negli altri round mai", () => {
  let conFinale = 0, prove = 0;
  for (let k = 0; k < 8 && conFinale < 3; k++) {
    const amb = ambiente(k % 2 ? { memoria: { "mut-ring-stile": "lame" } } : {});
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(40);
    r.roundFatale(true);
    prove++;
    let visto = false;
    amb.avanza(60 * 40, (s) => {
      if (s.fatale) visto = true;
      if (s.punteggio.robot + s.punteggio.mela > 0) return false;
    });
    amb.avanza(60 * 8, (s) => { if (!s.fatale) return false; });
    const s = amb.stato();
    if (visto && s.fataliFatti === 1) { conFinale++; assert.strictEqual(s.punteggio.robot + s.punteggio.mela, 1); }
    dentro(amb);
  }
  assert.ok(conFinale >= 3, "nel round buono il primo K.O. è quasi sempre un K.O. normale: " + conFinale + "/" + prove);
  // negli altri round: mai
  const amb = ambiente();
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(40);
  r.roundFatale(false);
  let ko = 0;
  amb.avanza(60 * 70, (s) => { r.roundFatale(false); assert.strictEqual(s.fatale, null, "colpo finale in un round che non è quello buono"); ko = Math.max(ko, s.punteggio.robot + s.punteggio.mela); });
  assert.ok(ko >= 1, "in settanta secondi nessun K.O.");
  assert.strictEqual(amb.stato().fataliFatti, 0);
});

test("colpo finale: non sul punto che chiude la partita, non durante orda o buco nero; se si afferra uno dei due salta", () => {
  // sul punto partita
  let provato = false;
  for (let k = 0; k < 5 && !provato; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(40);
    for (let i = 0; i < 9; i++) { r.ko("mela"); r.roundFatale(false); }
    assert.strictEqual(amb.stato().punteggio.robot, 9);
    for (let i = 0; i < 400 && !provato; i++) {
      amb.avanza(3); r.roundFatale(false);
      const s = amb.stato();
      if (s.punteggio.robot !== 9 || s.punteggio.mela >= 9) break;
      assert.strictEqual(r.fatale("robot"), false, "colpo finale sul punto che chiude la partita");
      if (r.fatale("mela")) provato = true;                    // l'altro, che non è sul punto partita, può
    }
  }
  assert.ok(provato, "non si è mai arrivati a provare il punto partita");
  // durante l'orda e col buco nero aperto
  {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(40);
    r.orda(0, 3);
    amb.avanza(240, () => { assert.strictEqual(r.fatale("robot"), false, "colpo finale durante l'orda"); assert.strictEqual(r.fatale("mela"), false); });
  }
  {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(40);
    r.buco(900, 200);
    amb.avanza(240, (s) => { if (!s.buco) return false; assert.strictEqual(r.fatale("robot"), false, "colpo finale col buco nero aperto"); });
  }
  // un buco nero aperto addosso a scena iniziata non la disturba: chi è in scena non viene risucchiato
  let conBuco = 0;
  for (let k = 0; k < 5 && conBuco < 2; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50);
    let partita = false;
    for (let i = 0; i < 200 && !partita; i++) { amb.avanza(3); r.roundFatale(false); partita = r.fatale("robot", k % 2 ? "orbita" : "schiacciata"); }
    if (!partita) continue;
    const punti = amb.stato().punteggio.robot;
    amb.avanza(8);
    const m = amb.lottatore("mela");
    r.buco(m.bacino.x + 10, m.bacino.y - 20);
    amb.avanza(60 * 10, (s) => {
      if (!s.fatale) return false;
      assert.ok(s.lottatori.every((f) => !f.fuoriCampo), "risucchiato durante il colpo finale");
      for (const f of s.lottatori) assert.ok(f.bacino.y <= s.pavimento + 1 && (f.bacino.y >= 0 || f.fatVola), "fuori dalla finestra durante il colpo finale col buco aperto");
    });
    const s = amb.stato();
    assert.strictEqual(s.fatale, null);
    assert.strictEqual(s.punteggio.robot, punti + 1, "col buco nero aperto la scena non arriva in fondo");
    assert.strictEqual(s.fataliFatti, 1);
    conBuco++;
  }
  assert.ok(conBuco >= 2, "colpo finale col buco nero: mai provato");
  // afferrato a metà dell'annuncio: la scena salta, niente K.O., e il round resta buono
  let saltate = 0;
  for (let k = 0; k < 6 && saltate < 2; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50);
    let partita = false;
    for (let i = 0; i < 200 && !partita; i++) { amb.avanza(3); r.roundFatale(false); partita = r.fatale("robot", "schiacciata"); }
    if (!partita) continue;
    const punti = JSON.stringify(amb.stato().punteggio);
    amb.avanza(6);
    const m = amb.lottatore("mela");
    amb.premi(m.bacino.x, m.bacino.y - 8);
    amb.muovi(m.bacino.x + 6, m.bacino.y - 14);
    amb.avanza(4);
    const s = amb.stato();
    if (!s.lottatori.find((f) => f.tipo === "mela").preso) { amb.rilascia(0, 0); continue; }
    assert.strictEqual(s.fatale, null, "afferrata la vittima, la scena va avanti");
    assert.strictEqual(JSON.stringify(s.punteggio), punti, "scena saltata, ma il K.O. è contato");
    assert.strictEqual(s.fataliFatti, 0);
    assert.strictEqual(s.fataleRound, true, "scena saltata: il round buono è andato perso");
    amb.rilascia(m.bacino.x + 6, m.bacino.y - 14);
    amb.avanza(200); dentro(amb);
    saltate++;
  }
  assert.ok(saltate >= 2, "non si riesce ad afferrare la vittima durante l'annuncio: " + saltate);
});

test("colpo finale: il tasto del menu lo fa partire appena i due sono in piedi e vicini, ed è gratis", () => {
  const premio = { bloccate: { guerrieri: true, armi: true, meteo: true }, attivo: () => false, chiedi: () => {} };
  let partiti = 0;
  for (let k = 0; k < 5; k++) {
    const amb = ambiente(k === 0 ? { premio, estensione: true, memoria: { "mut-ring": "on" } } : k % 2 ? { memoria: { "mut-ring-stile": "maghi" } } : {});
    const r = amb.finestra.__ring, c = r.comandi;
    c.sorprese(false); amb.avanza(60 * (1 + k), () => { r.roundFatale(false); });
    assert.notStrictEqual(c.colpo("fatale"), false, "il colpo finale non è libero");
    if (k === 0) assert.strictEqual(c.colpo("buco"), false, "senza Premium il buco nero si apre lo stesso");
    let visto = -1, n = 0;
    amb.avanza(60 * 7, (s) => { n++; if (s.fatale) { visto = n; return false; } });
    if (visto < 0) { assert.ok(amb.stato().fataleRound, "il tasto non ha lasciato traccia: passati sei secondi il round in corso deve diventare quello buono"); continue; }
    partiti++;
    amb.avanza(60 * 9, (s) => { r.roundFatale(false); if (!s.fatale) return false; });
    assert.strictEqual(amb.stato().fatale, null);
    assert.strictEqual(amb.stato().fataliFatti, 1);
    dentro(amb);
  }
  // (coi maghi in volo sulla scopa può non partire entro i sei secondi: misurato, 26 volte su 30)
  assert.ok(partiti >= 3, "col tasto il colpo finale parte di rado: " + partiti + "/5");
});

// --- Le trasformazioni (05/10/2026) ----------------------------------------
// Riccardo: «migliora le trasformazioni. I super guerrieri diventano
// scimmieschi e gialli o viola, l'androide diventa un robot gigante e la mela
// un albero potentissimo; i duellanti qualcosa in quel genere lì».
test("trasformazioni: col tasto ogni coppia prende la sua forma, e dopo un po' torna normale", () => {
  for (const [stile, attese] of [["", { robot: "colosso", mela: "albero" }], ["guerrieri", { robot: "super", mela: "super" }],
                                 ["lame", { robot: "cavaliere", mela: "cavaliere" }]]) {
    let fatte = 0;
    for (let k = 0; k < 4 && fatte < 1; k++) {
      const amb = ambiente({ memoria: stile ? { "mut-ring-stile": stile } : {} });
      const r = amb.finestra.__ring, c = r.comandi;
      c.sorprese(false); r.roundFatale(false); amb.avanza(60 + k * 30, () => r.roundFatale(false));
      assert.notStrictEqual(c.colpo("muta"), false, stile + ": il tasto non fa niente");
      let presa = {};
      amb.avanza(60 * 4, (s) => {
        r.roundFatale(false);
        for (const f of s.lottatori) if (f.trasformazione) presa[f.tipo] = f.trasformazione;
        return !(Object.keys(presa).length === 2);
      });
      if (Object.keys(presa).length < 2) continue;              // uno dei due s'è preso un colpo durante la carica
      fatte++;
      assert.deepStrictEqual(presa, attese, stile + ": forme sbagliate");
      const s = amb.stato();
      for (const f of s.lottatori) assert.strictEqual(f.forma, 1, stile + ": " + f.tipo + " senza forma");
      dentro(amb);
      // la forma dura un po' e poi se ne va da sola
      let finita = false;
      // (senza energia: i super guerrieri, se si ricaricano, si ritrasformano subito nella seconda forma)
      amb.avanza(60 * 30, (st) => {
        r.roundFatale(false);
        if (stile) { r.energia("robot", 0); r.energia("mela", 0); }
        if (st.lottatori.every((f) => !f.trasformazione)) { finita = true; return false; }
      });
      assert.ok(finita, stile + ": la forma non finisce mai");
      dentro(amb);
    }
    assert.ok(fatte >= 1, stile + ": la trasformazione non parte mai col tasto");
  }
});

test("trasformazioni: nel ring libero ci si trasforma da soli quando manca un colpo, una volta sola a round", () => {
  let viste = 0, prove = 0;
  for (let k = 0; k < 10 && viste < 3; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50, () => r.roundFatale(false));
    // si porta la mela a un colpo dal K.O.
    let colpi = 0;
    for (let i = 0; i < 40; i++) {
      const m = amb.lottatore("mela");
      if (m.danni >= m.soglia - 1) break;
      colpi += r.colpo("robot", "mela") > 0 ? 1 : 0;
      amb.avanza(12, () => r.roundFatale(false));
    }
    const m0 = amb.lottatore("mela");
    if (m0.danni < m0.soglia - 1 || m0.ko) continue;
    prove++;
    let vista = null, finito = false;
    amb.avanza(60 * 6, (s) => {
      r.roundFatale(false);
      const m = s.lottatori.find((f) => f.tipo === "mela");
      if (m.trasformazione) { vista = m.trasformazione; return false; }
      // Il round può finire prima in tutti i modi: K.O. dato dall'altro, oppure dal ring (che non segna punti).
      if (s.punteggio.robot || s.punteggio.mela || s.lottatori.some((f) => f.ko > 0)) { finito = true; return false; }
    });
    if (!vista) { assert.ok(amb.lottatore("mela").mutato || finito, "non si è nemmeno provato a rimontare"); continue; }
    viste++;
    assert.strictEqual(vista, "albero");
    assert.strictEqual(amb.lottatore("mela").mutato, true, "la rimonta non viene segnata");
    // finita la forma, nello stesso round non si ritrasforma
    // (un K.O. fa round nuovo e la rimonta torna buona: anche quello dato dal ring, che non segna punti)
    let caduto = false;
    amb.avanza(60 * 30, (s) => {
      r.roundFatale(false);
      if (s.lottatori.some((f) => f.ko > 0)) caduto = true;
      return !!s.lottatori.find((f) => f.tipo === "mela").trasformazione && !caduto;
    });
    if (!caduto) {
      const m = amb.lottatore("mela");
      assert.strictEqual(m.trasformazione, null);
      assert.strictEqual(m.mutato, true, "nello stesso round la rimonta è tornata disponibile");
    }
    dentro(amb);
  }
  assert.ok(viste >= 3, "alle corde non ci si trasforma quasi mai: " + viste + "/" + prove);
  // a ogni K.O. la rimonta torna buona per tutti e due
  const amb = ambiente();
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(40);
  r.comandi.colpo("muta"); amb.avanza(90);
  assert.ok(amb.stato().lottatori.every((f) => f.mutato), "il tasto non segna la rimonta");
  r.ko("mela");
  assert.ok(amb.stato().lottatori.every((f) => !f.mutato), "dopo il K.O. la rimonta non torna buona");
});

test("trasformazioni: il cavaliere para i colpi che gli arrivano addosso", () => {
  let parati = 0, tirati = 0;
  for (let k = 0; k < 6 && parati < 4; k++) {
    const amb = ambiente({ memoria: { "mut-ring-stile": "lame" } });
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50, () => r.roundFatale(false));
    r.comandi.colpo("muta");
    let pronto = false;
    amb.avanza(60 * 4, (s) => { r.roundFatale(false); if (s.lottatori.find((f) => f.tipo === "robot").trasformazione) { pronto = true; return false; } });
    if (!pronto) continue;
    r.sposta("robot", 600); r.sposta("mela", 1000);
    amb.avanza(2);
    const f = amb.lottatore("robot");
    assert.strictEqual(f.trasformazione, "cavaliere");
    const prima = f.danni;
    r.proiettile(f.bacino.x + 120 * amb.stato().scala, f.collo.y, -9 * amb.stato().scala, 0, "mela");
    tirati++;
    let tornato = false;
    amb.avanza(40, (s) => { const b = s.lottatori.find((l) => l.tipo === "robot"); if (b.danni > prima) return false; });
    const dopo = amb.lottatore("robot");
    if (dopo.danni === prima) { parati++; }
    dentro(amb);
  }
  assert.ok(parati >= 4, "il cavaliere si fa colpire lo stesso: parati " + parati + "/" + tirati);
});

// --- Armi nuove: bazooka e lanciafiamme (05/10/2026) ------------------------
test("bazooka: spara un razzo che vola e scoppia, poi finisce i colpi e si butta via", () => {
  let visti = 0;
  for (let k = 0; k < 6 && visti < 2; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50, () => r.roundFatale(false));
    assert.strictEqual(r.dai("robot", "bazooka"), "arma");
    const f0 = amb.lottatore("robot");
    assert.strictEqual(f0.arma, "bazooka");
    assert.strictEqual(f0.colpiArma, 2, "il bazooka deve avere due colpi");
    r.sposta("robot", 260); r.sposta("mela", 1000);
    let razzi = 0, scoppi = 0, lontano = 0;
    amb.avanza(60 * 16, (s) => {
      r.roundFatale(false);
      razzi = Math.max(razzi, s.razzi);
      if (s.razzi) lontano++;
      scoppi = Math.max(scoppi, s.particelleTipi.brace || 0);
      for (const l of s.lottatori) assert.ok(Number.isFinite(l.cx + l.bacino.x + l.bacino.y), "coordinate non finite");
    });
    // Sparato a bruciapelo il razzo scoppia addosso subito: non conta come prova di volo.
    if (!razzi || lontano < 3) continue;
    visti++;
    assert.ok(scoppi > 0, "il razzo non scoppia");
    assert.ok(amb.stato().sfereGrandi === 0, "il razzo viene contato come sfera d'energia");
    dentro(amb);
  }
  assert.ok(visti >= 2, "col bazooka in mano non parte quasi mai un razzo: " + visti);
  // è un'arma: senza Premium non arriva
  const premio = { bloccate: { guerrieri: true, armi: true, meteo: true }, attivo: () => false, chiedi: () => {} };
  const amb = ambiente({ premio, estensione: true, memoria: { "mut-ring": "on" } });
  amb.avanza(30);
  assert.strictEqual(amb.finestra.__ring.comandi.metti("bazooka"), false);
  assert.strictEqual(amb.finestra.__ring.comandi.metti("lanciafiamme"), false);
});

test("lanciafiamme: una vampata che brucia chi ha davanti e annerisce il pavimento", () => {
  let visti = 0;
  for (let k = 0; k < 6 && visti < 2; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50, () => r.roundFatale(false));
    assert.strictEqual(r.dai("robot", "lanciafiamme"), "arma");
    assert.strictEqual(amb.lottatore("robot").colpiArma, 3);
    let fiammate = 0, fuoco = 0, bruciature = 0, danniMela = 0;
    const d0 = amb.lottatore("mela").danni;
    amb.avanza(60 * 16, (s) => {
      r.roundFatale(false);
      if (s.lottatori.some((l) => l.azione === "fiammata")) fiammate++;
      fuoco = Math.max(fuoco, s.particelleTipi.fuoco || 0);
      bruciature = Math.max(bruciature, s.bruciature);
      danniMela = Math.max(danniMela, s.lottatori.find((l) => l.tipo === "mela").danni - d0);
      for (const l of s.lottatori) assert.ok(Number.isFinite(l.cx + l.bacino.x + l.bacino.y), "coordinate non finite");
    });
    if (!fiammate) continue;
    visti++;
    assert.ok(fiammate > 20, "la vampata dura un soffio: " + fiammate + " fotogrammi");
    assert.ok(fuoco > 5, "il lanciafiamme non fa fiamme");
    assert.ok(bruciature > 0, "il pavimento non si annerisce");
    dentro(amb);
  }
  assert.ok(visti >= 2, "col lanciafiamme in mano non parte quasi mai una vampata: " + visti);
});

test("armi nuove: piovono col resto delle armi e stanno nella tendina", () => {
  const amb = ambiente();
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(30);
  for (const forma of ["bazooka", "lanciafiamme"]) {
    const prima = amb.stato().telefoni.length;
    assert.notStrictEqual(r.comandi.metti(forma), false);
    amb.avanza(30);
    const t = amb.stato().telefoni;
    assert.ok(t.length > prima && t.some((q) => q.tipo === forma), forma + ": non entra in campo");
  }
  dentro(amb);
  // e i tasti stanno nella pagina
  const casa = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "web", "templates", "home.html"), "utf8");
  for (const forma of ["bazooka", "lanciafiamme"]) assert.ok(casa.indexOf('data-metti="' + forma + '"') > 0, forma + ": manca il tasto nella tendina");
});

// --- Colpi finali nuovi: la sfera gigante e la meteora (05/10/2026) ---------
test("colpo finale: la sfera gigante e la meteora scoppiano e lasciano il segno sulla pagina", () => {
  for (const tipo of ["sferona", "meteora"]) {
    let fatte = 0;
    for (let k = 0; k < 5 && fatte < 2; k++) {
      const amb = ambiente();
      const r = amb.finestra.__ring;
      r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50, () => r.roundFatale(false));
      let partita = false;
      for (let i = 0; i < 200 && !partita; i++) { amb.avanza(3); r.roundFatale(false); partita = r.fatale("robot", tipo); }
      if (!partita) continue;
      const s0 = amb.stato();
      assert.strictEqual(s0.danniStriscia, 0, "la striscia era già rotta");
      const punti = s0.punteggio.robot;
      let fasi = [], n = 0, alto = 1e9, buio = 0;
      amb.avanza(60 * 12, (s) => {
        n++;
        const F = s.fatale;
        if (!F) return false;
        if (fasi[fasi.length - 1] !== F.fase) fasi.push(F.fase);
        buio = Math.max(buio, s.fataleBuio);
        const m = s.lottatori.find((l) => l.tipo === "mela");
        alto = Math.min(alto, m.bacino.y);
        assert.ok(Number.isFinite(m.bacino.x + m.bacino.y), tipo + ": coordinate non finite");
        assert.ok(m.bacino.x >= 0 && m.bacino.x <= s.larghezza && m.bacino.y <= s.pavimento + 1 && m.bacino.y >= 0, tipo + ": la vittima esce dalla finestra");
        assert.ok(s.punteggio.robot + s.punteggio.mela - punti <= 1, tipo + ": più di un K.O.");
      });
      const s = amb.stato();
      assert.strictEqual(s.fatale, null, tipo + ": la scena non finisce");
      assert.strictEqual(fasi.join(">"), "annuncio>mossa>fine", tipo + ": fasi " + fasi.join(">"));
      assert.ok(buio > 0.3, tipo + ": non si fa buio");
      assert.strictEqual(s.punteggio.robot, punti + 1, tipo + ": K.O. non contato una volta sola");
      assert.strictEqual(s.fataliFatti, 1);
      // il segno sulla pagina: crepe nella striscia delle notizie, bordi rotti, pavimento bruciato
      assert.ok(s.danniStriscia >= 2, tipo + ": la striscia non si rompe (" + s.danniStriscia + ")");
      assert.ok(s.danniBordi.length >= 1, tipo + ": i bordi della finestra restano intatti");
      assert.ok(s.bruciature >= 2, tipo + ": il pavimento non si annerisce");
      if (tipo === "meteora") assert.ok(alto < s0.pavimento - 150 * s.scala, "meteora: non lo manda abbastanza in alto");
      amb.avanza(400, () => r.roundFatale(false));
      dentro(amb);
      fatte++;
    }
    assert.ok(fatte >= 2, tipo + ": la scena non parte quasi mai (" + fatte + ")");
  }
});

// --- Colpi finali che sfondano la pagina (05/10/2026) -----------------------
// Riccardo: «altri tipi di colpi finali, come una sfera gigante ancora più
// gigante che danneggia anche parte del sito in modo evidente».
test("colpo finale: mulinello e crepa sfondano la pagina, contano un K.O. solo e non buttano nessuno fuori", () => {
  for (const tipo of ["vortice", "crepa"]) {
    let fatte = 0;
    for (let k = 0; k < 4 && fatte < 2; k++) {
      const amb = ambiente({ solidi: k % 2 ? [[300, 500, 900, 530]] : [] });
      const r = amb.finestra.__ring;
      r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50, () => r.roundFatale(false));
      let partita = false;
      for (let i = 0; i < 200 && !partita; i++) { amb.avanza(3); r.roundFatale(false); partita = r.fatale("robot", tipo); }
      if (!partita) continue;
      const s0 = amb.stato(), punti = s0.punteggio.robot + s0.punteggio.mela, crepe0 = s0.danniStriscia;
      assert.strictEqual(s0.fatale.tipo, tipo);
      let n = 0, crepe = crepe0, bruciature = 0, lontano = 0, alto = 0;
      const x0 = s0.lottatori.find((f) => f.tipo === "mela").cx;
      amb.avanza(60 * 13, (s) => {
        n++;
        const F = s.fatale;
        if (!F) return false;
        const m = s.lottatori.find((f) => f.tipo === "mela"), rb = s.lottatori.find((f) => f.tipo === "robot");
        for (const f of [m, rb]) {
          assert.ok(Number.isFinite(f.cx + f.bacino.x + f.bacino.y), tipo + ": coordinate non finite");
          assert.ok(f.bacino.x >= 0 && f.bacino.x <= s.larghezza && f.bacino.y <= s.pavimento + 1 && f.bacino.y >= 0,
                    tipo + ": fuori dalla finestra (" + Math.round(f.bacino.x) + ", " + Math.round(f.bacino.y) + ")");
        }
        assert.ok(s.punteggio.robot + s.punteggio.mela - punti <= 1, tipo + ": conta più di un K.O.");
        crepe = Math.max(crepe, s.danniStriscia); bruciature = Math.max(bruciature, s.bruciature);
        lontano = Math.max(lontano, Math.abs(m.cx - x0) / s.scala); alto = Math.max(alto, (s.pavimento - m.bacino.y) / s.scala);
      });
      const s = amb.stato();
      assert.strictEqual(s.fatale, null, tipo + ": la scena non finisce");
      assert.strictEqual(s.punteggio.robot, s0.punteggio.robot + 1, tipo + ": non vale un K.O. per chi la fa");
      assert.strictEqual(s.fataliFatti, 1);
      assert.ok(crepe >= crepe0 + 3, tipo + ": la pagina non si crepa abbastanza (" + crepe0 + "→" + crepe + ")");
      assert.ok(bruciature > 0, tipo + ": niente segni per terra");
      if (tipo === "vortice") assert.ok(lontano > 120 && alto > 90, "mulinello: non lo porta in giro (lontano " + Math.round(lontano) + ", alto " + Math.round(alto) + ")");
      amb.avanza(400, () => r.roundFatale(false));
      dentro(amb);
      fatte++;
    }
    assert.ok(fatte >= 2, tipo + ": la scena non parte quasi mai (" + fatte + ")");
  }
});

test("colpo finale: la sfera finale è molto più grande della sfera normale e spacca la striscia in più punti", () => {
  // quanto è grossa la sfera della mossa normale dei super guerrieri
  const amb0 = ambiente({ memoria: { "mut-ring-stile": "guerrieri" } });
  const r0 = amb0.finestra.__ring;
  r0.comandi.sorprese(false); r0.roundFatale(false); amb0.avanza(40, () => r0.roundFatale(false));
  let normale = 0;
  for (let k = 0; k < 6 && !normale; k++) {
    r0.energia("robot", 100); r0.mossa("robot", "sfera");
    amb0.avanza(130, (s) => { r0.roundFatale(false); for (const f of s.lottatori) normale = Math.max(normale, f.sferaR || 0); });
  }
  let grande = 0, crepe = 0, visto = false;
  for (let k = 0; k < 4 && !visto; k++) {
    const amb = ambiente();
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(50, () => r.roundFatale(false));
    let partita = false;
    for (let i = 0; i < 200 && !partita; i++) { amb.avanza(3); r.roundFatale(false); partita = r.fatale("robot", "sferona"); }
    if (!partita) continue;
    visto = true;
    const crepe0 = amb.stato().danniStriscia;
    amb.avanza(60 * 13, (s) => {
      if (!s.fatale) return false;
      grande = Math.max(grande, s.fatale.r || 0);
      crepe = Math.max(crepe, s.danniStriscia - crepe0);
    });
    dentro(amb);
  }
  assert.ok(visto, "la sfera finale non parte");
  assert.ok(grande > 100, "la sfera finale è piccola: " + Math.round(grande));
  if (normale) assert.ok(grande > normale * 2.5, "la sfera finale (" + Math.round(grande) + ") non è molto più grande di quella normale (" + Math.round(normale) + ")");
  assert.ok(crepe >= 4, "la sfera finale non spacca la striscia in più punti: " + crepe);
});

test("la mira: la linea parte dal personaggio e ruota su e giù in diagonale", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  amb.avanza(90);
  assert.ok(r.mira("robot"), "la mira deve aprirsi");
  const s0 = amb.stato();
  assert.ok(s0.mira, "lo stato deve dire che si sta mirando");
  assert.ok(s0.ritmo < 1, "mentre si mira il tempo rallenta");
  const angoli = [], fuori = [];
  amb.avanza(120, (s) => {
    if (!s.mira) return;
    angoli.push(s.mira.a);
    const rb = s.lottatori.find((f) => f.tipo === "robot");
    if (Math.hypot(s.mira.ox - rb.bacino.x, s.mira.oy - rb.bacino.y) > 80) fuori.push("origine lontana dal robot");
    if (s.mira.fx < -1 || s.mira.fx > s.larghezza + 1 || s.mira.fy < s.testataBasso - 1 || s.mira.fy > s.pavimento + 1) fuori.push("fine fuori finestra");
  });
  assert.ok(angoli.length > 20, "la linea deve restare in scena un po'");
  assert.ok(Math.min(...angoli) < -0.5 && Math.max(...angoli) > 0.3, "la linea deve puntare sia in alto sia in basso");
  assert.deepStrictEqual(fuori, [], "la linea parte dalle mani e finisce dentro la finestra");
  dentro(amb);
});

test("la mira: verso l'avversario prende, in cielo manca, e poi il tempo torna normale", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  amb.avanza(90);
  r.mira("robot");
  const mela = amb.stato().lottatori.find((f) => f.tipo === "mela");
  r.miraA(mela.bacino.x, mela.bacino.y);
  const preso = r.spara();
  assert.strictEqual(preso.presi, 1, "puntata sull'avversario la linea lo prende");
  assert.ok(amb.stato().lampoMira && amb.stato().lampoMira.preso, "e resta il lampo del colpo andato a segno");
  amb.avanza(90);
  assert.strictEqual(amb.stato().mira, null, "sparato il colpo la mira si chiude");
  assert.strictEqual(amb.stato().ritmo, 1, "e il tempo torna normale");
  r.mira("robot");
  const s = amb.stato(), m2 = s.lottatori.find((f) => f.tipo === "mela");
  r.miraA(m2.bacino.x, s.testataBasso);                            // dritta in alto: passa sopra la testa
  const st = amb.stato();
  if (Math.abs(st.mira.ox - m2.bacino.x) > 160) assert.strictEqual(r.spara().presi, 0, "in cielo non prende nessuno");
  else r.spara();
  amb.avanza(200);
  dentro(amb);
});

test("la mira: chi non spara, spara da solo; gli zombie si falciano lungo la linea", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  amb.avanza(60);
  r.comandi.colpo("zombie");
  amb.avanza(400);
  // Uno zombie in piedi (non uno che sta ancora uscendo dal terreno), e la mira sul piano dove combatte l'orda.
  // (e non addosso al robot: la linea parte dalle mani, uno zombie dietro di esse non lo prende)
  const lontano = (st) => (q) => (q.stato === "va" || q.stato === "colpo") && Math.abs(q.x - st.lottatori.find((l) => l.tipo === "robot").bacino.x) > 80;
  amb.avanza(60 * 20, (st) => !(st.orda && st.orda.zombie.some(lontano(st))));
  const prima = amb.stato().orda.uccisi;
  r.mira("robot");
  const s = amb.stato(), z = s.orda.zombie.find(lontano(s));
  r.miraA(z.x, s.orda.base - 30);
  const esito = r.spara();
  assert.ok(esito.zombie > 0, "la linea deve falciare gli zombie che attraversa");
  amb.avanza(150);
  assert.ok(amb.stato().orda.uccisi > prima, "e quei morti devono contare");
  r.mira("robot");
  amb.avanza(400);
  assert.strictEqual(amb.stato().mira, null, "la mira non resta aperta per sempre");
  assert.strictEqual(amb.stato().ritmo, 1, "e il tempo torna normale anche così");
  dentro(amb);
});

// ·· LA CORSA INFINITA (09/10/2026) ··
// Avanza nella corsa togliendo di mezzo da soli le carte dei livelli e i forzieri (sennò il gioco resta in pausa).
function avanzaCorsa(amb, r, fotogrammi, continua) {
  return amb.avanza(fotogrammi, (s) => {
    if (s.corsa && s.corsa.carte) r.corsa.carta(0);
    if (s.corsa && s.corsa.forziere) r.corsa.chiudiForziere();
    return continua ? continua(s) : undefined;
  });
}
function corsaAvviata(opz = {}, chi = "robot", seme = 4242) {
  const amb = ambiente(opz);
  const r = amb.finestra.__ring;
  amb.avanza(30);
  assert.ok(r.corsa.apri(seme), "la corsa deve aprirsi");
  amb.avanza(20);
  assert.ok(r.corsa.scegli(chi), "si deve poter scegliere il personaggio");
  return { amb, r };
}

const classificaFinta = (registro) => ({
  carica: () => { registro.push("carica"); return Promise.resolve({ voci: [{ id: 7, nome: "Ricky", punti: 900, round: 4, personaggio: "robot", stile: "guerrieri" }] }); },
  invia: (dati) => { registro.push(dati); return Promise.resolve({ ok: true, d: { id: 8, posizione: 2, voci: [] } }); },
});

test("la classifica globale c'è dove qualcuno la fornisce (sito, estensione, app), e solo lì", () => {
  const senza = ambiente({ pannello: true });
  senza.avanza(30);
  assert.strictEqual(senza.tastiPannello["[data-classifica]"][0].hidden, true, "senza chi parla col server il tasto non c'è");
  const registro = [];
  const con = ambiente({ pannello: true, estensione: true, globali: { __ringClassifica: classificaFinta(registro) } });
  con.avanza(30);
  assert.strictEqual(con.tastiPannello["[data-classifica]"][0].hidden, false, "nell'estensione con la classifica il tasto c'è");
});

test("la corsa: il tasto del pannello la apre, anche mentre lo script si avvia", () => {
  const amb = ambiente({ pannello: true, globali: { __ringClassifica: classificaFinta([]) } });
  amb.avanza(30);
  const tasto = amb.tastiPannello["[data-corsa]"][0];
  assert.ok(tasto.ascolta.click, "il tasto «Corsa infinita» deve essere collegato");
  tasto.ascolta.click();
  amb.avanza(30);
  const s = amb.stato();
  assert.strictEqual(s.corsa.fase, "scelta");
  assert.ok(s.corsa.modale, "nella scelta il tocco è tutto della corsa");
  assert.ok(s.corsa.tasti >= 6, "le famiglie, i due «Gioca con» e l'uscita");
  assert.strictEqual(amb.tastiPannello["[data-classifica]"][0].hidden, false, "sul sito il tasto della classifica c'è");
});

test("la corsa: da soli contro l'orda, il compagno in panchina, le vite che non tornano", () => {
  const { amb, r } = corsaAvviata();
  let s = amb.stato();
  assert.strictEqual(s.corsa.round, 1);
  assert.strictEqual(s.corsa.tipo, "ondata", "il primo round è sempre un'ondata");
  assert.strictEqual(s.corsa.vite, 3);
  assert.ok(amb.lottatore("mela").fuoriCampo, "la mela sta in panchina");
  amb.avanza(200);
  s = amb.stato();
  assert.strictEqual(s.corsa.fase, "lotta");
  assert.ok(s.orda, "parte l'orda");
  // L'orda va verso chi lotta, non verso chi è in panchina.
  avanzaCorsa(amb, r, 900);
  dentro(amb);
  assert.ok(amb.stato().corsa.uccisi > 0, "l'eroe da solo deve abbattere qualcuno");
  // Le ferite: la vita scende, a zero se ne va una vita e la vita torna piena (in lotta, non mentre si sceglie una carta).
  avanzaCorsa(amb, r, 60 * 10, (st) => st.corsa.fase !== "lotta" || st.corsa.pausa);
  const prima = amb.stato().corsa;
  r.corsa.ferisci(prima.hp + 5);
  s = amb.stato().corsa;
  assert.strictEqual(s.vite, prima.vite - 1, "a vita zero si perde una vita");
  assert.strictEqual(s.hp, s.hpMax, "e si riparte con la vita piena");
  assert.ok(s.invuln > 0, "per un attimo non si viene toccati");
});

test("la corsa: gemme e livelli a metà lotta, col tempo fermo mentre si sceglie la carta", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 300);
  let s = amb.stato();
  assert.ok(s.corsa.armi.dardi === 1, "si parte con l'arma della propria famiglia");
  r.corsa.esperienza(70);           // (il primo livello costa 58 dal 18/10/2026 sera: vedi `xpPerLivello`)
  // (se in quel momento si sta mirando le carte aspettano: è voluto, vedi «Un livello in sospeso»)
  for (let i = 0; i < 300 && !amb.stato().corsa.carte; i++) amb.avanza(1);
  s = amb.stato();
  assert.ok(s.corsa.carte && s.corsa.carte.length === 3, "un livello: tre carte");
  assert.strictEqual(new Set(s.corsa.carte).size, 3, "tutte diverse");
  assert.ok(s.corsa.pausa, "mentre si sceglie il gioco è fermo");
  const t0 = s.tempo;
  amb.avanza(60);
  assert.strictEqual(amb.stato().tempo, t0, "fermo davvero: la fisica non avanza");
  const carta = s.corsa.carte[0];
  assert.ok(r.corsa.carta(0));
  s = amb.stato();
  assert.ok(!s.corsa.pausa, "scelta la carta si riparte");
  const [tipo, id] = carta.split(":");
  if (tipo === "arma" || tipo === "evo") assert.ok(s.corsa.armi[id] >= 1, "l'arma scelta c'è");
  if (tipo === "potere") assert.strictEqual(s.corsa.livelli[id], 1, "il potenziamento sale di livello");
  // Gli zombie abbattuti lasciano gemme, e le gemme arrivano all'eroe.
  avanzaCorsa(amb, r, 60 * 20, (st) => st.corsa.uccisi < 4);
  assert.ok(amb.stato().corsa.uccisi >= 4);
  avanzaCorsa(amb, r, 400);
  assert.ok(amb.stato().corsa.liv > 1 || amb.stato().corsa.xp > 0, "l'esperienza cresce");
  dentro(amb);
});

test("la corsa a flusso: le fasi si attaccano senza fermarsi, e ognuna è più grande", () => {
  // (dal 16/10/2026 niente round: una fase finita, la dopo arriva in coda all'orda, senza intro né «Fatto!»)
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 200);
  const primo = amb.stato().orda.ricetta.insieme;
  r.corsa.vinci();
  avanzaCorsa(amb, r, 5);
  let s = amb.stato().corsa;
  assert.strictEqual(s.round, 2, "la minaccia sale");
  assert.strictEqual(s.fase, "lotta", "e non si ferma niente");
  r.corsa.salta(8);
  r.corsa.vinci();
  avanzaCorsa(amb, r, 100);
  s = amb.stato();
  assert.strictEqual(s.corsa.round, 8);
  assert.strictEqual(s.corsa.fase, "lotta");
  assert.ok(s.orda.ricetta.insieme > primo * 2, "a minaccia 8 ce ne sono molti di più insieme: " + s.orda.ricetta.insieme + " contro " + primo);
  // Da sola, la coda finisce e arriva la fase dopo.
  const r0 = s.corsa.round;
  avanzaCorsa(amb, r, 60 * 90, (st) => st.corsa.fase === "fine" || st.corsa.round > r0 ? false : undefined);
  assert.ok(amb.stato().corsa.round > r0 || amb.stato().corsa.fase === "fine", "la minaccia sale da sola");
  dentro(amb);
});

test("la corsa a flusso: niente duelli né sopravvivenza a tempo, e i forzieri non fermano la lotta", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 200);
  r.corsa.prossimo("duello");
  r.corsa.vinci();
  avanzaCorsa(amb, r, 30);
  const s = amb.stato().corsa;
  assert.strictEqual(s.tipo, "ondata", "anche chiesto, il duello non c'è più");
  assert.ok(amb.lottatore("mela").fuoriCampo, "l'altro resta in panchina");
  r.corsa.forziere();
  const d = amb.stato().corsa;
  assert.ok(d.bottino >= 1 && !d.pausa && d.forziere === 0, "il forziere si apre al volo, senza pausa");
  dentro(amb);
});

test("la corsa: la mossa finale parte con la mira, e all'ultima possibilità salva il round", () => {
  const { amb, r } = corsaAvviata();
  amb.avanza(200);
  r.corsa.energia(10);
  assert.ok(!r.corsa.finale(), "scarica non parte");
  r.corsa.energia(100);
  // (se in quel momento l'eroe è a terra, aspetta di rialzarsi)
  let partita = false;
  for (let i = 0; i < 60 && !partita; i++) { partita = r.corsa.finale(); if (!partita) amb.avanza(5); }
  assert.ok(partita, "carica parte");
  assert.ok(amb.stato().mira, "e compare la mira");
  assert.strictEqual(amb.stato().corsa.energia, 0, "l'energia si consuma");
  r.spara();
  amb.avanza(30);
  // Serve uno zombie in piedi da colpire dopo.
  amb.avanza(60 * 20, (st) => !(st.orda && st.orda.zombie.some((q) => q.stato === "va" || q.stato === "colpo")));
  // Tre vite giù: l'ultima possibilità, lenti, e il colpo finale da ricaricare resistendo.
  r.corsa.energia(0);
  for (let i = 0; i < 3; i++) r.corsa.ferisci(9999);
  let s = amb.stato().corsa;
  assert.strictEqual(s.vite, 0);
  assert.ok(s.ultima, "finite le vite si resta in piedi, all'ultima possibilità");
  assert.ok(s.energia < 100, "il colpo finale non si riempie da solo all'improvviso");
  const e0 = s.energia;
  amb.avanza(30);
  assert.ok(amb.stato().corsa.energia > e0, "si ricarica piano, resistendo");
  r.corsa.energia(100);
  assert.strictEqual(amb.stato().corsa.fase, "lotta");
  // Il colpo va a segno: round vinto e una vita torna.
  partita = false;
  for (let i = 0; i < 60 && !partita; i++) { partita = r.corsa.finale(); if (!partita) amb.avanza(5); }
  assert.ok(partita, "all'ultima possibilità il colpo finale parte");
  const z = amb.stato().orda.zombie.find((q) => q.stato === "va" || q.stato === "colpo");
  assert.ok(z, "c'è uno zombie da colpire");
  r.miraA(z.x, amb.stato().pavimento - 30);
  r.spara();
  s = amb.stato().corsa;
  assert.strictEqual(s.fase, "lotta", "preso qualcuno: salvo, e la lotta continua (a flusso non c'è un round da vincere)");
  assert.strictEqual(s.vite, 1, "e una vita torna");
  assert.ok(!s.ultima);
  // E se all'ultima possibilità si va giù di nuovo, la corsa finisce.
  avanzaCorsa(amb, r, 60);
  for (let i = 0; i < 2; i++) r.corsa.ferisci(9999);
  assert.ok(amb.stato().corsa.ultima || amb.stato().corsa.fase === "fine");
  r.corsa.ferisci(9999);
  assert.strictEqual(amb.stato().corsa.fase, "fine", "giù all'ultima possibilità: fine della corsa");
  assert.ok(amb.stato().recordCorsa > 0, "il record resta nel browser");
});

test("la corsa: gli oggetti si usano dai loro posti", () => {
  const { amb, r } = corsaAvviata();
  amb.avanza(200);
  r.corsa.ferisci(60);
  const hp = amb.stato().corsa.hp;
  r.corsa.dai("pozione", 0);
  assert.ok(r.corsa.usa(0));
  assert.ok(amb.stato().corsa.hp > hp, "la pozione cura");
  assert.strictEqual(amb.stato().corsa.slot[0], null, "e si consuma");
  r.corsa.dai("scudo", 1);
  r.corsa.usa(1);
  const s0 = amb.stato().corsa;
  r.corsa.ferisci(30);
  assert.strictEqual(amb.stato().corsa.hp, s0.hp, "con lo scudo niente danni");
  for (const id of ["bomba", "gelo", "carica", "bazooka", "lanciafiamme"]) { r.corsa.dai(id, 2); assert.ok(r.corsa.usa(2), id); amb.avanza(20); }
  assert.strictEqual(amb.stato().corsa.energia, 100, "la carica riempie il colpo finale");
  dentro(amb);
});

test("la corsa: il pannello non cambia le regole a metà, e si esce tornando al ring di prima", () => {
  const { amb, r } = corsaAvviata();
  amb.avanza(200);
  assert.strictEqual(r.comandi.colpo("zombie"), false, "niente orde a comando durante la corsa");
  assert.strictEqual(r.comandi.ricomincia(), false);
  assert.strictEqual(r.comandi.stile("maghi"), false, "il personaggio si sceglie solo all'inizio");
  r.corsa.finisci();
  assert.strictEqual(amb.stato().corsa.fase, "fine");
  r.corsa.chiudi();
  amb.avanza(60);
  const s = amb.stato();
  assert.strictEqual(s.corsa, null);
  assert.ok(s.lottatori.every((f) => !f.fuoriCampo), "fuori dalla corsa tornano tutti e due");
  dentro(amb);
});

test("la corsa: le varianti potenziate, e nel ring libero non escono mai", () => {
  // Nel ring libero, tante ondate: mai un corazzato, un rabbioso o un capo.
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false);
  amb.avanza(60); r.comandi.colpo("zombie");
  const visti = new Set();
  amb.avanza(60 * 90, (s) => { if (s.orda) for (const z of s.orda.zombie) visti.add(z.tipo); });
  for (const t of ["corazzato", "rabbioso", "capo", "botto", "gelido", "saltatore", "sputatore", "doro", "dragoFuoco", "dragoFulmine", "dragoVeleno", "corvo"]) assert.ok(!visti.has(t), t + " nel ring libero");
  // Nella corsa, il round del capo ha il capo.
  const { amb: a2, r: r2 } = corsaAvviata({}, "mela", 99);
  avanzaCorsa(a2, r2, 200); r2.corsa.prossimo("boss"); r2.corsa.vinci();
  const tipi = new Set();
  avanzaCorsa(a2, r2, 60 * 90, (s) => { if (s.orda) for (const z of s.orda.zombie) tipi.add(z.tipo); return !tipi.has("capo"); });
  assert.ok(tipi.has("capo"), "nel round del capo arriva il capo");
  dentro(a2);
});

test("la corsa nell'estensione: si gioca uguale, ma senza rete e senza campo per il nome", () => {
  const { amb, r } = corsaAvviata({ estensione: true });
  avanzaCorsa(amb, r, 200);
  r.corsa.vinci();
  avanzaCorsa(amb, r, 400);
  r.corsa.finisci();
  amb.avanza(30);
  const s = amb.stato();
  assert.strictEqual(s.corsa.fase, "fine");
  assert.strictEqual(s.classifica.voci, null, "nessuna classifica chiesta a nessuno");
  assert.ok(s.recordCorsa > 0, "il record resta nel browser");
  dentro(amb);
});

test("la corsa: le armi automatiche colpiscono da sole, e il conto degli abbattuti sale", () => {
  const { amb, r } = corsaAvviata();
  for (const a of ["orbita", "onda", "fulmine", "aura", "dardi", "lama"]) r.corsa.arma(a, 3);
  const visti = { onde: 0, dardi: 0, lame: 0, telefoni: 0 };
  avanzaCorsa(amb, r, 60 * 25, (s) => { for (const k in visti) visti[k] = Math.max(visti[k], s.corsa[k] || 0); });
  for (const k in visti) assert.ok(visti[k] > 0, k + " in campo");
  assert.ok(amb.stato().corsa.uccisi >= 8, "con sei armi gli zombie cadono in fretta: " + amb.stato().corsa.uccisi);
  dentro(amb);
});

test("la corsa: l'evoluzione esce solo al quinto livello e col potenziamento abbinato", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 200);
  r.corsa.arma("orbita", 5);
  // (si sceglie sempre una carta che non sia «Passo svelto», sennò la prova si inquina da sola)
  const carte = (n, conVelocita) => {
    const viste = [];
    for (let i = 0; i < n; i++) {
      r.corsa.esperienza(400); amb.avanza(2);
      const c = amb.stato().corsa.carte || [];
      viste.push(...c);
      r.corsa.carta(Math.max(0, c.findIndex((k) => k !== "potere:velocita" && !k.startsWith("evo"))));
      r.corsa.arma("orbita", 5); r.corsa.potere("velocita", conVelocita ? 1 : 0);
    }
    return viste;
  };
  r.corsa.potere("velocita", 0);
  assert.ok(!carte(12, false).includes("evo:orbita"), "senza «Passo svelto» niente evoluzione");
  r.corsa.potere("velocita", 1);
  assert.ok(carte(6, true).includes("evo:orbita"), "col potenziamento abbinato l'evoluzione esce");
});

test("la corsa: forzieri, oggetti a terra nei tre posti, e la calamita", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 200);
  const m0 = amb.stato().corsa.monete;
  r.corsa.forziere();
  let s = amb.stato().corsa;
  assert.ok(s.bottino >= 1 && !s.pausa, "il forziere si apre al volo (a flusso non ferma il gioco)");
  assert.ok(s.monete > m0, "e lascia monete");
  r.corsa.lascia("pozione"); r.corsa.lascia("bomba");
  avanzaCorsa(amb, r, 40);
  s = amb.stato().corsa;
  assert.ok(s.slot.includes("pozione") && s.slot.includes("bomba"), "gli oggetti passano nei posti: " + s.slot.join(","));
  r.corsa.lascia("calamita");
  avanzaCorsa(amb, r, 40);
  assert.ok(!amb.stato().corsa.slot.includes("calamita"), "la calamita si usa subito");
  dentro(amb);
});

test("la corsa: le monete restano fra una corsa e l'altra, e la bottega le spende", () => {
  const { amb, r } = corsaAvviata();
  r.corsa.finisci();
  r.corsa.chiudi();
  r.corsa.apri(5); amb.avanza(10);
  r.corsa.banca(500);
  assert.ok(r.corsa.compra("vita"), "con 500 monete «Più vita» si compra");
  assert.strictEqual(amb.stato().banca, 450);
  assert.strictEqual(amb.stato().bottega.vita, 1);
  assert.strictEqual(amb.memoria["mut-ring-banca"], "450", "la banca resta nel browser");
  assert.ok(!r.corsa.compra("rinascita"), "600 monete: troppe");
  r.corsa.scegli("mela");
  const s = amb.stato().corsa;
  assert.strictEqual(s.hpMax, 130, "la mela classica parte da 120, +10 della bottega");
  avanzaCorsa(amb, r, 300);
  r.corsa.forziere(); r.corsa.chiudiForziere();
  const monete = amb.stato().corsa.monete;
  r.corsa.finisci();
  // (dal 16/10/2026 arriva anche il premio della corsa, in crediti)
  assert.strictEqual(amb.stato().banca, 450 + monete + amb.stato().corsa.premio, "a fine corsa le monete e il premio vanno in banca");
});

// ·· I NEMICI NUOVI, LE SORPRESE, IL RITMO (09/10/2026, sera) ··
// Arriva al primo momento di lotta del round, togliendo di mezzo carte e forzieri.
function inLotta(amb, r) {
  avanzaCorsa(amb, r, 1800, (s) => !(s.corsa.fase === "lotta" && s.orda && s.orda.fase === "lotta" && !s.corsa.pausa));
  assert.strictEqual(amb.stato().corsa.fase, "lotta");
}
// Uno zombie a una certa distanza dall'eroe, dalla parte dove c'è più posto.
function vicinoAllEroe(amb, r, tipo, distanza) {
  // (finito il round, si aspetta il prossimo con l'orda)
  if (!amb.stato().orda || amb.stato().orda.fase !== "lotta" || amb.stato().corsa.fase !== "lotta") { r.corsa.prossimo("ondata"); inLotta(amb, r); }
  const s = amb.stato(), f = amb.lottatore(s.corsa.chi), lato = f.bacino.x < 600 ? 1 : -1;
  r.zombie(tipo, f.bacino.x + lato * distanza);
  return amb.stato().orda.zombie[amb.stato().orda.zombie.length - 1];
}

test("la corsa: a ogni round con l'orda un nemico nuovo, e i protagonisti cambiano sempre", () => {
  const { amb, r } = corsaAvviata({}, "robot", 31);
  inLotta(amb, r);
  const nuovi = [], protagonisti = [amb.stato().corsa.protagonisti];
  for (let i = 0; i < 16; i++) {
    r.corsa.prossimo(i === 5 ? "duello" : "ondata"); r.corsa.vinci();
    avanzaCorsa(amb, r, 400, (s) => s.corsa.fase !== "lotta" || !s.orda && s.corsa.tipo !== "duello");
    const c = amb.stato().corsa;
    if (c.tipo === "duello") { assert.strictEqual(c.nuovo, null, "nel duello niente novità"); continue; }
    nuovi.push(c.nuovo); protagonisti.push(c.protagonisti);
  }
  // (dal 18/10/2026 il bruto armato è il primo; dal 21/10 dopo di lui il germoglio esplosivo)
  assert.deepStrictEqual(nuovi.slice(0, 14), ["bruto", "saiba", "striscia", "botto", "dragoFuoco", "gonfio", "saltatore", "dragoFulmine", "corazzato", "gelido", "grosso", "dragoVeleno", "sputatore", "rabbioso"]);
  assert.strictEqual(nuovi[14], null, "finiti i nuovi, i round mescolano quelli già visti");
  for (let i = 1; i < protagonisti.length; i++) {
    assert.ok(protagonisti[i].length >= 2, "due o tre protagonisti a round");
    // (al secondo round i tipi visti sono solo tre: lì uno può tornare)
    if (i >= 2) assert.ok(!protagonisti[i].some((t) => protagonisti[i - 1].includes(t)), "mai gli stessi del round prima: " + protagonisti[i - 1] + " → " + protagonisti[i]);
  }
  dentro(amb);
});

test("la corsa: il nemico nuovo si vede subito, fra i primi ad arrivare", () => {
  const { amb, r } = corsaAvviata({}, "mela", 12);
  inLotta(amb, r);
  r.corsa.prossimo("ondata"); r.corsa.vinci();
  const arrivati = [];
  avanzaCorsa(amb, r, 60 * 12, (s) => {
    if (s.orda && s.corsa.round === 2) for (const z of s.orda.zombie) if (!arrivati.includes(z)) arrivati.push(z.tipo);
    return !arrivati.includes("bruto");
  });
  assert.strictEqual(amb.stato().corsa.nuovo, "bruto");
  assert.ok(arrivati.includes("bruto"), "il bruto armato arriva nei primi secondi del suo round");
});

test("la corsa: i draghetti volano, tirano fuoco, e le armi li abbattono", () => {
  const { amb, r } = corsaAvviata({}, "robot", 5);
  inLotta(amb, r);
  r.corsa.arma("dardi", 0);
  vicinoAllEroe(amb, r, "dragoFuoco", 200);
  let tiri = 0, alto = 1e9, ferito = false;
  const hp0 = amb.stato().corsa.hp;
  avanzaCorsa(amb, r, 60 * 15, (s) => {
    const d = s.orda.zombie.find((z) => z.tipo === "dragoFuoco");
    if (d && d.stato !== "giu") alto = Math.min(alto, d.y);
    tiri = Math.max(tiri, s.corsa.tiri);
    if (s.corsa.hp < hp0) ferito = true;
    return !(tiri > 0 && ferito);
  });
  assert.ok(alto < amb.stato().pavimento - 90, "il draghetto sta a mezz'aria: " + Math.round(amb.stato().pavimento - alto));
  assert.ok(tiri > 0, "e tira");
  // Con i dardi (cercano il bersaglio anche in aria) e il fulmine viene giù, e lascia la sua gemma.
  r.corsa.arma("dardi", 5); r.corsa.arma("fulmine", 5);
  const u0 = amb.stato().corsa.uccisi;
  avanzaCorsa(amb, r, 60 * 20, (s) => s.orda && s.orda.zombie.some((z) => z.tipo === "dragoFuoco" && z.stato !== "giu"));
  assert.ok(!amb.stato().orda || !amb.stato().orda.zombie.some((z) => z.tipo === "dragoFuoco" && z.stato !== "giu"), "il draghetto viene abbattuto");
  assert.ok(amb.stato().corsa.uccisi > u0);
  dentro(amb);
});

test("la corsa: il fulmine avvisa con la linea prima di cadere, il veleno lascia la pozza", () => {
  const { amb, r } = corsaAvviata({}, "mela", 8);
  inLotta(amb, r);
  r.corsa.arma("orbita", 0);
  // (se l'eroe li abbatte prima che tirino, ne arrivano altri)
  let saetta = null, pozze = 0;
  for (let i = 0; i < 30 && !(saetta && pozze > 0); i++) {
    r.corsa.prossimo("ondata");                                   // niente duelli: servono gli zombie
    const z = amb.stato().orda ? amb.stato().orda.zombie : [];
    if (!saetta && !z.some((q) => q.tipo === "dragoFulmine" && q.stato !== "giu")) vicinoAllEroe(amb, r, "dragoFulmine", 180);
    if (!pozze && !z.some((q) => q.tipo === "dragoVeleno" && q.stato !== "giu")) vicinoAllEroe(amb, r, "dragoVeleno", 220);
    avanzaCorsa(amb, r, 60, (s) => {
      for (const t of r.corsa.tiri()) if (t.tipo === "saetta" && !saetta) saetta = t;
      pozze = Math.max(pozze, s.corsa.pozze);
      return !(saetta && pozze > 0) && s.corsa.fase === "lotta";
    });
    if (amb.stato().corsa.fase !== "lotta") inLotta(amb, r);
  }
  assert.ok(saetta, "il draghetto elettrico tira il suo fulmine");
  assert.ok(saetta.t < 20, "e il fulmine resta un attimo solo linea, prima di cadere");
  assert.ok(pozze > 0, "il veleno a terra fa la pozza");
  dentro(amb);
});

test("la corsa: il botto scoppia, il gelido rallenta, il saltatore salta, lo sputatore sputa", () => {
  const { amb, r } = corsaAvviata({}, "robot", 21);
  inLotta(amb, r);
  r.corsa.arma("dardi", 0);
  r.corsa.senzaVolo();                                      // (in volo il gelido non lo morde e il botto non lo prende)
  // Il botto: arrivato addosso scoppia, e porta via anche gli zombie intorno.
  vicinoAllEroe(amb, r, "botto", 60);
  let scoppiato = false;
  const hp0 = amb.stato().corsa.hp, u0 = amb.stato().corsa.uccisi;
  avanzaCorsa(amb, r, 60 * 8, (s) => { scoppiato = !(s.orda && s.orda.zombie.some((z) => z.tipo === "botto" && z.stato !== "giu")); return !scoppiato; });
  assert.ok(scoppiato, "il botto è scoppiato (o è stato abbattuto prima)");
  assert.ok(amb.stato().corsa.uccisi > u0 || amb.stato().corsa.hp < hp0, "e qualcosa è successo");
  // Il gelido: il suo morso rallenta.
  // (se l'eroe lo abbatte prima che morda, ne arriva un altro)
  let gelato = 0;
  for (let i = 0; i < 30 && !gelato; i++) {
    if (!amb.stato().orda || !amb.stato().orda.zombie.some((z) => z.tipo === "gelido" && z.stato !== "giu")) vicinoAllEroe(amb, r, "gelido", 40);
    avanzaCorsa(amb, r, 60 * 2, (s) => { gelato = Math.max(gelato, s.corsa.gelato); return gelato === 0; });
  }
  // Il saltatore: da lontano salta, e in volo sta più in alto del terreno.
  // (se l'eroe lo abbatte prima, o gli è già addosso, ne arriva un altro da lontano)
  let salto = 0;
  for (let i = 0; i < 12 && salto < 20; i++) {
    if (amb.stato().corsa.fase !== "lotta") { r.corsa.prossimo("ondata"); inLotta(amb, r); r.corsa.senzaVolo(); }
    vicinoAllEroe(amb, r, "saltatore", 170);
    avanzaCorsa(amb, r, 60 * 2, (s) => { if (s.orda) for (const z of s.orda.zombie) if (z.tipo === "saltatore" && z.stato === "salto") salto = Math.max(salto, s.orda.base - z.y); return salto < 20 && s.corsa.fase === "lotta"; });
  }
  assert.ok(salto >= 20, "il saltatore si alza da terra: " + salto);
  // Lo sputatore: resta a distanza e sputa.
  let sputa = false;
  for (let i = 0; i < 12 && !sputa; i++) {
    if (!amb.stato().orda || !amb.stato().orda.zombie.some((z) => z.tipo === "sputatore" && z.stato !== "giu")) vicinoAllEroe(amb, r, "sputatore", 200);
    avanzaCorsa(amb, r, 60 * 2, (s) => { sputa = sputa || !!(s.orda && s.orda.zombie.some((z) => z.tipo === "sputatore" && z.stato === "sputa")); return !sputa && s.corsa.fase === "lotta"; });
  }
  assert.ok(sputa, "lo sputatore sputa da lontano");
  { const st = amb.stato(), f = amb.lottatore("robot");
    assert.ok(gelato > 0, "il morso del gelido rallenta (" + JSON.stringify({ fase: st.corsa.fase, round: st.corsa.round, imprevisti: st.corsa.imprevisti, vola: f.vola, ko: f.ko, azione: f.azione,
      invuln: st.corsa.invuln, scudo: st.corsa.scudo, gelidi: st.orda ? st.orda.zombie.filter((z) => z.tipo === "gelido").map((z) => z.stato + "@" + Math.round(z.x - f.bacino.x)) : null }) + ")"); }
  dentro(amb);
});

test("la corsa: le sorprese, lo zombie d'oro, la pioggia di gemme, il forziere col paracadute, la frenesia", () => {
  const { amb, r } = corsaAvviata({}, "robot", 3);
  inLotta(amb, r);
  assert.ok(r.corsa.sorpresa("oro"));
  assert.ok(amb.stato().orda.zombie.some((z) => z.tipo === "doro"), "lo zombie d'oro c'è");
  const g0 = amb.stato().corsa.gemme;
  assert.ok(r.corsa.sorpresa("gemme"));
  assert.ok(amb.stato().corsa.gemme >= g0 + 16, "piovono gemme");
  assert.ok(r.corsa.sorpresa("forziere"));
  assert.ok(amb.stato().corsa.forzieri > 0, "scende un forziere");
  assert.ok(r.corsa.sorpresa("frenesia"));
  assert.ok(amb.stato().corsa.frenesia > 0, "le armi vanno al doppio");
  // E da sole: in un minuto di lotta almeno tre.
  const { amb: a2, r: r2 } = corsaAvviata({}, "mela", 4);
  avanzaCorsa(a2, r2, 60 * 60);
  assert.ok(a2.stato().corsa.sorprese >= 3 || a2.stato().corsa.fase === "fine", "le sorprese arrivano da sole: " + a2.stato().corsa.sorprese);
  dentro(amb);
});

test("la corsa: in ogni round nemici da terra e in volo insieme, e i volanti cambiano quota", () => {
  const { amb, r } = corsaAvviata({}, "robot", 17);
  const aria = new Set(), terra = new Set(), quote = new Map();
  avanzaCorsa(amb, r, 60 * 90, (s) => {
    if (s.orda) for (const z of s.orda.zombie) {
      if (z.stato === "giu") continue;
      (z.volo ? aria : terra).add(s.corsa.round);
      if (z.volo && z.stato === "va") { const k = s.orda.zombie.indexOf(z) + ":" + z.tipo; const q = quote.get(k) || [1e9, -1e9]; quote.set(k, [Math.min(q[0], z.y), Math.max(q[1], z.y)]); }
    }
    return s.corsa.fase !== "fine" && !(s.corsa.round >= 4 && [...quote.values()].some(([a, b]) => b - a > 40));
  });
  const round = [...terra].filter((n) => n >= 1);
  assert.ok(round.length >= 2, "almeno due round giocati");
  for (const n of round) if (amb.stato().corsa.round > n) assert.ok(aria.has(n), "nel round " + n + " c'è anche chi vola");
  assert.ok([...quote.values()].some(([a, b]) => b - a > 40), "i volanti salgono e scendono, non stanno a una quota sola");
});

test("la corsa: l'eroe vola a prendere i volanti, e torna giù di schianto sulla folla", () => {
  const { amb, r } = corsaAvviata({}, "robot", 23);
  inLotta(amb, r);
  r.corsa.arma("dardi", 0);
  // (i corvacci si rimettono quando calano: l'eroe deve avere sempre qualcuno in alto da inseguire)
  const corvi = () => amb.stato().orda.zombie.filter((z) => z.tipo === "corvo" && z.stato !== "giu").length;
  let vola = false, alto = 0;
  for (let i = 0; i < 30 && !(vola && alto > 70); i++) {
    if (corvi() < 3) for (const d of [170, 240]) vicinoAllEroe(amb, r, "corvo", d);
    avanzaCorsa(amb, r, 60, (s) => {
      const f = s.lottatori.find((l) => l.tipo === "robot");
      if (f.vola) { vola = true; alto = Math.max(alto, s.orda.base - f.bacino.y); }
      return !(vola && alto > 70);
    });
  }
  assert.ok(vola, "con i volanti in alto l'eroe decolla");
  assert.ok(alto > 70, "e sale davvero: " + Math.round(alto));
  // Mentre è in aria, sotto si raduna la folla: quando torna giù ci piomba sopra.
  for (let i = 0; i < 100 && amb.stato().corsa.schianti === 0; i++) {
    // (lo scudo: la folla lì sotto non deve buttarlo giù né finire la corsa prima dello schianto)
    if (amb.stato().corsa.scudo < 60) { r.corsa.dai("scudo", 0); r.corsa.usa(0); }
    if (amb.stato().corsa.fase !== "lotta") { r.corsa.prossimo("ondata"); inLotta(amb, r); }
    const f = amb.lottatore("robot");
    if (f.vola && amb.stato().orda.zombie.filter((z) => !z.volo && z.stato !== "giu" && Math.abs(z.x - f.bacino.x) < 90).length < 3) for (const dx of [-30, 30]) r.zombie("lento", f.bacino.x + dx);
    if (!f.vola && corvi() < 2) vicinoAllEroe(amb, r, "corvo", 200);
    avanzaCorsa(amb, r, 30, (s) => s.corsa.schianti === 0);
  }
  assert.ok(amb.stato().corsa.schianti > 0, "lo schianto sulla folla");
  dentro(amb);
});

test("la corsa: col passare dei minuti gli zombie reggono di più e mordono più forte", () => {
  const { amb, r } = corsaAvviata({}, "robot", 9);
  inLotta(amb, r);
  r.corsa.minuti(0);
  const debole = vicinoAllEroe(amb, r, "lento", 300).hp;
  r.corsa.ferisci(10);
  const dPrima = amb.stato().corsa.hpMax - amb.stato().corsa.hp;
  r.corsa.dai("pozione", 0); r.corsa.usa(0);
  r.corsa.minuti(4);
  const forte = vicinoAllEroe(amb, r, "lento", 300).hp;
  const hp = amb.stato().corsa.hp;
  r.corsa.ferisci(10);
  const dDopo = hp - amb.stato().corsa.hp;
  assert.ok(forte > debole * 3, "al quarto minuto uno zombie regge molto di più: " + debole + " → " + forte);
  assert.ok(dDopo > dPrima * 2, "e lo stesso colpo fa più male: " + dPrima + " → " + dDopo);
});

// ·· LA TASTIERA (09/10/2026) ··
test("nel campo di ricerca vuoto si scrive: il primo tasto non gli toglie il fuoco a gioco chiuso", () => {
  // 10/11/2026: dal 21/10 un campo vuoto perdeva il fuoco al primo tasto anche senza corsa né controller,
  // e nella ricerca non si scriveva (si poteva solo incollare).
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  amb.avanza(30);
  let sfocato = 0;
  const campo = { tagName: "INPUT", type: "search", value: "", offsetParent: {}, blur() { sfocato++; } };
  if (amb.stato().radiale && amb.stato().radiale.aperto) r.tastoGiu("KeyH");
  assert.strictEqual(r.tastoGiu("KeyQ", { target: campo }), false, "la Q è di chi scrive");
  assert.strictEqual(sfocato, 0, "il campo vuoto resta col cursore");
});
test("la tastiera: Q E R… fanno le mosse del controller, le frecce camminano, Z mira e spara; mai mentre si scrive", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  amb.avanza(60);
  const chi = amb.stato().tastiera.chi;
  // (se in quel momento è a terra, si riprova finché si rialza)
  let fatto = false;
  for (let i = 0; i < 60 && !fatto; i++) { fatto = r.tastoGiu("KeyQ"); if (!fatto) amb.avanza(5); }
  assert.ok(fatto, "Q: la prima mossa del controller parte");
  assert.ok(["pugno", "avanza"].includes(amb.lottatore(chi).azione), "un pugno (o la corsa per arrivarci): " + amb.lottatore(chi).azione);
  assert.strictEqual(r.tastoGiu("KeyQ", { target: { tagName: "INPUT" } }), false, "nei campi di testo i tasti sono di chi scrive");
  assert.strictEqual(r.tastoGiu("KeyQ", { ctrlKey: true }), false, "con Ctrl i tasti sono del browser");
  assert.strictEqual(r.tastoGiu("KeyM"), false, "un tasto senza azione resta alla pagina");
  amb.avanza(60);
  // ←: verso sinistra (dal 16/10/2026 si cammina con le frecce: A, W e D sono l'onda, l'aura e i pugni).
  let x0 = null, mosso = false;
  for (let i = 0; i < 80 && !mosso; i++) {
    const f = amb.lottatore(chi);
    if (x0 === null && r.tastoGiu("ArrowLeft")) x0 = f.bacino.x;
    else if (x0 !== null) { r.tastoGiu("ArrowLeft", { repeat: true }); mosso = f.bacino.x < x0 - 25; }
    amb.avanza(4);
  }
  assert.ok(mosso, "← tenuto premuto: si cammina a sinistra");
  // G cambia chi si comanda; H apre il controller.
  r.tastoGiu("KeyG");
  assert.notStrictEqual(amb.stato().tastiera.chi, chi, "G: si passa all'altro");
  const aperto = amb.stato().tastiera.controller;
  r.tastoGiu("KeyH");
  assert.strictEqual(amb.stato().tastiera.controller, !aperto, "H: il controller si apre e si chiude");
  // Z: la mira; Z di nuovo: si spara.
  let mirando = false;
  for (let i = 0; i < 60 && !mirando; i++) { r.tastoGiu("KeyZ"); mirando = !!amb.stato().mira; if (!mirando) amb.avanza(5); }
  assert.ok(mirando, "Z apre la mira");
  r.tastoGiu("KeyZ");
  amb.avanza(2);
  assert.ok(!amb.stato().mira, "e Z spara");
  dentro(amb);
});

test("la tastiera nella corsa: A sceglie il robot, Q W E le carte, X C V gli oggetti, Z il colpo finale", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  amb.avanza(30); r.corsa.apri(5); amb.avanza(20);
  assert.ok(r.tastoGiu("KeyA"), "A: si gioca col robot (sta a sinistra)");
  assert.strictEqual(amb.stato().corsa.chi, "robot");
  avanzaCorsa(amb, r, 200);
  r.corsa.esperienza(70); amb.avanza(2);
  assert.ok(amb.stato().corsa.carte, "un livello: le carte");
  assert.ok(r.tastoGiu("KeyW"), "W prende la seconda carta");
  assert.ok(!amb.stato().corsa.carte || amb.stato().corsa.liv > 1);
  avanzaCorsa(amb, r, 5);
  r.corsa.ferisci(40);
  const hp = amb.stato().corsa.hp;
  r.corsa.dai("pozione", 1);
  assert.ok(r.tastoGiu("KeyC"), "C usa il secondo oggetto");
  assert.ok(amb.stato().corsa.hp > hp, "la pozione cura");
  r.corsa.energia(100);
  let partito = false;
  for (let i = 0; i < 60 && !partito; i++) { partito = r.tastoGiu("KeyZ"); if (!partito) avanzaCorsa(amb, r, 5); }
  assert.ok(partito && amb.stato().mira, "Z: il colpo finale parte con la mira");
});

test("la scelta del modo: A apre la corsa e nasconde personaggi e imprevisti, D o il tasto tornano al combattimento libero", () => {
  const amb = ambiente({ pannello: true });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  const sezioni = amb.tastiPannello["[data-solo-libero]"];
  assert.ok(sezioni.every((x) => !x.hidden), "di serie si lotta liberi: tutto il pannello");
  r.sceltaModo(true); amb.avanza(5);
  assert.ok(sezioni.every((x) => x.hidden), "mentre si sceglie, niente personaggi né imprevisti");
  assert.ok(r.tastoGiu("KeyA"), "A sceglie la corsa (il riquadro a sinistra)");
  assert.strictEqual(r.sceltaModo(), false);
  assert.strictEqual(amb.stato().corsa.fase, "scelta", "la corsa parte dalla scelta dell'eroe");
  assert.ok(sezioni.every((x) => x.hidden), "nella corsa il pannello tiene solo modalità e tastiera");
  amb.tastiPannello["[data-libero]"][0].ascolta.click();
  assert.strictEqual(amb.stato().corsa, null, "il combattimento libero chiude la corsa");
  assert.ok(sezioni.every((x) => !x.hidden), "e riapre personaggi e imprevisti");
  r.sceltaModo(true); amb.avanza(5);
  assert.ok(r.tastoGiu("KeyD"), "D: il combattimento libero");
  assert.strictEqual(r.sceltaModo(), false);
  assert.strictEqual(amb.stato().corsa, null);
  assert.ok(sezioni.every((x) => !x.hidden));
});

test("la tastiera si rimappa: il tasto nuovo si scambia col vecchio, e resta nel browser", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  amb.avanza(30);
  assert.strictEqual(r.mappaTasti().mossa1, "KeyQ", "di serie: Q");
  assert.strictEqual(r.mappaTasti().sinistra, "ArrowLeft");
  assert.strictEqual(r.mappaTasti().aura, "KeyW");
  assert.strictEqual(r.mappaTasti().finale, "KeyZ");
  r.rimappa("mossa1");
  r.tastoGiu("KeyM");
  assert.strictEqual(r.mappaTasti().mossa1, "KeyM");
  r.rimappa("mossa1");
  r.tastoGiu("KeyE");
  assert.strictEqual(r.mappaTasti().mossa1, "KeyE");
  assert.strictEqual(r.mappaTasti().mossa2, "KeyM", "E era della seconda mossa: le due si scambiano");
  r.rimappa("finale");
  r.tastoGiu("Escape");
  assert.strictEqual(r.mappaTasti().finale, "KeyZ", "Esc annulla");
  const salvati = JSON.parse(amb.memoria["mut-ring-tasti"]);
  assert.strictEqual(salvati.mossa1, "KeyE");
  const dopo = ambiente({ memoria: { "mut-ring-tasti": amb.memoria["mut-ring-tasti"] } });
  dopo.avanza(10);
  assert.strictEqual(dopo.finestra.__ring.mappaTasti().mossa2, "KeyM", "alla visita dopo i tasti sono quelli scelti");
});

// ·· L'AUDIO (09/10/2026) ··
// Un contesto audio finto: conta le note e i rumori che partono, e controlla che i valori siano numeri veri.
function audioFinto() {
  const conto = { contesti: 0, note: 0, rumori: 0, cattivi: 0 };
  const param = () => ({ value: 0, setValueAtTime(v) { if (!Number.isFinite(v)) conto.cattivi++; }, exponentialRampToValueAtTime(v) { if (!(v > 0) || !Number.isFinite(v)) conto.cattivi++; },
                         setTargetAtTime(v) { if (!Number.isFinite(v)) conto.cattivi++; } });
  const nodo = (extra) => Object.assign({ connect() {}, disconnect() {} }, extra);
  class Finto {
    constructor() { conto.contesti++; this.currentTime = 0; this.sampleRate = 8000; this.state = "running"; this.destination = nodo(); }
    createGain() { return nodo({ gain: param() }); }
    createDynamicsCompressor() { return nodo(); }
    createStereoPanner() { return nodo({ pan: param() }); }
    createBiquadFilter() { return nodo({ type: "", frequency: param(), Q: param() }); }
    createOscillator() { conto.note++; return nodo({ type: "", frequency: param(), detune: param(), start() {}, stop() {} }); }
    createBufferSource() { conto.rumori++; return nodo({ buffer: null, loop: false, start() {}, stop() {} }); }
    createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) }; }
    resume() {}
  }
  Finto.conto = conto;
  return Finto;
}

test("l'audio: spento finché non lo si accende, e la scelta resta", () => {
  const Finto = audioFinto();
  const amb = ambiente({ audio: Finto, pannello: true });
  const r = amb.finestra.__ring;
  amb.avanza(400);
  assert.strictEqual(Finto.conto.contesti, 0, "spento: nessun contesto audio, nessun suono");
  assert.strictEqual(amb.stato().audio.acceso, false);
  amb.tastiPannello["[data-audio]"][0].ascolta.click();
  assert.strictEqual(amb.stato().audio.acceso, true);
  assert.strictEqual(amb.memoria["mut-ring-audio"], "on", "la scelta resta nel browser");
  assert.strictEqual(Finto.conto.contesti, 1);
  r.comandi.audio(false);
  assert.strictEqual(amb.memoria["mut-ring-audio"], "off");
});

test("l'audio: la lotta suona, la mira canta, la corsa ha i suoi suoni, e nessun valore storto", () => {
  const Finto = audioFinto();
  const amb = ambiente({ audio: Finto, memoria: { "mut-ring-audio": "on" } });
  const r = amb.finestra.__ring;
  amb.premi(5, 5); amb.rilascia(5, 5);                          // il primo gesto sblocca l'audio
  const prima = Finto.conto.note + Finto.conto.rumori;
  amb.avanza(60 * 30);
  assert.ok(Finto.conto.note + Finto.conto.rumori > prima + 20, "picchiandosi, si sente");
  // (la mira non parte se in quel momento il robot è a terra: si riprova finché si rialza)
  for (let i = 0; i < 80 && !r.mira("robot"); i++) amb.avanza(5);
  amb.avanza(60);
  assert.ok(amb.stato().audio.anelli.includes("mira"), "mentre si mira suona una nota continua");
  r.spara();
  amb.avanza(400);
  r.corsa.apri(7); amb.avanza(20); r.corsa.scegli("mela"); avanzaCorsa(amb, r, 300);
  r.corsa.esperienza(70); r.corsa.forziere(); avanzaCorsa(amb, r, 20); r.corsa.vinci(); avanzaCorsa(amb, r, 300);
  r.corsa.finisci();
  assert.strictEqual(Finto.conto.cattivi, 0, "nessuna frequenza o volume che un browser vero rifiuterebbe");
  dentro(amb);
});

// --- Le magie nuove dei maghi (10/10/2026) ---------------------------------------
// Riccardo: «i maghi nello specifico crea magie diverse e intriganti e come mossa finale una
// magia verde che se ti prende ti toglie tutta la vita».
test("maghi: sciame di falene e pioggia di stelle partono e pungono", () => {
  const amb = ambiente({ memoria: { "mut-ring-stile": "maghi" } });
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(60);
  r.sposta("robot", 300); r.sposta("mela", 800);
  r.mossa("robot", "falene");
  let falene = 0;
  amb.avanza(30, (s) => { falene = Math.max(falene, s.falene); });
  assert.ok(falene >= 5, "lo sciame di falene non parte: " + falene);
  amb.avanza(120);
  r.sposta("robot", 300); r.sposta("mela", 800);
  r.mossa("robot", "stelle");
  let comete = 0;
  amb.avanza(90, (s) => { comete = Math.max(comete, s.comete); });
  assert.ok(comete >= 1, "le stelle non cadono");
  dentro(amb);
});

test("maghi: il cerchio di rune lega chi resta dentro; chi non c'è più, lo manca", () => {
  let legati = 0;
  for (let giro = 0; giro < 4 && !legati; giro++) {
    const amb = ambiente({ memoria: { "mut-ring-stile": "maghi" } });
    const r = amb.finestra.__ring;
    r.comandi.sorprese(false); amb.avanza(60);
    r.sposta("robot", 300); r.sposta("mela", 700);
    r.incanta("mela", "gelo");                       // ferma lì: non può uscire dal cerchio
    r.mossa("robot", "catene");
    amb.avanza(70, (s) => { if (s.lottatori.find((f) => f.tipo === "mela").legato) { legati++; return false; } });
  }
  assert.ok(legati >= 1, "le catene non legano chi resta nel cerchio");
});

test("maghi: la maledizione di smeraldo toglie tutta la vita in un colpo, e lo scudo non la ferma", () => {
  for (const scudo of [false, true]) {
    let ko = 0;
    for (let giro = 0; giro < 5 && !ko; giro++) {
      const amb = ambiente({ memoria: { "mut-ring-stile": "maghi" } });
      const r = amb.finestra.__ring;
      r.comandi.sorprese(false); r.roundFatale(false); amb.avanza(60);
      r.sposta("robot", 300); r.sposta("mela", 760);
      if (scudo) r.mossa("mela", "barriera"); else r.incanta("mela", "gelo");
      const p0 = amb.stato().punteggio.robot;
      assert.ok(amb.lottatore("mela").vita > 0.99, "la mela non parte con la vita piena");
      r.mossa("robot", "smeraldo");
      let verde = false;
      amb.avanza(260, (s) => {
        r.roundFatale(false);
        if (s.smeraldi) verde = true;
        if (s.punteggio.robot > p0) { ko++; return false; }
      });
      assert.ok(verde, "il raggio verde non parte");
      dentro(amb);
    }
    assert.ok(ko >= 1, scudo ? "lo scudo ferma la maledizione" : "la maledizione non manda K.O. in un colpo");
  }
  // Senza energia piena non parte.
  const amb = ambiente({ memoria: { "mut-ring-stile": "maghi", "mut-ring-radiale": "on" } });
  const r = amb.finestra.__ring;
  r.comandi.sorprese(false); amb.avanza(60);
  r.energia("robot", 99);
  const s = amb.stato();
  assert.strictEqual(s.radiale.accese[s.radiale.voci.indexOf("smeraldo")], false, "a energia non piena la maledizione deve restare spenta");
});


test("i comandi da telefono: mosse con icona ed energia, vita e punteggio dei due, cambio di personaggio", () => {
  const amb = ambiente({ estensione: true, memoria: { "mut-ring": "on" } });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  let m = r.mosse();
  assert.ok(m.voci.length >= 4, "almeno quattro mosse per i quattro tasti");
  for (const v of m.voci) assert.ok(v.id && v.icona && v.nome && typeof v.costo === "number" && typeof v.pronta === "boolean", JSON.stringify(v));
  assert.strictEqual(m.lottatori.length, 2);
  for (const l of m.lottatori) assert.ok(l.vita >= 0 && l.vita <= 1 && l.nome && l.colore, JSON.stringify(l));
  assert.deepStrictEqual(Object.keys(m.punteggio).sort(), ["mela", "robot"]);
  assert.strictEqual(m.lava, false, "senza __ringArena niente lava");
  assert.strictEqual(m.vuoleTocchi, false, "nel combattimento libero il canvas non chiede tocchi");
  const corpi = r.corpi();
  assert.strictEqual(corpi.length, 2);
  for (const c of corpi) assert.ok(c && c[2] > c[0] && c[3] > c[1], "un riquadro per ogni lottatore: " + JSON.stringify(c));
  r.sceltaModo(true); amb.avanza(2);
  assert.strictEqual(r.mosse().vuoleTocchi, true, "la scelta del modo si fa toccando");
  r.tastoGiu("KeyD"); amb.avanza(2);
  r.comandi.stile("guerrieri"); amb.avanza(5);
  m = r.mosse();
  assert.ok(m.voci.some((v) => v.costo > 0), "i super guerrieri hanno mosse a energia");
  const prima = m.chi;
  r.cambia();
  assert.notStrictEqual(r.mosse().chi, prima, "cambia passa all'altro lottatore");
});

test("l'arena di lava: si parte sulla piattaforma, chi cade nella lava dà il punto all'altro e rientra sulla piattaforma", () => {
  const pedana = [60, 520, 352, 545];
  const amb = ambiente({ estensione: true, larghezza: 412, altezza: 800, solidi: [pedana], arena: { lava: 90 }, memoria: { "mut-ring": "on", "mut-ring-cruento": "off" } });
  const r = amb.finestra.__ring;
  amb.avanza(40);
  const s = amb.stato();
  assert.strictEqual(s.pavimento, 710, "il pavimento è la superficie della lava");
  for (const f of s.lottatori) {
    assert.ok(f.cx > pedana[0] && f.cx < pedana[2], `${f.tipo} parte sulla piattaforma (x ${f.cx})`);
    assert.ok(Math.abs(f.base - pedana[1]) < 4, `${f.tipo} poggia sulla piattaforma (base ${f.base})`);
  }
  assert.strictEqual(r.mosse().lava, true);
  // (senza imprevisti, e col robot tenuto all'altro capo, lontano dal bordo: qui si prova la lava, non un fulmine
  // o un pugno a mezz'aria)
  r.comandi.sorprese(false);
  const fermo = () => r.sposta("robot", 300);
  // La mela spinta di peso oltre il bordo con la vita piena: vola in tempo e torna sulla piattaforma.
  fermo(); r.sposta("mela", 20);
  let salvata = false, bruciata = false;
  amb.avanza(300, (st) => { fermo(); const m = st.lottatori.find((f) => f.tipo === "mela"); if (m.esploso) bruciata = true; if (m.vola) salvata = true; });
  assert.ok(salvata && !bruciata, "con più di un quarto di vita si salva in volo (volata " + salvata + ", bruciata " + bruciata + ")");
  const mela = amb.lottatore("mela");
  assert.ok(mela.cx > pedana[0] && mela.cx < pedana[2], `torna sopra la piattaforma (x ${mela.cx})`);
  // Agli sgoccioli (un quarto di vita o meno) non ce la fa: cade, brucia, e il punto (o il K.O.) è del robot.
  amb.avanza(60);
  r.ferisci("mela", 0.8);
  assert.ok(r.mosse().lottatori[1].vita <= 0.25, "un quinto di vita");
  fermo(); r.sposta("mela", 20);
  bruciata = false;
  amb.avanza(300, (st) => { fermo(); if (st.lottatori.find((f) => f.tipo === "mela").esploso) bruciata = true; });
  assert.ok(bruciata, "chi ha poca vita e tocca la lava sparisce");
  assert.ok(amb.stato().punteggio.robot >= 1, "il punto è dell'altro: " + JSON.stringify(amb.stato().punteggio) + " finale " + JSON.stringify(amb.stato().finale) + " fatale " + JSON.stringify(amb.stato().fatale || null));
  // (dove ricompare, appena rientra: dopo torna a lottare e può anche ricadere)
  let rientro = null;
  amb.avanza(400, (st) => { const m = st.lottatori.find((f) => f.tipo === "mela"); if (!m.esploso && !m.fuori) { rientro = m.cx; return false; } });
  assert.ok(rientro !== null && rientro > pedana[0] && rientro < pedana[2], `rientra sulla piattaforma (x ${rientro})`);
  // Un minuto e mezzo di lotta, anche coi super guerrieri che volano: nessuno resta nella lava (nemmeno
  // volando a filo), nessuna coordinata impazzita.
  r.comandi.stile("guerrieri");
  amb.avanza(60 * 90, (st) => {
    for (const f of st.lottatori) {
      if (f.esploso || f.fuori) continue;
      for (const n in f.punti) assert.ok(Number.isFinite(f.punti[n][0]) && Number.isFinite(f.punti[n][1]), "coordinate NaN");
      assert.ok(f.bacino.y < st.pavimento + 5, `${f.tipo} dentro la lava senza bruciare`);
    }
  });
});

test("il ring dell'app: il tappeto è il pavimento e nessuno ci finisce sotto", () => {
  // 12/10/2026: col tappeto come pedana sopra il fondo dello schermo i lottatori ci scendevano sotto (si vedeva
  // nel video dello store). Ora il ring dà un pavimento rialzato: niente pedane, niente «sotto».
  const amb = ambiente({ estensione: true, larghezza: 412, altezza: 800, arena: { lava: 0, pavimento: 224 }, memoria: { "mut-ring": "on", "mut-ring-cruento": "off" } });
  amb.avanza(40);
  assert.strictEqual(amb.stato().pavimento, 576, "il pavimento è il piano del tappeto");
  assert.strictEqual(amb.finestra.__ring.mosse().lava, false, "non è lava");
  amb.avanza(60 * 90, (st) => {
    for (const f of st.lottatori) {
      if (f.esploso || f.fuori) continue;
      assert.ok(f.bacino.y < st.pavimento + 5, `${f.tipo} sotto il tappeto (bacino ${Math.round(f.bacino.y)})`);
    }
  });
  assert.ok(amb.stato().lottatori.every((f) => f.esploso || f.fuori || Math.abs(f.base - 576) < 60 || f.vola || f.jet), "a fine lotta sono sul tappeto o in aria");
});

test("la pausa ferma il tempo e il ciclo, e si riprende da dove si era", () => {
  const amb = ambiente({ estensione: true, memoria: { "mut-ring": "on" } });
  const r = amb.finestra.__ring;
  amb.avanza(60);
  assert.strictEqual(r.pausa(true), true);
  amb.avanza(2);
  const prima = JSON.stringify(amb.stato().lottatori.map((f) => f.punti));
  assert.strictEqual(amb.avanza(30), 0, "in pausa il ciclo non chiede altri fotogrammi");
  assert.strictEqual(JSON.stringify(amb.stato().lottatori.map((f) => f.punti)), prima, "in pausa niente si muove");
  assert.strictEqual(r.pausa(false), false);
  amb.avanza(60);
  assert.notStrictEqual(JSON.stringify(amb.stato().lottatori.map((f) => f.punti)), prima, "ripreso, si muovono di nuovo");
});

test("sopra la lava l'orda sta sulla piattaforma e gli zombie li cala un elicottero", () => {
  const pedana = [60, 520, 352, 545];
  const amb = ambiente({ estensione: true, larghezza: 412, altezza: 800, solidi: [pedana], arena: { lava: 90 }, memoria: { "mut-ring": "on", "mut-ring-cruento": "off" } });
  const r = amb.finestra.__ring;
  amb.avanza(40);
  r.orda(2, 7);
  let calati = 0, maxAlzo = 0;
  amb.avanza(60 * 20, (st) => {
    if (!st.orda) return;
    assert.strictEqual(Math.round(st.orda.base), pedana[1], "l'orda combatte sulla piattaforma, non sulla lava");
    for (const z of st.orda.zombie) {
      if (z.stato === "cala") { calati++; maxAlzo = Math.max(maxAlzo, st.orda.base - z.y); }
      if (!z.volo) assert.ok(z.x >= pedana[0] - 1 && z.x <= pedana[2] + 1, "gli zombie restano sulla piattaforma (x " + z.x + ")");
    }
  });
  assert.ok(calati > 0, "gli zombie arrivano calati dall'alto");
  assert.ok(maxAlzo > 100, "e partono ben sopra la piattaforma (" + maxAlzo + ")");
});

test("nell'app gli oggetti restano a un decimo dai bordi, e un oggetto irraggiungibile non incastra nessuno", () => {
  // Uno schermo largo: i lottatori partono al centro, lontani dai due sassi posati fermi contro i bordi.
  const amb = ambiente({ estensione: true, larghezza: 1200, altezza: 800, globali: { __ringBordoOggetti: 0.1 }, memoria: { "mut-ring": "on", "mut-ring-cruento": "off" } });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  const i = r.lanciaTelefono(8, 780, 0, 0, "sasso");
  const j = r.lanciaTelefono(1192, 780, 0, 0, "sasso");
  amb.avanza(110);
  const tel = amb.stato().telefoni;
  if (process.env.SONDA) console.log("SONDA", JSON.stringify(tel));
  for (const k of [i, j]) {
    const t = tel[k];
    assert.ok(t, "il sasso c'è ancora");
    assert.ok(t.stato !== "libero" || (t.x >= 1200 * 0.1 - 2 && t.x <= 1200 * 0.9 + 2), "fermo, è rientrato dentro il decimo (x " + Math.round(t.x) + ", " + t.stato + ")");
    assert.ok(t.stato === "libero" || t.stato === "portato", "si è fermato o è stato raccolto (" + t.stato + ")");
  }
});

test("la grafica dell'app: 120 fps interpolati senza spostare niente, risoluzione dal canvas, dettaglio basso con meno particelle", () => {
  const amb = ambiente({ estensione: true, memoria: { "mut-ring": "on", "mut-ring-cruento": "off" } });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  assert.strictEqual(JSON.stringify(r.grafica({})), JSON.stringify({ fps: 0, risoluzione: 0, dettaglio: "medio", particelle: 320 }), "di serie tutto come prima");
  const g = r.grafica({ fps: 120, risoluzione: 0.5, dettaglio: "basso" });
  assert.strictEqual(g.fps, 120); assert.strictEqual(g.particelle, 90);
  assert.strictEqual(amb.tela.width, 600, "metà densità: il canvas largo la metà dei pixel (" + amb.tela.width + ")");
  // Dopo ogni fotogramma interpolato i corpi tornano dove li ha messi la fisica: nessuna deriva, niente NaN.
  amb.avanza(60 * 20, (s) => {
    for (const f of s.lottatori) for (const n in f.punti) assert.ok(Number.isFinite(f.punti[n][0]) && Number.isFinite(f.punti[n][1]), "coordinate NaN");
  });
  dentro(amb);
  assert.strictEqual(r.grafica({ fps: 45, dettaglio: "boh" }).fps, 0, "valori strani: si torna al solito");
  assert.strictEqual(r.grafica({}).dettaglio, "medio");
});

// --- 16/10/2026: Limit Break, maghi a distanza, meno tempi morti ---

test("super guerrieri: la trasformazione si chiama Limit Break, e lo scrive", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  r.comandi.stile("guerrieri");
  let visto = false, ordinato = false, quando = -1e9;
  amb.avanza(60 * 40, (s) => {
    const f = s.lottatori.find((l) => l.tipo === "robot");
    // (richiesto di nuovo ogni quattro secondi: un colpo a metà carica la interrompe, circa una volta su dieci)
    if (s.tempo - quando > 240 && f.ki >= 40 && !f.ko && r.ordina("robot", "trasforma")) { ordinato = true; quando = s.tempo; }
    if (s.scritte.some((x) => /^LIMIT BREAK/.test(x))) { visto = true; return false; }
    if (s.scritte.some((x) => /SOVRACCARICO/.test(x))) assert.fail("si chiama ancora sovraccarico");
  });
  assert.ok(ordinato, "in quaranta secondi non si è potuto chiedere il Limit Break");
  assert.ok(visto, "il Limit Break non ha scritto il suo nome");
});

test("maghi: lottano a distanza (fascia di tiro), senza raffiche di pugni", () => {
  let somma = 0, conti = 0, attaccati = 0, pugni = 0;
  for (let prova = 0; prova < 3; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    amb.finestra.__ring.comandi.stile("maghi");
    amb.avanza(60 * 60, (s) => {
      const [a, b] = s.lottatori;
      if (a.ko || b.ko || a.esploso || b.esploso || a.preso || b.preso) return;
      const d = Math.abs(a.bacino.x - b.bacino.x) / s.scala;
      somma += d; conti++;
      if (d < 40) attaccati++;
      for (const f of s.lottatori) if (f.azione === "rush") pugni++;
    });
  }
  const media = somma / conti;
  assert.ok(media > 140, "i maghi si tengono troppo vicini: distanza media " + media.toFixed(0));
  assert.ok(attaccati / conti < 0.08, "i maghi passano troppo tempo attaccati: " + (100 * attaccati / conti).toFixed(1) + "%");
  assert.strictEqual(pugni, 0, "un mago ha fatto la raffica di pugni dei super guerrieri");
});

test("maghi: la sparizione porta lontano dall'avversario, la respinta lo butta via", () => {
  let sparito = false, respinto = false;
  for (let prova = 0; prova < 20 && !(sparito && respinto); prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.stile("maghi");
    amb.avanza(60 * 8);                                  // il mana si ricarica
    // (una mossa per prova, a mana pieno: dopo la sparizione il mana spesso non bastava più per la respinta)
    for (const [mossa, prova2] of [[prova % 2 ? "respinta" : "teletrasporto", 0]]) {
      r.sposta("robot", 560); r.sposta("mela", 600);
      amb.avanza(2);
      const s0 = amb.stato(), d0 = Math.abs(s0.lottatori[0].bacino.x - s0.lottatori[1].bacino.x);
      if (!r.ordina("robot", mossa)) continue;
      let dMax = d0;
      amb.avanza(mossa === "respinta" ? 50 : 3, (s) => { dMax = Math.max(dMax, Math.abs(s.lottatori[0].bacino.x - s.lottatori[1].bacino.x)); });
      if (mossa === "teletrasporto" && dMax - d0 > 70 * s0.scala) sparito = true;
      if (mossa === "respinta" && dMax - d0 > 25 * s0.scala) respinto = true;
      void prova2;
    }
  }
  assert.ok(sparito, "la sparizione dei maghi non porta lontano");
  assert.ok(respinto, "la respinta non allontana l'avversario");
});

test("chi sta su un elemento largo e l'altro sotto non può salire: scende attraverso, non cammina fino al bordo", () => {
  let veloce = 0, attraverso = false;
  for (let prova = 0; prova < 6; prova++) {
    // (un elemento spesso: uno sottile non regge chi ci cade sopra floscio, e il robot finirebbe giù da solo)
    const amb = ambiente({ solidi: [[60, 470, 1140, 560]] });
    amb.avanza(30);
    amb.porta("robot", 600, 300);
    amb.rilascia(600, 300);
    amb.finestra.__ring.sposta("mela", 620);
    let giu = null;
    amb.avanza(60 * 6, (s) => {
      const f = s.lottatori.find((l) => l.tipo === "robot");
      if (f.attraversa) attraverso = true;
      if (giu === null && f.base > 600 && !f.ko) { giu = s.tempo; return false; }
    });
    if (giu !== null) veloce++;
  }
  assert.ok(attraverso, "nessuno si è lasciato cadere attraverso l'elemento");
  assert.ok(veloce >= 4, "dall'elemento largo si è sceso in fretta solo " + veloce + " volte su 6");
});

// --- 16/10/2026: il ciclo della corsa (missioni, il capo ogni cinque round, rimescola) ---

test("la corsa: ogni cinque livelli di minaccia arriva il capo, e il suo forziere ha tre premi", () => {
  const { amb, r } = corsaAvviata();
  const tipi = [];
  for (let i = 0; i < 11; i++) {
    avanzaCorsa(amb, r, 60);
    const s = amb.stato().corsa;
    tipi[s.round - 1] = s.tipo;
    if (s.round === 5) {
      r.corsa.forziere();
      assert.ok(amb.stato().corsa.bottino >= 3, "il forziere del capo ha tre premi");
    }
    r.corsa.vinci();
  }
  assert.strictEqual(tipi[4], "boss", "a minaccia 5 il capo: " + tipi.join(","));
  assert.strictEqual(tipi[9], "boss", "a minaccia 10 il capo: " + tipi.join(","));
  for (const i of [0, 1, 2, 3, 5, 6, 7, 8, 10]) assert.notStrictEqual(tipi[i], "boss", "il capo solo ogni cinque: " + tipi.join(","));
  dentro(amb);
});

test("la corsa: le missioni restano fra una corsa e l'altra, si annunciano, pagano e salgono di gradino", () => {
  const { amb, r } = corsaAvviata();
  r.corsa.missioni({ attive: ["round", "uccisi", "evo"], gradi: {} });
  r.corsa.banca(0);
  avanzaCorsa(amb, r, 200);
  r.corsa.conta("uccisi", 85);
  let annunciata = false;
  avanzaCorsa(amb, r, 60, (s) => { if (s.scritte.indexOf("MISSIONE COMPIUTA!") >= 0) annunciata = true; });
  assert.ok(annunciata, "la missione compiuta in corsa non si annuncia");
  assert.strictEqual(JSON.stringify(amb.stato().corsa.annunciate), '["uccisi"]');
  r.corsa.finisci();
  const s = amb.stato();
  assert.strictEqual(JSON.stringify(s.corsa.missioniFatte), '["uccisi:80"]');
  assert.ok(s.banca >= 40, "il premio della missione non è arrivato in banca: " + s.banca);
  const m = r.corsa.missioni();
  assert.strictEqual(m.gradi.uccisi, 1, "il tipo sale di gradino");
  assert.strictEqual(m.attive.length, 3);
  assert.ok(m.attive.indexOf("uccisi") < 0, "al posto della missione fatta entra un altro tipo: " + m.attive);
  // Restano nel browser: un ambiente nuovo con la stessa memoria le ritrova.
  const amb2 = ambiente({ memoria: Object.assign({}, amb.memoria) });
  amb2.avanza(5);
  assert.strictEqual(JSON.stringify(amb2.finestra.__ring.corsa.missioni()), JSON.stringify(m));
});

test("la corsa: alle carte di un livello si rimescola una volta, e una in più per ogni dado della bottega", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 100);
  r.corsa.apriLivello();
  let s = amb.stato().corsa;
  assert.ok(s.carte && s.carte.length === 3, "le carte del livello");
  assert.strictEqual(s.rimescola, 1);
  assert.ok(r.corsa.rimescola(), "il primo rimescolo va");
  s = amb.stato().corsa;
  assert.strictEqual(s.rimescola, 0);
  assert.ok(s.carte && s.carte.length === 3, "dopo il rimescolo, tre carte");
  assert.strictEqual(r.corsa.rimescola(), false, "finiti i rimescoli non si rimescola");
  const { amb: a2 } = corsaAvviata({ memoria: { "mut-ring-bottega": JSON.stringify({ dadi: 2 }) } });
  assert.strictEqual(a2.stato().corsa.rimescola, 3, "con due dadi in bottega i rimescoli sono tre");
});

// --- 16/10/2026: il parry (S al momento giusto), la carica letale, i primi round lenti ---

test("parry: S premuto appena prima del colpo lo annulla, l'altro resta scoperto e arriva il contrattacco", () => {
  let riusciti = 0;
  for (let k = 0; k < 4; k++) {
    const amb = ambiente(); const r = amb.finestra.__ring;
    amb.avanza(60); r.comandi.sorprese(false);
    r.sposta("robot", 500); r.sposta("mela", 528); amb.avanza(2);
    r.tastoGiu("KeyS");
    r.ordina("mela", "pugno");
    const scritte = new Set(); let contro = false, stordita = 0;
    // (dal 18/10/2026 il contrattacco di chi gioca è la sequenza in scena a rallentatore: il primo colpo arriva più tardi)
    amb.avanza(170, (s) => {
      for (const x of s.scritte) scritte.add(x);
      const R = s.lottatori.find((l) => l.tipo === "robot"), M = s.lottatori.find((l) => l.tipo === "mela");
      if (R.azione === "contro") contro = true;
      stordita = Math.max(stordita, M.stordito || 0);
    });
    if ([...scritte].some((x) => /^PARRY/.test(x))) {
      riusciti++;
      assert.strictEqual(amb.lottatore("robot").danni, 0, "col parry il colpo non fa niente");
      assert.ok(contro, "dopo il parry parte il contrattacco");
      assert.ok(stordita >= 60, "chi ha tirato il colpo resta scoperto");
      assert.ok(amb.lottatore("mela").danni > 0 || amb.lottatore("mela").ko > 0, "il contrattacco va a segno");
    }
  }
  assert.ok(riusciti >= 3, "il parry al momento giusto riesce solo " + riusciti + " volte su 4");
});

test("parry: premuto troppo presto è solo una parata; tenuto è guardia, lasciato finisce", () => {
  const amb = ambiente(); const r = amb.finestra.__ring;
  amb.avanza(60); r.comandi.sorprese(false);
  r.sposta("robot", 500); r.sposta("mela", 900); amb.avanza(2);
  r.tastoGiu("KeyS");
  amb.avanza(90);
  assert.strictEqual(amb.lottatore("robot").azione, "para", "tenendo premuto si resta in guardia");
  r.tastoSu("KeyS");
  amb.avanza(10);
  assert.notStrictEqual(amb.lottatore("robot").azione, "para", "lasciato il tasto la guardia finisce");
  // Troppo presto: la finestra è passata, il colpo è parato e basta.
  let parry = 0, parato = 0;
  for (let k = 0; k < 4; k++) {
    const a2 = ambiente(); const r2 = a2.finestra.__ring;
    a2.avanza(60); r2.comandi.sorprese(false);
    // (la mela lontana mentre si aspetta: non deve colpire da sola dentro la finestra)
    r2.sposta("robot", 500); r2.sposta("mela", 900); a2.avanza(2);
    r2.tastoGiu("KeyS");
    a2.avanza(40);
    if (a2.lottatore("robot").azione !== "para") continue;
    r2.sposta("mela", 528); a2.avanza(1);
    r2.ordina("mela", "pugno");
    const sc = new Set();
    a2.avanza(40, (s) => { for (const x of s.scritte) sc.add(x); });
    if ([...sc].some((x) => /^PARRY/.test(x))) parry++; else if (sc.has("PARATO!")) parato++;
  }
  assert.ok(parato > parry, "premuto mezzo secondo prima deve essere una parata, non un parry (parry " + parry + ", parate " + parato + ")");
});

function corsaConLetale(premi) {
  const amb = ambiente(); const r = amb.finestra.__ring;
  amb.avanza(30); r.corsa.apri(503); amb.avanza(20); r.corsa.scegli("robot");
  let premuto = false, vista = false, hpPrima = null, protetto = false;
  const scritte = new Set(), dopo = new Set();      // (dopo: solo le scritte comparse da quando la carica è vicina)
  amb.avanza(60 * 40, (s) => {
    const c = s.corsa;
    if (!c) return false;
    if (c.carte) r.corsa.carta(0);
    if (c.forziere) r.corsa.chiudiForziere();
    for (const x of s.scritte) { scritte.add(x); if (hpPrima !== null) dopo.add(x); }
    const f = s.lottatori.find((l) => l.tipo === "robot");
    if (s.orda) for (const z of s.orda.zombie) {
      if (z.stato === "mira") vista = true;
      if (z.stato === "letale" && hpPrima === null) {
        const d = Math.abs(z.x - f.bacino.x);
        if (d < 75 && d > 40) { hpPrima = c.hp; if (premi) premuto = r.tastoGiu("KeyS"); }
      }
    }
    // (finita la carica, cioè nessuno più in rincorsa: si guarda com'è andata)
    if (hpPrima !== null && !(s.orda && s.orda.zombie.some((z) => z.stato === "letale"))) {
      protetto = c.invuln > 0 || c.scudo > 0;
      return false;
    }
  });
  return { amb, r, premuto, vista, hpPrima, scritte, dopo, protetto };
}

test("carica letale: la scintilla rossa, la rincorsa; col parry niente danni e il contrattacco letale ad area", () => {
  // (ogni tanto la carica va a vuoto da sola, oltre l'eroe o fuori tempo: allora si riprova, fino a tre corse)
  let prova;
  for (let k = 0; k < 3; k++) {
    prova = corsaConLetale(true);
    if (["CONTRO LETALE!", "SBAM!", "PARATO!"].some((x) => prova.dopo.has(x))) break;
  }
  const { amb, premuto, vista, hpPrima, scritte } = prova;
  assert.ok(vista, "nei primi round della corsa la carica letale arriva");
  assert.ok(premuto, "la parata deve partire");
  assert.ok(scritte.has("CONTRO LETALE!"), "il parry sulla carica dà il contrattacco letale");
  assert.ok([...scritte].some((x) => /PARRY!$/.test(x) && /S/.test(x)), "la prima carica della corsa insegna il tasto");
  assert.strictEqual(amb.stato().corsa.hp, hpPrima, "col parry non si prende danno");
  dentro(amb);
});

test("carica letale: senza parata fa male", () => {
  let fatto = false;
  for (let k = 0; k < 3 && !fatto; k++) {
    const { amb, hpPrima, dopo, protetto } = corsaConLetale(false);
    // (l'IA dell'eroe ogni tanto para da sola; e appena colpito, o con lo scudo, l'eroe non prende danni)
    if (hpPrima === null || !dopo.has("SBAM!") || protetto) continue;
    assert.ok(amb.stato().corsa.hp < hpPrima, "presa in pieno, la carica letale toglie vita");
    fatto = true;
  }
  assert.ok(fatto, "in tre corse la carica letale non ha mai preso l'eroe in pieno");
});

test("corsa: i primi round hanno pochi nemici e lenti, poi il ritmo cresce", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 80);
  const primo = amb.stato().orda.ricetta;
  assert.ok(primo.totale <= 15, "il primo round deve avere pochi nemici: " + primo.totale);
  assert.ok(primo.insieme <= 6, "pochi alla volta: " + primo.insieme);
  r.corsa.salta(7); r.corsa.prossimo("ondata"); r.corsa.vinci();
  avanzaCorsa(amb, r, 140);
  const ottavo = amb.stato().orda.ricetta;
  assert.ok(ottavo.totale >= primo.totale * 3, "all'ottavo round molti di più: " + ottavo.totale + " contro " + primo.totale);
});

test("corsa: a fine corsa il premio in crediti, contato su quello che si è fatto", () => {
  const { amb, r } = corsaAvviata();
  r.corsa.banca(0);
  avanzaCorsa(amb, r, 200);
  r.corsa.conta("uccisi", 40); r.corsa.conta("parry", 5); r.corsa.conta("capi", 1);
  r.corsa.finisci();
  const s = amb.stato();
  assert.ok(s.corsa.premio >= 12 + 10 + 20 + 30, "il premio conta round, nemici, parry e capi: " + s.corsa.premio);
  assert.ok(s.banca >= s.corsa.premio, "il premio finisce nei crediti");
});

test("allenamento: si compra coi crediti, resta per sempre, vale solo per quel personaggio e lo rende più forte", () => {
  const memoria = {};
  const amb = ambiente({ memoria }); const r = amb.finestra.__ring;
  amb.avanza(30); r.corsa.apri(77); amb.avanza(20);
  r.corsa.banca(5000);
  for (const id of ["tempra", "tempra", "arsenale", "riflessi", "seconda"]) assert.ok(r.corsa.allena("robot", id), "si allena " + id);
  assert.strictEqual(r.corsa.allena("robot", "seconda"), false, "oltre il massimo non si compra");
  r.corsa.banca(0);
  assert.strictEqual(r.corsa.allena("robot", "colpo"), false, "senza crediti non si compra");
  assert.ok(r.corsa.scegli("robot"));
  let s = amb.stato().corsa;
  assert.strictEqual(s.hpMax, 120 + 24, "la tempra aggiunge vita: " + s.hpMax);
  const livelli = Object.values(s.armi).sort();
  assert.strictEqual(JSON.stringify(livelli), "[1,2]", "arsenale (arma di partenza al livello 2) e seconda arma: " + JSON.stringify(s.armi));
  assert.strictEqual(s.riflessi, 1);
  // Resta nel browser; e la mela non ne sa niente.
  const amb2 = ambiente({ memoria: Object.assign({}, memoria) }); const r2 = amb2.finestra.__ring;
  amb2.avanza(30); r2.corsa.apri(78); amb2.avanza(20);
  assert.ok(r2.corsa.scegli("mela"));
  assert.strictEqual(amb2.stato().corsa.hpMax, 120, "l'allenamento del robot non vale per la mela");
  assert.strictEqual(JSON.stringify(r2.corsa.allenamento()), JSON.stringify(r.corsa.allenamento()), "l'allenamento resta fra un'apertura e l'altra");
});

// ·· Il bruto armato e il fucile-sega (16/10/2026) ··
// Una corsa al primo round con l'orda, e un bruto a qualche passo dall'eroe.
function corsaColBruto(seme, dx = 230) {
  const { amb, r } = corsaAvviata({}, "robot", seme);
  avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
  const f = amb.lottatore("robot");
  r.zombie("bruto", Math.min(1100, f.bacino.x + dx));
  return { amb, r };
}
// Segue la prima granata del bruto finché scoppia (o esce); `premi`: S quando sta per arrivare.
function seguiGranata(amb, r, premi) {
  let vista = false, hpPrima = null, rimandata = false, finita = false, protetto = false, premuto = false;
  const scritte = new Set();
  avanzaCorsa(amb, r, 60 * 14, (s) => {
    for (const x of s.scritte) scritte.add(x);
    const g = r.corsa.tiri().find((t) => t.tipo === "granata");
    if (g && !vista) { vista = true; hpPrima = s.corsa.hp; }
    if (g && g.rimandata) rimandata = true;
    // (al lampo bianco sulla granata, e una volta sola, come un giocatore: premuto a ripetizione il parry si chiude)
    if (g && premi && !premuto && !g.rimandata && !g.parata && g.avvisata) premuto = r.tastoGiu("KeyS");
    if (vista && !g) { finita = true; protetto = s.corsa.invuln > 0 || s.corsa.scudo > 0; return false; }
  });
  return { vista, hpPrima, rimandata, finita, protetto, scritte, hp: amb.stato().corsa.hp };
}

test("bruto armato: tiene la distanza, tira la granata a parabola, e presa in pieno fa male", () => {
  let colpito = false, viste = 0;
  for (let k = 0; k < 4 && !colpito; k++) {
    const { amb, r } = corsaColBruto(900 + k);
    const g = seguiGranata(amb, r, false);
    if (!g.vista) continue;
    viste++;
    assert.ok([...g.scritte].some((x) => /rimandala/.test(x)), "la prima granata della corsa insegna il tasto");
    // (se la granata è scoppiata lontano, o l'eroe era appena stato colpito, non conta)
    if (g.finita && !g.protetto && g.hp < g.hpPrima) colpito = true;
    dentro(amb);
  }
  assert.ok(viste > 0, "il bruto non ha mai tirato una granata");
  assert.ok(colpito, "in quattro corse la granata non ha mai fatto male");
});

test("bruto armato: col parry al momento giusto la granata torna indietro e scoppia fra gli zombie", () => {
  let fatto = false;
  for (let k = 0; k < 4 && !fatto; k++) {
    const { amb, r } = corsaColBruto(920 + k);
    const g = seguiGranata(amb, r, true);
    if (!g.rimandata) continue;
    assert.ok(amb.stato().corsa.granateRimandate >= 1, "la granata rimandata va contata");
    assert.ok([...g.scritte].some((x) => /RIMANDATA/.test(x)), "si scrive che è stata rimandata");
    fatto = true;
    dentro(amb);
  }
  assert.ok(fatto, "in quattro corse il parry non ha mai rimandato la granata");
});

test("bruto armato: morendo lascia il fucile-sega, e l'eroe lo prende in mano", () => {
  let preso = false, lasciato = false;
  // (cinque tentativi: la bestia agile del 18/10/2026 sera schiva, e l'eroe automatico ci mette di più ad abbatterla;
  // misurato su dieci semi, prima e dopo, non la prende in un minuto 3-4 volte su 10)
  for (let k = 0; k < 5 && !preso; k++) {
    const { amb, r } = corsaColBruto(940 + k, 45);           // (addosso: da lontano il bruto tiene la distanza)
    avanzaCorsa(amb, r, 60 * 60, (s) => {
      if ((s.corsa.aTerra || []).indexOf("motosega") >= 0) lasciato = true;
      if (s.lottatori.find((l) => l.tipo === "robot").arma === "motosega") { preso = true; return false; }
    });
    dentro(amb);
  }
  // (accanto al bruto l'eroe lo prende nello stesso fotogramma in cui cade: preso vuol dire anche lasciato)
  assert.ok(lasciato || preso, "il bruto non ha lasciato il fucile-sega");
  assert.ok(preso, "l'eroe non ha preso il fucile-sega");
});

test("fucile-sega: la parata è l'agguato, il primo che arriva va in due a rallentatore e la sega si rompe", () => {
  // (18/10/2026 sera, Riccardo: «quando ho il fucile con motosega in mano e premo la difesa mi metto in modalità che appena
  // un avversario arriva lo affetto in due… ogni volta che uso la motosega si rompe e la butto via»)
  const { amb, r } = corsaAvviata({}, "robot", 960);
  avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
  r.corsa.lascia("motosega");
  let f = amb.lottatore("robot");
  let inMano = false, segaDaSolo = false;
  avanzaCorsa(amb, r, 60 * 6, (s) => {
    const e = s.lottatori.find((l) => l.tipo === "robot");
    if (e.azione === "sega") segaDaSolo = true;
    if (e.arma === "motosega") { inMano = true; return false; }
  });
  assert.ok(inMano, "passandoci sopra il fucile-sega va in mano");
  assert.ok(r.tempoParry().sega, "il tasto della parata lo sa: in mano c'è la sega");
  // un tocco solo della parata: l'agguato resta anche lasciato il tasto
  assert.ok(r.premi("para")); r.lascia("para");
  f = amb.lottatore("robot");
  assert.ok(r.tempoParry().agguato, "in agguato");
  amb.avanza(20);
  assert.strictEqual(amb.lottatore("robot").azione, "para", "lasciato il tasto, l'agguato non si chiude subito");
  for (const dx of [90, -120]) r.zombie("lento", amb.lottatore("robot").bacino.x + dx);
  let squarcio = false, scritta = false, rotta = false, prima = null;
  avanzaCorsa(amb, r, 60 * 8, (s) => {
    const e = s.lottatori.find((l) => l.tipo === "robot");
    if (e.azione === "sega") segaDaSolo = true;
    if (e.azione === "squarcio") { squarcio = true; if (prima === null) prima = s.orda.uccisi; }
    if (s.scritte.some((x) => x === "SQUARCIATO!")) scritta = true;
    if (s.scritte.some((x) => x === "SEGA ROTTA!") && e.arma !== "motosega") { rotta = true; return false; }
  });
  assert.ok(squarcio, "il primo che arriva a portata: lo squarcio");
  assert.ok(scritta, "«SQUARCIATO!»");
  assert.ok(rotta, "dopo il taglio la sega si rompe e non è più in mano");
  assert.ok(amb.stato().orda.uccisi > prima, "lo zombie tagliato è giù");
  assert.ok(!segaDaSolo, "chi gioca non sega più da solo: la sega è solo l'agguato");
  dentro(amb);
});

test("ring.js: nessuna funzione dichiarata due volte allo stesso livello (la seconda copre la prima senza errori)", () => {
  // Successo due volte: `sparisci` dei maghi copriva quella del volo fuori, e il getto del jetpack (`fiammata`)
  // era coperto dal lanciafiamme, sicché non si vedeva.
  const nomi = SORGENTE.match(/^  function [A-Za-z0-9_]+/gm).map((x) => x.slice(11));
  const doppi = nomi.filter((n, i) => nomi.indexOf(n) !== i);
  assert.deepStrictEqual(doppi, [], "funzioni doppie: " + doppi.join(", "));
});

test("tasti fissi: W l'aura, D la raffica di pugni, A l'onda (super guerrieri), e i tasti salvati di prima si aggiornano", () => {
  const amb = ambiente({ memoria: { "mut-ring-stile": "guerrieri" } });
  const r = amb.finestra.__ring;
  amb.avanza(60);
  const chi = amb.stato().tastiera.chi;
  const prova = (code, attese) => {
    let ok = false;
    for (let i = 0; i < 80 && !ok; i++) {
      if (r.tastoGiu(code)) ok = attese.includes(amb.lottatore(chi).azione);
      amb.avanza(6);
    }
    return ok;
  };
  assert.ok(prova("KeyW", ["carica"]), "W: carica l'aura");
  assert.ok(prova("KeyD", ["rush", "avanza"]), "D: la raffica di pugni (o la corsa per arrivarci)");
  // (l'onda vuole 45 di energia: se non basta, A non parte e si ricarica con W)
  let onda = false;
  for (let i = 0; i < 150 && !onda; i++) {
    if (r.tastoGiu("KeyA")) onda = amb.lottatore(chi).azione === "onda";
    else r.tastoGiu("KeyW");
    amb.avanza(6);
  }
  assert.ok(onda, "A: l'onda energetica");
  // Chi aveva salvato i tasti di prima (A e D per camminare, W per la seconda mossa) prende quelli nuovi.
  const vecchi = JSON.stringify({ mossa1: "KeyQ", mossa2: "KeyW", sinistra: "KeyA", destra: "KeyD", finale: "KeyB" });
  const dopo = ambiente({ memoria: { "mut-ring-tasti": vecchi } });
  dopo.avanza(10);
  const m = dopo.finestra.__ring.mappaTasti();
  assert.strictEqual(m.sinistra, "ArrowLeft"); assert.strictEqual(m.aura, "KeyW"); assert.strictEqual(m.mossa2, "KeyE");
  assert.strictEqual(m.finale, "KeyB", "quelli cambiati a mano restano");
});

test("le carte del livello si scelgono da tastiera: 1 2 3, oppure le frecce e Invio", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 200);
  const prendi = (tasti) => {
    r.corsa.esperienza(9999);
    amb.avanza(3, (s) => !s.corsa.carte);
    assert.ok(amb.stato().corsa.carte, "le carte del livello sono aperte");
    for (const t of tasti) r.tastoGiu(t);
    return !amb.stato().corsa.carte;
  };
  assert.ok(prendi(["Digit2"]), "2 prende la seconda carta");
  assert.ok(prendi(["ArrowRight", "ArrowRight", "Enter"]), "le frecce scelgono e Invio prende");
  dentro(amb);
});

// ·· Il parry al centro (17/10/2026) ··
test("parry a vista: l'anello conta i fotogrammi del morso, il parry rallenta il tempo e il contrattacco si vede", () => {
  let fatto = false;
  for (let k = 0; k < 6 && !fatto; k++) {
    const { amb, r } = corsaAvviata({}, "robot", 1700 + k);
    avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
    const f0 = amb.lottatore("robot");
    r.zombie("corazzato", f0.bacino.x + 40);       // (corazzato: regge i pugni e arriva a mordere)
    let visto = null, premuto = false, ralenti = 0;
    const scritte = new Set();
    avanzaCorsa(amb, r, 60 * 8, (s) => {
      for (const x of s.scritte) scritte.add(x);
      const m = r.minacciaParry();
      if (m !== null && visto === null) visto = m;
      if (m !== null && m <= 6 && !premuto) premuto = r.tastoGiu("KeyS");
      ralenti = Math.max(ralenti, s.ralenti);
      if (scritte.has("CONTRO!")) return false;
    });
    if (![...scritte].some((x) => /^PARRY/.test(x))) continue;
    assert.ok(visto !== null && visto > 6, "l'anello si vede prima del morso: " + visto);
    assert.ok(ralenti > 0, "il parry rallenta il tempo");
    assert.ok(scritte.has("CONTRO!"), "e il contrattacco si vede");
    fatto = true;
    dentro(amb);
  }
  assert.ok(fatto, "in sei corse nessun parry sul morso");
});

test("parata premuta troppo presto: «TROPPO PRESTO!»; presa e premuta subito dopo: «TROPPO TARDI!»", () => {
  let presto = false, tardi = false;
  for (let k = 0; k < 7 && !(presto && tardi); k++) {
    const { amb, r } = corsaAvviata({}, "robot", 1800 + k);
    avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
    const f0 = amb.lottatore("robot");
    r.zombie("corazzato", f0.bacino.x + 40);       // (corazzato: regge i pugni e arriva a mordere)
    let premuto = false, preso = false;
    avanzaCorsa(amb, r, 60 * 8, (s) => {
      const m = r.minacciaParry();
      // troppo presto: S tenuto da ben prima che arrivi il morso
      if (!presto && m !== null && m >= 17 && !premuto) premuto = r.tastoGiu("KeyS");      // (la finestra è di 14)
      if (s.scritte.some((x) => /PRESTO/.test(x))) presto = true;
      if (presto && !preso && s.scritte.some((x) => /GNAM|GRAH|CHOMP/.test(x))) { preso = true; r.tastoSu("KeyS"); r.tastoGiu("KeyS"); }
      if (s.scritte.some((x) => /TARDI/.test(x))) { tardi = true; return false; }
    });
  }
  assert.ok(presto, "nessun «TROPPO PRESTO!»");
  assert.ok(tardi, "nessun «TROPPO TARDI!»");
});

// ·· Il parry, seconda volta (17/10/2026) ··
// Un parry sul morso di uno zombie, premendo S quando mancano `quando` fotogrammi; torna le scritte viste.
function parryZombie(tipo, seme, quando, fine, opz = {}) {
  const { amb, r } = corsaAvviata(opz, "robot", seme);
  avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
  const f0 = amb.lottatore("robot");
  r.zombie(tipo, f0.bacino.x + 40);
  const scritte = new Set();
  let premuto = -1, piu = { lampo: 0, zoom: false, equil: 0 };
  avanzaCorsa(amb, r, 60 * 10, (s) => {
    for (const x of s.scritte) scritte.add(x);
    piu.lampo = Math.max(piu.lampo, s.parata.lampo); piu.zoom = piu.zoom || s.parata.zoom;
    for (const z of s.orda ? s.orda.zombie : []) piu.equil = Math.max(piu.equil, z.equil);       // (anche uno della corsa)
    const m = r.minacciaParry();
    // (una pressione per colpo, come un giocatore: lasciato e ripremuto)
    if (m !== null && m <= quando && s.tempo - premuto > 12) { r.tastoSu("KeyS"); r.tastoGiu("KeyS"); premuto = s.tempo; }
    if (fine && fine(scritte, s)) return false;
  });
  r.tastoSu("KeyS");
  return { amb, r, scritte, piu };
}

test("parry perfetto: premuto all'ultimo è «PARRY PERFETTO!», con lampo a schermo, zoom ed equilibrio tolto", () => {
  let fatto = false;
  for (let k = 0; k < 6 && !fatto; k++) {
    const { amb, scritte, piu } = parryZombie("corazzato", 2100 + k, 2, (sc) => sc.has("PARRY PERFETTO!") && sc.has("CONTRO!"));
    if (!scritte.has("PARRY PERFETTO!")) continue;
    assert.ok(piu.lampo > 0.3, "il lampo a schermo: " + piu.lampo);
    assert.ok(piu.zoom, "lo zoom sul punto");
    assert.ok(piu.equil >= 0.7 || scritte.has("SBILANCIATO!"), "il parry perfetto toglie equilibrio: " + piu.equil);
    fatto = true;
    dentro(amb);
  }
  assert.ok(fatto, "in sei corse nessun parry perfetto");
});

test("parry normale: premuto a metà finestra è «PARRY!» e non perfetto", () => {
  let fatto = false;
  for (let k = 0; k < 6 && !fatto; k++) {
    const { scritte } = parryZombie("corazzato", 2200 + k, 11, (sc) => sc.has("PARRY!") || sc.has("PARRY PERFETTO!"));
    if (scritte.has("PARRY!")) { assert.ok(!scritte.has("PARRY PERFETTO!")); fatto = true; }
  }
  assert.ok(fatto, "in sei corse nessun parry normale");
});

test("sbilanciato: parry dopo parry lo zombie perde l'equilibrio e il colpo dopo è il colpo di grazia", () => {
  let fatto = false;
  for (let k = 0; k < 8 && !fatto; k++) {
    const { amb, scritte } = parryZombie("corazzato", 2300 + k, 3, (sc) => sc.has("COLPO DI GRAZIA!"));
    if (!scritte.has("COLPO DI GRAZIA!")) continue;
    assert.ok(scritte.has("SBILANCIATO!"), "prima sbilanciato, poi la grazia");
    assert.ok(amb.stato().corsa.grazie >= 1, "contato nella corsa");
    fatto = true;
  }
  assert.ok(fatto, "in otto corse nessun colpo di grazia");
});

test("le tre manate del capo: si parano una per una, e tutte e tre danno il «CONTRO TOTALE!»", () => {
  let fatto = false, serie = false;
  for (let k = 0; k < 8 && !fatto; k++) {
    const { amb, scritte } = parryZombie("capo", 2400 + k, 3, (sc) => sc.has("CONTRO TOTALE!"), {});
    if (amb.stato().parata.catena >= 2) serie = true;
    if (!scritte.has("CONTRO TOTALE!")) continue;
    assert.ok(scritte.has("SBILANCIATO!"), "il capo va giù sbilanciato");
    fatto = true;
    dentro(amb);
  }
  assert.ok(serie, "nessuna catena di parry sul capo");
  assert.ok(fatto, "in otto corse nessun contro totale");
});

test("guardia: tenere S para tutto, ma i colpi la consumano; a zero «GUARDIA ROTTA!» e si resta scoperti", () => {
  let fatto = false;
  for (let k = 0; k < 6 && !fatto; k++) {
    const { amb, r } = corsaAvviata({}, "robot", 2500 + k);
    avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
    const x = amb.lottatore("robot").bacino.x;
    r.zombie("grosso", x + 40); r.zombie("grosso", x - 40); r.zombie("corazzato", x + 50);
    let minima = 100, vista = false;
    avanzaCorsa(amb, r, 60 * 12, (s) => {
      // (tenuto: rilasciato e ripremuto ogni tanto, perché la guardia tenuta dura quattro secondi)
      if (s.tempo % 200 === 0) r.tastoSu("KeyS");
      r.tastoGiu("KeyS");
      if (s.parata.guardia !== null) minima = Math.min(minima, s.parata.guardia);
      if (s.scritte.includes("GUARDIA ROTTA!")) { vista = s.parata.stordito > 0; return false; }
    });
    r.tastoSu("KeyS");
    if (!vista) continue;
    assert.ok(minima <= 0, "la guardia arriva a zero: " + minima);
    fatto = true;
  }
  assert.ok(fatto, "in sei corse la guardia non si è mai rotta");
});

test("con la scossa spenta niente zoom: il lampo resta, più tenue", () => {
  const s = fs.readFileSync(path.join(__dirname, "..", "web", "static", "ring.js"), "utf8");
  assert.ok(/if \(zoomParry\) \{\s*if \(fattoreScossa\(\) > 0\)/.test(s), "lo zoom dipende dalla scossa");
  assert.ok(/lampoSchermo \* \(fattoreScossa\(\) > 0 \? 1 : 0\.4\)/.test(s), "il lampo si attenua con la scossa spenta");
});

test("aggancio: un clic su uno zombie lo aggancia, l'eroe va da lui; un altro clic lo sgancia", () => {
  const { amb, r } = corsaAvviata({}, "robot", 1900);
  avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
  const f0 = amb.lottatore("robot");
  const lontano = Math.max(60, Math.min(1140, f0.bacino.x + (f0.bacino.x < 600 ? 360 : -360)));
  r.zombie("lento", lontano);
  amb.avanza(2);
  const s = amb.stato(), i = s.orda.zombie.length - 1, z = s.orda.zombie[i], yz = s.orda.base - 34 * s.scala;
  amb.premi(z.x, yz); amb.rilascia(z.x, yz);
  assert.strictEqual(amb.stato().orda.aggancio, i, "agganciato");
  const d0 = Math.abs(f0.bacino.x - z.x);
  let vicino = false;
  avanzaCorsa(amb, r, 60 * 6, (st) => {
    const zz = st.orda && st.orda.zombie[i];
    if (!zz || zz.stato === "giu") { vicino = true; return false; }
    if (Math.abs(st.lottatori.find((l) => l.tipo === "robot").bacino.x - zz.x) < d0 * 0.4) { vicino = true; return false; }
  });
  assert.ok(vicino, "l'eroe va verso l'agganciato");
  const zz = amb.stato().orda.zombie[i];
  if (zz && zz.stato !== "giu") {
    const y2 = amb.stato().orda.base - 34 * amb.stato().scala;
    amb.premi(zz.x, y2); amb.rilascia(zz.x, y2);
    assert.strictEqual(amb.stato().orda.aggancio, -1, "un altro clic sgancia");
  }
  dentro(amb);
});

// ·· Il menu (17/10/2026) ··
test("menu principale: frecce e Invio, la guida si sfoglia, le impostazioni si cambiano e restano", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  r.sceltaModo(true);
  amb.avanza(10);
  assert.strictEqual(amb.stato().tastiera.menu, "principale", "all'accensione nell'estensione c'è il menu");
  // (dal 25/10/2026 dopo il combattimento libero c'è il brawl: la guida è la quarta voce)
  r.tastoGiu("ArrowDown"); r.tastoGiu("ArrowDown"); r.tastoGiu("ArrowDown"); r.tastoGiu("Enter");
  assert.strictEqual(amb.stato().tastiera.menu, "guida", "la quarta voce è la guida");
  r.tastoGiu("ArrowRight"); r.tastoGiu("ArrowRight");
  amb.avanza(2);
  r.tastoGiu("Escape");
  assert.strictEqual(amb.stato().tastiera.menu, "principale", "Esc torna indietro");
  r.tastoGiu("ArrowDown"); r.tastoGiu("Enter");
  assert.strictEqual(amb.stato().tastiera.menu, "impostazioni");
  r.tastoGiu("ArrowDown"); r.tastoGiu("ArrowLeft");                  // il volume, giù di uno
  amb.avanza(2);
  assert.strictEqual(JSON.parse(amb.memoria["mut-ring-impostazioni"]).volume, 6, "il volume cambiato si ricorda");
  r.tastoGiu("Escape"); r.tastoGiu("Escape");
  assert.strictEqual(amb.stato().tastiera.menu, "principale", "dalla prima scelta si va solo avanti");
  r.tastoGiu("ArrowUp"); r.tastoGiu("ArrowUp"); r.tastoGiu("ArrowUp"); r.tastoGiu("ArrowUp"); r.tastoGiu("Enter");
  amb.avanza(5);
  assert.ok(amb.stato().corsa, "Corsa infinita apre la corsa");
  assert.strictEqual(amb.stato().tastiera.menu, null);
  dentro(amb);
});

test("pausa: Esc nella corsa ferma il tempo; Riprendi riparte; Abbandona chiede conferma", () => {
  const { amb, r } = corsaAvviata();
  avanzaCorsa(amb, r, 200);
  r.tastoGiu("Escape");
  assert.strictEqual(amb.stato().tastiera.menu, "pausa");
  assert.ok(amb.stato().corsa.pausa, "il tempo è fermo");
  const t0 = amb.stato().corsa.minuti;
  r.tastoGiu("Enter");                                                // Riprendi
  assert.strictEqual(amb.stato().tastiera.menu, null);
  assert.ok(!amb.stato().corsa.pausa, "riparte");
  r.tastoGiu("Escape");
  r.tastoGiu("ArrowUp"); r.tastoGiu("Enter");                         // Abbandona: la prima volta chiede
  assert.strictEqual(amb.stato().corsa.fase, "lotta", "la prima volta chiede conferma");
  r.tastoGiu("Enter");
  assert.strictEqual(amb.stato().corsa.fase, "fine", "la seconda la corsa finisce");
  void t0;
});

// ·· La musica a tempo (18/10/2026) ··
// Con la musica (qui finta: l'orologio sono i passi, un battito ogni 30), i morsi cadono sulla griglia degli ottavi,
// al massimo uno per battito, e il tasto Parata del sito sa a che punto è il colpo.
test("musica a tempo: i morsi cadono sugli ottavi della griglia, mai due nello stesso battito", () => {
  const morsi = [];
  let T0 = null, prenotazioni = 0, letto = null, ultimo = -1;
  for (let k = 0; k < 4 && morsi.length < 4; k++) {
    const { amb, r } = corsaAvviata({}, "robot", 3100 + k);
    avanzaCorsa(amb, r, 60 * 10, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
    T0 = amb.stato().tempo;
    r.musicaFinta(true, 30);
    const f0 = amb.lottatore("robot");
    r.zombie("corazzato", f0.bacino.x + 40);
    r.zombie("corazzato", f0.bacino.x - 40);
    avanzaCorsa(amb, r, 60 * 12, (s) => {
      prenotazioni = Math.max(prenotazioni, r.prenotati().length);
      const tp = r.tempoParry();
      if (tp.fot !== null && letto === null) letto = tp;
      // (una volta per passo: nel fermo dei colpi secchi lo stesso passo si rilegge più volte)
      if (s.tempo !== ultimo) for (const z of s.orda ? s.orda.zombie : []) if (z.tipo === "corazzato" && z.stato === "colpo" && z.s === 24 + z.extra) morsi.push(s.tempo - T0);
      ultimo = s.tempo;
    });
    r.musicaFinta(false);
    dentro(amb);
  }
  if (process.env.MUSICA_DBG) console.log("morsi:", morsi.join(", "));
  assert.ok(morsi.length >= 2, "pochi morsi da misurare: " + morsi.length);
  assert.ok(prenotazioni > 0, "i morsi prenotano un ottavo");
  for (const t of morsi) assert.ok(Math.abs(((t % 15) + 15) % 15) <= 1 || ((t % 15) + 15) % 15 >= 14, "morso fuori griglia al passo " + t + " (" + morsi.join(", ") + ")");
  const uguali = morsi.filter((t, i) => i && t >= morsi[i - 1] && t - morsi[i - 1] < 30);
  assert.strictEqual(uguali.length, 0, "due morsi a meno di un ottavo: " + morsi.join(", "));
  assert.ok(letto && letto.finestra >= 14 && typeof letto.rossa === "boolean", "il tasto Parata legge il colpo in arrivo");
});

test("senza musica niente aspetta il battito, e le azioni del sito passano anche a tastiera spenta", () => {
  const { amb, r } = corsaAvviata({}, "robot", 3200);
  avanzaCorsa(amb, r, 60 * 6);
  assert.strictEqual(r.prenotati().length, 0, "nessuna prenotazione senza musica");
  assert.strictEqual(r.musica().accesa, false);
  r.comandi.tastiera && r.comandi.tastiera(false);
  avanzaCorsa(amb, r, 60 * 2, (s) => (s.corsa.fase === "lotta" ? false : undefined));
  // (l'eroe può essere a metà di una mossa che non si interrompe: si riprova come chi tiene il dito sul tasto)
  let parata = false;
  avanzaCorsa(amb, r, 60 * 3, () => { parata = r.premi("para"); return parata ? false : undefined; });
  assert.strictEqual(parata, true, "la parata parte dal tasto del sito");
  r.lascia("para");
  dentro(amb);
});

// ·· Stamina e arena che si rompe (18/10/2026) ··
test("la guardia tenuta consuma la stamina e, vuota, si rompe", () => {
  const { amb, r } = corsaAvviata({}, "robot", 3300);
  avanzaCorsa(amb, r, 60 * 6, (s) => (s.corsa.fase === "lotta" ? false : undefined));
  let su = false;
  avanzaCorsa(amb, r, 60 * 3, () => { su = r.premi("para"); return su ? false : undefined; });
  assert.ok(su, "la guardia parte");
  let minimo = 1, rotta = false;
  avanzaCorsa(amb, r, 60 * 8, (s) => {
    const t = r.tempoParry();
    minimo = Math.min(minimo, t.guardia);
    if (t.rotta) { rotta = true; return false; }
    if (!t.inGuardia && !rotta) r.premi("para");                 // (chi tiene premuto: se un colpo la interrompe, si rimette)
  });
  r.lascia("para");
  assert.ok(minimo < 0.5, "la guardia tenuta deve calare: " + minimo);
  assert.ok(rotta, "tenuta a lungo, la guardia si rompe");
  dentro(amb);
});

test("arena che si rompe: esplosioni, meteore e urti arrivano all'ospite; senza arena niente", () => {
  const urti = [];
  const pedana = [150, 500, 450, 516];
  const amb = ambiente({ estensione: true, larghezza: 600, altezza: 800, solidi: [pedana], arena: { lava: 0, pavimento: 160 },
                         globali: { __ringUrto: (u) => urti.push(u) }, memoria: { "mut-ring": "on", "mut-ring-cruento": "off" } });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  r.scoppia(300, 500, true);
  assert.ok(urti.some((u) => u.tipo === "esplosione" && u.r > 0 && u.forza > 0), "l'esplosione arriva all'arena");
  r.danneggiaStriscia(300, 0.8);
  assert.ok(urti.some((u) => u.tipo === "pavimento"), "e anche il colpo sul pavimento");
  assert.doesNotThrow(() => r.rileva(), "rileggere i solidi a comando");
  const fuori = [];
  const senza = ambiente({ globali: { __ringUrto: (u) => fuori.push(u) } });
  senza.avanza(30);
  senza.finestra.__ring.scoppia(300, 500, true);
  assert.strictEqual(fuori.length, 0, "fuori da un'arena l'hook non si chiama");
});

// --- La prima corsa guidata (18/10/2026 sera) ------------------------------------------------------------------------
test("la prima corsa è giocata con la guida: il tempo si ferma sul colpo e aspetta il tasto; la seconda corsa no", () => {
  // (Riccardo: «il tutorial deve essere un gameplay guidato… per il parry rallenta il gioco quando si avvicina
  // l'avversario e nel momento in cui si deve fare il parry aspetta che il giocatore prema il tasto»)
  const { amb, r } = corsaAvviata({ nuovo: true }, "robot", 4242);
  const fermo = (passo) => {
    let s = null;
    amb.avanza(60 * 40, (st) => { s = st; return !(st.corsa.guida === passo && st.corsa.fermo); });
    assert.ok(s.corsa.fermo, "al passo «" + passo + "» il tempo si ferma sul colpo");
    // fermo davvero: i fotogrammi passano, il gioco no, finché non si preme
    const t0 = amb.stato().tempo; amb.avanza(90);
    assert.strictEqual(amb.stato().tempo, t0, "fermo finché non si preme");
    assert.ok(r.tempoParry().fermo, "il tasto della parata lo sa (il sito lo fa pulsare)");
  };
  assert.ok(!amb.stato().corsa.scheda, "niente pagine da leggere: si gioca subito");
  fermo("parata");
  r.premi("para"); r.lascia("para");                       // (un tocco: vale come tenuto)
  amb.avanza(60 * 4, (st) => st.corsa.guida === "parata");
  assert.strictEqual(amb.stato().corsa.guida, "parata-ok", "il morso finisce sulla parata");
  fermo("parry");
  r.premi("para"); r.lascia("para");
  let parry = false;
  amb.avanza(60 * 3, (st) => { if (st.scritte.some((x) => x === "PARRY!" || x === "PARRY PERFETTO!")) parry = true; return !parry; });
  assert.ok(parry, "premuto a tempo fermo: parry");
  // da soli: il tempo rallenta dentro la finestra ma non si ferma; si preme quando l'anello è d'oro
  amb.avanza(60 * 8, (st) => st.corsa.guida !== "da-solo");
  assert.strictEqual(amb.stato().corsa.guida, "da-solo");
  let premuto = false;
  amb.avanza(60 * 60, (st) => {
    assert.ok(!st.corsa.fermo || st.corsa.aiuto === "parry", "da soli il tempo non si ferma (se non dopo due errori)");
    const m = r.minacciaParry();
    if (m !== null && m <= 8 && !premuto) { r.premi("para"); r.lascia("para"); premuto = true; }
    if (m === null) premuto = false;
    if (st.corsa.fermo) { r.premi("para"); r.lascia("para"); }
    return st.corsa.guida === "da-solo";
  });
  assert.strictEqual(amb.stato().corsa.guida, "fine");
  amb.avanza(60 * 4);
  assert.strictEqual(amb.stato().corsa.guida, null, "guida finita: l'orda parte");
  assert.strictEqual(amb.memoria["mut-ring-guida"], "fatta");
  const dopo = corsaAvviata({ nuovo: true, memoria: Object.assign({}, amb.memoria) }, "mela", 77);
  avanzaCorsa(dopo.amb, dopo.r, 60 * 6);
  assert.strictEqual(dopo.amb.stato().corsa.guida, null, "la seconda volta la guida non c'è");
  dentro(amb);
});

test("guida sul sito: dopo il parry da soli, la lezione delle speciali (parata tenuta e dito in su); fermo finché non ne parte una", () => {
  // (Riccardo, 19/10/2026: «se si lascia premuto parata e si fa slide verso l'alto si ha accesso a tutte le mosse
  // speciali… inseriscilo nel tutorial». Il gesto lo fa il sito, `__ringHudEsterno`: il motore aspetta il comando.)
  const { amb, r } = corsaAvviata({ nuovo: true, globali: { __ringHudEsterno: true } }, "robot", 4242);
  const premiQuandoFermo = (st) => { if (st.corsa.fermo && st.corsa.aiuto !== "speciali") { r.premi("para"); r.lascia("para"); } };
  let premuto = false;
  amb.avanza(60 * 120, (st) => {
    premiQuandoFermo(st);
    if (st.corsa.guida === "da-solo") {
      const m = r.minacciaParry();
      if (m !== null && m <= 8 && !premuto) { r.premi("para"); r.lascia("para"); premuto = true; }
      if (m === null) premuto = false;
    }
    return !(st.corsa.guida === "speciali" && st.corsa.fermo);
  });
  let s = amb.stato();
  assert.strictEqual(s.corsa.guida, "speciali", "dopo il parry da soli viene la lezione delle speciali");
  assert.strictEqual(s.corsa.aiuto, "speciali");
  assert.ok(r.tempoParry().fermo && r.tempoParry().aiuto === "speciali", "il sito lo sa: la parata dice «TIENI E SU»");
  // la parata tenuta da sola non fa ripartire il tempo: si aspetta la mossa
  r.premi("para");
  const t0 = s.tempo; amb.avanza(90);
  assert.strictEqual(amb.stato().tempo, t0, "fermo finché non parte una speciale");
  const voce = r.mosse().voci.find((v) => v.pronta && v.id !== "para" && v.id !== "carica");
  assert.ok(voce, "con l'energia piena, nella fila c'è qualcosa da lanciare");
  r.lascia("para");
  assert.ok(r.ordina(r.mosse().chi, voce.id), "la mossa scelta dalla fila parte");
  amb.avanza(60 * 8, (st) => st.corsa.guida === "speciali");
  assert.strictEqual(amb.stato().corsa.guida, "fine", "partita la speciale, la guida va avanti");
  amb.avanza(60 * 4);
  assert.strictEqual(amb.stato().corsa.guida, null);
  dentro(amb);
  // senza i tasti del sito (tracker, estensione: c'è il controller radiale) la lezione non c'è
  const altro = corsaAvviata({ nuovo: true }, "robot", 4242);
  let vista = false;
  altro.amb.avanza(60 * 120, (st) => {
    premiQuandoFermo(st);
    if (st.corsa.guida === "speciali") vista = true;
    if (st.corsa.guida === "da-solo") { const m = altro.r.minacciaParry(); if (m !== null && m <= 8) { altro.r.premi("para"); altro.r.lascia("para"); } }
    return st.corsa.guida !== null;
  });
  assert.ok(!vista, "senza il gesto del sito la lezione delle speciali si salta");
});

test("corsa, in automatico: i super guerrieri e gli spadaccini usano da soli le loro speciali", () => {
  // (Riccardo, 19/10/2026: «le varie mosse speciali che abbiamo creato nel tempo falle anche usare da solo in modalità
  // automatica»). Prima l'eroe della corsa faceva solo pugni, calci, onda e raffica.
  const prova = (stile, attese, minimo) => {
    const viste = new Set();
    for (let k = 0; k < 3 && viste.size < minimo; k++) {
      const { amb, r } = corsaAvviata({ memoria: { "mut-ring-stile": stile, "mut-ring-sblocchi": JSON.stringify({ lame: 1, maghi: 1, classici: 1 }) } }, "robot", 300 + k);
      avanzaCorsa(amb, r, 60 * 70, (st) => {
        if (st.tempo % 240 === 0) r.energia("robot", 100);
        const e = st.lottatori.find((l) => l.tipo === "robot");
        if (e && attese.indexOf(e.azione) >= 0) viste.add(e.azione);
      });
      dentro(amb);
    }
    assert.ok(viste.size >= minimo, stile + ": da soli usano troppo poche speciali: " + [...viste]);
  };
  prova("guerrieri", ["sfera", "disco", "rush", "lampo", "barriera", "trasforma"], 3);
  prova("lame", ["scattoLama", "lancioLama"], 1);
});

test("i fulmini in fila del mago nella corsa non disegnano niente prima del loro turno (prima: ellisse col raggio negativo)", () => {
  const { amb, r } = corsaAvviata({ memoria: { "mut-ring-stile": "maghi", "mut-ring-sblocchi": JSON.stringify({ maghi: 1 }) } }, "robot", 51);
  avanzaCorsa(amb, r, 60 * 6);
  // (tre zombie a tiro: il terzo fulmine parte 10 fotogrammi dopo, ed è quello che disegnava il cerchio al rovescio)
  for (let n = 0; n < 6; n++) {
    const x = amb.lottatore("robot").bacino.x;
    for (const dx of [-120, 90, 160]) r.zombie("lento", x + dx);
    r.energia("robot", 100); r.ordina("robot", "fulmine"); avanzaCorsa(amb, r, 60);
  }
  dentro(amb);                                              // (il canvas finto si ferma su un raggio negativo)
});

test("nemici nuovi e fucile-sega: la prima volta una scheda dice cosa fanno e come fermarli, poi mai più", () => {
  const { amb, r } = corsaAvviata({ nuovo: true, memoria: { "mut-ring-guida": "fatta" } }, "robot", 960);
  const chiudiTutte = (st) => { if (st.corsa && st.corsa.scheda && st.corsa.scheda.chiave !== "bruto" && st.corsa.scheda.chiave !== "motosega") r.premi("para"); };
  avanzaCorsa(amb, r, 60 * 3, (s) => { chiudiTutte(s); return s.orda && s.corsa.fase === "lotta" ? false : undefined; });
  const f = amb.lottatore("robot");
  r.zombie("bruto", f.bacino.x + 200);
  let s = null;
  amb.avanza(60 * 8, (st) => { s = st; chiudiTutte(st); return !(st.corsa && st.corsa.scheda && st.corsa.scheda.chiave === "bruto"); });
  assert.strictEqual(s.corsa.scheda && s.corsa.scheda.chiave, "bruto", "la bestia armata si presenta");
  amb.avanza(30); r.premi("para");
  assert.ok(JSON.parse(amb.memoria["mut-ring-presentati"]).bruto, "e resta nel salvataggio");
  // il suo primo colpo (la raffica o la granata) è guidato: il tempo si ferma e aspetta il parry
  let fermo = false;
  amb.avanza(60 * 20, (st) => { if (st.corsa.fermo) { fermo = true; return false; } });
  assert.ok(fermo, "il primo colpo della bestia ferma il tempo");
  r.premi("para"); r.lascia("para"); amb.avanza(120);
  r.corsa.lascia("motosega");
  let sega = false;
  avanzaCorsa(amb, r, 60 * 8, (st) => { if (st.corsa.scheda && st.corsa.scheda.chiave === "motosega") { sega = true; return false; } chiudiTutte(st); });
  assert.ok(sega, "il fucile-sega, preso la prima volta, si spiega");
  dentro(amb);
});

test("il primo colpo guidato di un nemico nuovo: fermo finché non si preme, e premuto riparte sempre (anche a terra)", () => {
  // (Riccardo, 18/10/2026: «al tutorial dello zombie svelto anche se premo parata non va avanti»)
  const visti = JSON.parse(GIA_VISTI); delete visti.svelto;
  const { amb, r } = corsaAvviata({ nuovo: true, memoria: { "mut-ring-guida": "fatta", "mut-ring-presentati": JSON.stringify(visti) } }, "robot", 31);
  avanzaCorsa(amb, r, 60 * 3, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
  const f = amb.lottatore("robot");
  r.zombie("svelto", f.bacino.x + 160);
  let st = null;
  amb.avanza(60 * 10, (s) => { st = s; if (s.corsa.scheda && s.corsa.scheda.chiave !== "svelto") r.premi("para"); return !(s.corsa.scheda && s.corsa.scheda.chiave === "svelto"); });
  assert.strictEqual(st.corsa.scheda && st.corsa.scheda.chiave, "svelto", "lo svelto si presenta");
  amb.avanza(30); r.premi("para");
  let fermo = false;
  amb.avanza(60 * 20, (s) => { if (s.corsa.fermo) { fermo = true; return false; } });
  assert.ok(fermo, "il suo primo morso ferma il tempo");
  const t0 = amb.stato().tempo;
  r.premi("para"); r.lascia("para");
  amb.avanza(20);
  assert.ok(amb.stato().tempo > t0, "premuto, il gioco riparte");
  // e se ne arriva un altro mentre l'eroe non può parare, il gioco non si ferma (sennò resterebbe fermo per sempre)
  let bloccato = 0;
  amb.avanza(60 * 15, (s) => { const e = s.lottatori.find((l) => l.tipo === "robot"); if (s.corsa.fermo && (e.ko || e.azione === "contro")) bloccato++; });
  assert.strictEqual(bloccato, 0, "mai fermo con l'eroe che non può parare");
  dentro(amb);
});


// ·· Revisione del 24/10/2026 del giro del 21/10 (super guerrieri, brawl, frecce prioritarie) ··

test("trasformato: i passi delle mosse restano interi, la raffica di pugni arriva e il teletrasporto non si rompe", () => {
  // (il 21/10 il trasformato andava a passi di 1,6: `f.t % 4 === 2` non tornava mai e la raffica non toccava nessuno;
  // e `zip()` chiamava `maghi(f)` senza nessuna `f`, quindi ogni teletrasporto lanciava un ReferenceError)
  let colpita = false;
  // (un tentativo va a segno una volta su tre circa: 20 tentativi, non 9; il 25/10 in CI ne erano caduti 9 di fila)
  for (let prova = 0; prova < 20 && !colpita; prova++) {
    const amb = ambiente();
    amb.avanza(30);
    const r = amb.finestra.__ring;
    r.comandi.anime(true);
    const m = amb.lottatore("mela");
    amb.porta("robot", m.bacino.x - 26, m.bacino.y - 8, 20); amb.rilascia(m.bacino.x - 26, m.bacino.y - 8);
    amb.avanza(70);
    const f = r.lottatori().find((l) => l.tipo === "robot");
    f.potenziato = 600; f.forma = 1;
    assert.strictEqual(r.formaDi(f), "super");
    r.rush("robot");
    amb.avanza(60, () => {
      assert.ok(Number.isInteger(f.t), "passo della mossa non intero: " + f.t);
      if (amb.stato().lottatori.find((l) => l.tipo === "mela").danni > 0) { colpita = true; return false; }
    });
    assert.doesNotThrow(() => r.comandi.colpo("teletrasporto"), "il teletrasporto lancia un errore");
    dentro(amb);
  }
  assert.ok(colpita, "la raffica di pugni del trasformato non ha mai colpito");
});

test("le frecce: a ring spento restano della pagina; acceso comandano il lottatore, e lasciate torna l'automa", () => {
  const spento = ambiente({ memoria: { "mut-ring": "off" } });
  for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) assert.strictEqual(spento.finestra.__ring.tastoGiu(k), false, k + " preso a ring spento");
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  const x0 = amb.lottatore("robot").bacino.x;
  assert.ok(r.tastoGiu("ArrowLeft"), "a ring acceso la freccia comanda");
  amb.avanza(20);
  const f = r.lottatori().find((l) => l.tipo === "robot");
  assert.ok(f.manuale, "con la freccia premuta comanda chi gioca");
  assert.ok(amb.lottatore("robot").bacino.x < x0 - 20, "la freccia a sinistra non lo sposta");
  r.tastoSu("ArrowLeft");
  amb.avanza(2);
  assert.ok(!f.manuale, "lasciata la freccia torna l'automa");
  // nella scelta del modo le frecce restano dei menu (← corsa, → combattimento)
  r.sceltaModo(true); amb.avanza(5);
  assert.ok(r.tastoGiu("ArrowLeft"));
  assert.strictEqual(r.sceltaModo(), false, "nella scelta del modo la freccia sceglie");
  assert.ok(amb.stato().corsa, "freccia a sinistra: la corsa");
});

test("il brawl è del sito del gioco: altrove la seconda voce resta il combattimento libero", () => {
  const amb = ambiente({ pannello: true });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  r.sceltaModo(true); amb.avanza(5);
  assert.ok(r.tastoGiu("KeyD"));
  assert.strictEqual(r.brawl(), null, "nell'estensione e sul tracker niente brawl");
  assert.strictEqual(amb.stato().lottatori.length, 2, "combattimento libero: due lottatori");
  amb.tastiPannello["[data-libero]"][0].ascolta.click();
  assert.strictEqual(r.brawl(), null);
  const sito = ambiente({ globali: { __ringModoLibero: { nome: "1 contro 1", testo: "", unoControUno: true } } });
  const rs = sito.finestra.__ring;
  sito.avanza(30);
  rs.sceltaModo(true); sito.avanza(5);
  assert.ok(rs.tastoGiu("KeyD"));
  assert.strictEqual(rs.brawl() && rs.brawl().fase, "scelta", "sul sito l'1 contro 1 è il brawl");
});

test("brawl: quattro lottatori, nessun errore in lotta, e a tempo scaduto la classifica per meno morti", () => {
  const amb = ambiente({ globali: { __ringBrawl: true } });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  r.apriBrawl(0);
  assert.strictEqual(r.brawl().fase, "lotta");
  assert.strictEqual(r.lottatori().length, 4);
  const fatti = amb.avanza(60 * 185, () => { if (r.brawl().fase !== "lotta") return false; });
  const b = r.brawl();
  assert.strictEqual(b.fase, "fine", "dopo tre minuti la partita finisce (" + fatti + " fotogrammi, " + b.tempoRimanente + " rimasti)");
  assert.strictEqual(b.classifica.length, 4);
  for (let i = 1; i < 4; i++) assert.ok(b.classifica[i - 1].morto <= b.classifica[i].morto, "in testa chi è morto meno");
  dentro(amb);
});

test("le scritte: via le onomatopee dei colpi, ma i numeri e i richiami restano", () => {
  const amb = ambiente();
  amb.avanza(30);
  const r = amb.finestra.__ring;
  const s = fs.readFileSync(path.join(__dirname, "..", "web", "static", "ring.js"), "utf8");
  assert.ok(/if \(!pulito\) return false;/.test(s), "«×2», «+40», «-1 ❤️» non hanno lettere ma vanno scritte");
  const lista = s.slice(s.indexOf("const LISTA_FUMETTI"), s.indexOf("]);", s.indexOf("const LISTA_FUMETTI")));
  for (const w of ["ORA", "SU", "VAI", "GRRR"]) assert.ok(!lista.includes('"' + w + '"'), w + " è un richiamo, non un'onomatopea");
  assert.ok(Array.isArray(r.scritte()));
});

// ·· I biomi della corsa e il palco del brawl (25/10/2026) ··

test("biomi: il capo battuto apre lo squarcio, l'eroe vola su, si cambia bioma; dopo il quinto si ricomincia più forti", () => {
  const { amb, r } = corsaAvviata({}, "robot", 4321);
  avanzaCorsa(amb, r, 60 * 6, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
  assert.strictEqual(amb.stato().corsa.bioma, 0, "si parte dal primo bioma");
  r.zombie("capo", amb.lottatore("robot").bacino.x + 200);
  avanzaCorsa(amb, r, 30);
  assert.ok(r.corsa.uccidi("capo"), "il capo va giù");
  assert.ok(amb.stato().corsa.capoGiu > 0, "battuto il capo, lo squarcio è in arrivo");
  let squarcio = false, y0 = amb.lottatore("robot").bacino.y, piuSu = y0;
  avanzaCorsa(amb, r, 60 * 10, (s) => {
    if (s.corsa.squarcio !== null) squarcio = true;
    piuSu = Math.min(piuSu, s.lottatori.find((l) => l.tipo === "robot").bacino.y);
    if (squarcio && s.corsa.squarcio === null) return false;
  });
  assert.ok(squarcio, "lo squarcio si apre");
  assert.ok(piuSu < y0 - 200, "l'eroe vola su verso lo squarcio: " + Math.round(y0 - piuSu));
  assert.strictEqual(amb.stato().corsa.bioma, 1, "nel bioma dopo");
  avanzaCorsa(amb, r, 60);
  assert.ok(amb.lottatore("robot").bacino.y > y0 - 60, "e atterra");
  // gli altri quattro: dopo il quinto si torna al primo, al secondo ciclo
  for (let i = 0; i < 4; i++) { r.corsa.squarcio(); avanzaCorsa(amb, r, 60 * 6, (s) => (s.corsa.squarcio === null ? false : undefined)); }
  assert.strictEqual(amb.stato().corsa.bioma, 0, "dopo il quinto bioma si ricomincia dal primo");
  assert.strictEqual(amb.stato().corsa.ciclo, 1, "con un ciclo in più (nemici più forti)");
  dentro(amb);
});

test("brawl: percentuale e spinta come in Smash, il palco si crepa, crolla e cambia forma, e si muore fuori", () => {
  const amb = ambiente({ globali: { __ringBrawl: true } });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  r.apriBrawl(0);
  assert.ok(r.brawl().palco && r.brawl().palco.length >= 4, "c'è il palco con le piattaforme");
  let forme = new Set(), crolli = 0, pct = 0;
  amb.avanza(60 * 100, () => {
    const b = r.brawl();
    if (b.fase !== "lotta") return false;
    forme.add(b.forma);
    for (const o of b.palco) { if (o.rotto && !o.contato) { o.contato = true; crolli++; } if (!o.rotto) o.contato = false; }
    for (const l of r.lottatori()) pct = Math.max(pct, l.percento || 0);
  });
  const b = r.brawl();
  assert.ok(pct > 30, "la percentuale sale coi colpi: " + Math.round(pct));
  assert.ok(forme.size >= 2, "in cento secondi il palco cambia forma");
  assert.ok(crolli >= 1, "qualche piattaforma crolla");
  assert.ok(b.partecipanti.reduce((n, p) => n + p.morto, 0) >= 2, "si va fuori dal palco");
  assert.ok(b.partecipanti.every((p) => p.morto <= 20), "nessuno muore di continuo");
  dentro(amb);
});

test("il brawl è nel menu anche nell'estensione, accanto al combattimento libero", () => {
  const amb = ambiente({});
  const r = amb.finestra.__ring;
  r.sceltaModo(true); amb.avanza(10);
  r.tastoGiu("ArrowDown"); r.tastoGiu("ArrowDown"); r.tastoGiu("Enter");
  amb.avanza(5);
  assert.strictEqual(r.brawl() && r.brawl().fase, "scelta", "la terza voce apre la scelta del brawl");
  r.tastoGiu("Escape");
  assert.strictEqual(r.brawl(), null);
});

test("il sito: `brawl: true` fa del brawl la seconda voce (una sola), e l'ospite che disegna i biomi li riceve", () => {
  const sito = ambiente({ globali: { __ringModoLibero: { nome: "Brawl", testo: "", unoControUno: false, brawl: true } } });
  const rs = sito.finestra.__ring;
  sito.avanza(30);
  rs.sceltaModo(true); sito.avanza(5);
  assert.ok(rs.tastoGiu("KeyD"));
  assert.strictEqual(rs.brawl() && rs.brawl().fase, "scelta", "la seconda voce del sito apre il brawl");
  const visti = [];
  const { amb, r } = corsaAvviata({ globali: { __ringBioma: (info) => { visti.push(info && info.id); return true; } } }, "robot", 99);
  avanzaCorsa(amb, r, 60 * 6, (s) => (s.orda && s.corsa.fase === "lotta" ? false : undefined));
  r.corsa.squarcio();
  avanzaCorsa(amb, r, 60 * 6, (s) => (s.corsa.squarcio === null ? false : undefined));
  assert.deepStrictEqual(visti.slice(0, 2), ["cortile", "palude"], "l'ospite sa del bioma all'inizio e a ogni cambio");
});

test("Kriòs e Vespro: nel roster del brawl, usano le loro mosse gridandole, e si trasformano (Vespro massimo è un gigante)", () => {
  const amb = ambiente({ globali: { __ringBrawl: true } });
  const r = amb.finestra.__ring;
  amb.avanza(30);
  const gridi = { krios: ["RAGGIO LETALE!", "DISCO DELLA MORTE!", "SUPERNOVA!", "ESPLODI!", "FORMA AUREA!"], vespro: ["ONDA PERFETTA!", "LAMPO SOLARE!", "BARRIERA PERFETTA!", "AUTODISTRUZIONE!", "FORMA MASSIMA!"] };
  for (const pg of ["krios", "vespro"]) {
    // (si apre il brawl con ogni lottatore del roster finché chi gioca è lui)
    const idx = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].find((i) => { r.apriBrawl(i); return r.lottatori()[0].pg === pg; });
    assert.ok(idx !== undefined, pg + " è nel roster");
    const sentiti = new Set();
    let gigante = 0;
    amb.avanza(60 * 90, (s) => {
      for (const t of s.scritte) if (gridi[pg].indexOf(t) >= 0) sentiti.add(t);
      const io = r.lottatori()[0];
      if (r.formaDi(io) === "super") gigante = Math.max(gigante, r.quantoGrosso(io));
      if (sentiti.size >= 3 && gigante) return false;
    });
    assert.ok(sentiti.size >= 3, pg + ": in un minuto e mezzo almeno tre mosse sue (" + [...sentiti].join(", ") + ")");
    const io = r.lottatori()[0];
    io.forma = 1; io.potenziato = 600;
    assert.strictEqual(r.formaDi(io), "super", pg + ": si trasforma");
    assert.strictEqual(r.quantoGrosso(io), pg === "vespro" ? 1.5 : 1, pg + ": la taglia della forma trasformata");
  }
  dentro(amb);
});
