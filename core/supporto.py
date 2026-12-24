"""Fino a quando un telefono riceve Android nuovi e patch di sicurezza.

Per il QA è una domanda pratica: un modello fuori supporto non riceverà
aggiornamenti, quindi non è «senza novità», è finito. Fino a oggi la scheda lo
sapeva solo per i dispositivi del catalogo Android Enterprise.

`endoflife.date` tiene queste date a mano, con la fonte accanto a ogni riga, e
le pubblica con licenza MIT. Si leggono i file del repository (un documento
YAML per produttore), gli stessi da cui nasce la loro API.

Tre valori possibili per ogni scadenza, e non si confondono:
* una data;
* `false` → non ancora fissata o sconosciuta: qui diventa None, «non lo so»;
* `true`  → supporto finito, senza sapere quando.
"""
from __future__ import annotations

import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

try:
    import requests
except ImportError:  # pragma: no cover
    requests = None

from . import config as C

BASE_URL = "https://raw.githubusercontent.com/endoflife-date/endoflife.date/master/products/"
FONTE = "endoflife.date"
#: file → parola da mettere davanti all'etichetta, che a volte non ha la marca.
PRODOTTI = {
    "samsung-mobile": "Samsung",
    "samsung-galaxy-tab": "Samsung",
    "pixel": "Google",
    "oneplus": "OnePlus",
    "motorola-mobility": "Motorola",
    "iphone": "Apple iPhone",
    "fairphone": "Fairphone",
    "sony-xperia": "Sony",
    "nokia": "Nokia",
}
_RINFRESCA_ORE = 24 * 7
_PAUSA_DOPO_GUASTO = 30 * 60
_BLOB = "supporto_eol_json"
_META = "supporto_eol_scaricato_at"

_lock = threading.Lock()
_indice: dict[str, dict] | None = None
_fallito_a: float | None = None
_status = "non ancora caricato"

_RE_NON_UTILE = re.compile(r"[^a-z0-9]+")
_MARCHE_IN_TESTA = re.compile(
    r"^(?:samsung|google|motorola|apple|sony|nokia|hmd|galaxy|moto)\s+", re.IGNORECASE)


def status() -> str:
    return _status


def chiave(nome: str) -> str:
    """«Samsung Galaxy A27 5G» e «Galaxy A27 5G» → `a27 5g`.

    4G e 5G RESTANO nella chiave: sono telefoni diversi con date diverse. La
    marca si toglie, e per questo ogni chiave porta davanti la famiglia del
    produttore (`_famiglia`): «OnePlus 12» e «iPhone 12» darebbero entrambi 12.
    """
    testo = str(nome or "").lower().replace("+", " plus ")
    precedente = None
    while testo != precedente:
        precedente = testo
        testo = _MARCHE_IN_TESTA.sub("", testo.strip())
    return " ".join(_RE_NON_UTILE.sub(" ", testo).split())


def _famiglia(nome: str) -> str | None:
    basso = f" {str(nome or '').lower()} "
    for parola, famiglia in ((" galaxy ", "samsung"), (" samsung ", "samsung"),
                             (" pixel ", "google"), (" oneplus ", "oneplus"),
                             (" motorola ", "motorola"), (" moto ", "motorola"),
                             (" iphone ", "apple"), (" fairphone ", "fairphone"),
                             (" xperia ", "sony"), (" nokia ", "nokia")):
        if parola in basso:
            return famiglia
    return None


def _scadenza(valore) -> tuple[str | None, bool]:
    """(data ISO o None, «già finito senza data»)."""
    if isinstance(valore, bool):
        return None, valore
    if isinstance(valore, (date, datetime)):
        return valore.isoformat()[:10], False
    testo = str(valore or "")
    return (testo[:10], False) if re.match(r"^\d{4}-\d{2}-\d{2}", testo) else (None, False)


def leggi_prodotto(documento: str, marca: str) -> list[dict]:
    """Le voci di un file prodotto: è il frontespizio YAML fra due `---`."""
    import yaml

    pezzi = re.split(r"^---\s*$", documento or "", maxsplit=2, flags=re.MULTILINE)
    if len(pezzi) < 3:
        return []
    try:
        dati = yaml.safe_load(pezzi[1])
    except yaml.YAMLError:
        return []
    voci = []
    for riga in (dati or {}).get("releases") or []:
        if not isinstance(riga, dict):
            continue
        etichetta = str(riga.get("releaseLabel") or riga.get("releaseCycle") or "").strip()
        # «__RELEASE_CYCLE__» è un segnaposto del loro sito.
        etichetta = etichetta.replace("__RELEASE_CYCLE__", str(riga.get("releaseCycle") or ""))
        if not etichetta:
            continue
        prima = marca.split()[0].lower()
        nome = etichetta if etichetta.lower().startswith(prima) else f"{marca} {etichetta}"
        android, android_finito = _scadenza(riga.get("eoas"))
        patch, patch_finite = _scadenza(riga.get("eol"))
        if not (android or patch or android_finito or patch_finite):
            continue
        voci.append({"nome": nome, "android_fino_a": android, "patch_fino_a": patch,
                     "android_finito": android_finito, "patch_finite": patch_finite})
    return voci


def indicizza(voci: list[dict]) -> dict[str, dict]:
    """Per nome. Una chiave contesa fra voci con date diverse si butta."""
    indice: dict[str, dict] = {}
    contese: set[str] = set()
    for voce in voci:
        famiglia = _famiglia(voce["nome"])
        corpo = chiave(voce["nome"])
        if not famiglia or not corpo:
            continue
        k = f"{famiglia}|{corpo}"
        altra = indice.get(k)
        if altra is not None and {**altra, "nome": ""} != {**voce, "nome": ""}:
            contese.add(k)
        indice.setdefault(k, voce)
    for k in contese:
        indice.pop(k, None)
    return indice


def _scarica() -> list[dict]:
    if requests is None:  # pragma: no cover
        return []

    def uno(coppia):
        file, marca = coppia
        try:
            r = requests.get(f"{BASE_URL}{file}.md", timeout=C.SEARCH_HTTP_TIMEOUT,
                             headers={"User-Agent": C.USER_AGENT})
        except Exception:
            return []
        return leggi_prodotto(r.text, marca) if r.status_code == 200 else []

    with ThreadPoolExecutor(max_workers=5) as pool:
        return [v for elenco in pool.map(uno, PRODOTTI.items()) for v in elenco]


def carica(forza: bool = False) -> dict[str, dict]:
    global _indice, _fallito_a, _status
    from . import storage

    with _lock:
        if _indice is not None and not forza:
            return _indice
        if (not forza and _fallito_a is not None
                and time.monotonic() - _fallito_a < _PAUSA_DOPO_GUASTO):
            return {}
        in_cache, fresca = None, False
        try:
            grezzo, quando = storage.get_blob(_BLOB), storage.get_meta(_META)
            in_cache = json.loads(grezzo.decode("utf-8")) if grezzo else None
            if in_cache and quando:
                eta = datetime.now(timezone.utc) - datetime.fromisoformat(quando)
                fresca = eta.total_seconds() < _RINFRESCA_ORE * 3600
        except Exception:
            in_cache = None
        voci, etichetta = in_cache, "da archivio"
        if forza or not fresca:
            nuove = _scarica()
            if nuove:
                voci, etichetta = nuove, "scaricato"
                try:
                    storage.set_blob(_BLOB, json.dumps(nuove, ensure_ascii=False).encode("utf-8"))
                    storage.set_meta(_META, datetime.now(timezone.utc).isoformat())
                except Exception:  # pragma: no cover - la cache è una comodità
                    pass
        if not voci:
            _fallito_a = time.monotonic()
            _status = "non raggiungibile"
            return {}
        _fallito_a = None
        _indice = indicizza(voci)
        _status = f"{len(_indice)} modelli con date di supporto ({etichetta})"
        return _indice


def carica_da(voci: list[dict]) -> None:
    """Innesto senza rete per i test."""
    global _indice, _status
    with _lock:
        _indice = indicizza(voci)
        _status = f"{len(_indice)} modelli (elenco fornito)"


def reset_cache() -> None:
    global _indice, _fallito_a, _status
    with _lock:
        _indice = None
        _fallito_a = None
        _status = "non ancora caricato"


def cerca(*nomi: str | None) -> dict | None:
    """Le date per il primo nome che combacia ESATTAMENTE, o None.

    «Galaxy S24 5G» è il Galaxy S24, ma il Galaxy A16 5G non è il Galaxy A16:
    il suffisso di rete si perde solo quando le voci vicine lo permettono.
    """
    candidati = [n for n in nomi if n and _famiglia(n)]
    if not candidati:
        return None
    indice = carica()
    if not indice:
        return None
    for nome in candidati:
        base = f"{_famiglia(nome)}|{chiave(nome)}"
        if base in indice:
            return indice[base]
        # LA VOCE NUDA È 4G O 5G? Lo dicono le vicine: se esiste «A16 5G», la
        # voce «A16» è la 4G; se nessuna voce ha il suffisso, il modello è uno
        # solo e chi scrive «S24 5G» intende l'S24. Una 4G chiesta senza una
        # 5G accanto resta senza risposta: quella nuda può essere la 5G.
        corto = re.sub(r" (?:4g|5g)$", "", base)
        coda = base[len(corto):].strip()
        if not coda:
            # «Galaxy S21+»: l'elenco ha solo «S21+ 5G», quindi è quella.
            if f"{base} 5g" in indice and f"{base} 4g" not in indice:
                return indice[f"{base} 5g"]
            continue
        if corto not in indice:
            continue
        gemella = f"{corto} {'5g' if coda == '4g' else '4g'}" in indice
        if (coda == "4g") == gemella:
            return indice[corto]
    return None


def finito(voce: dict | None, campo: str = "patch", oggi: date | None = None) -> bool:
    """Il supporto (`patch` o `android`) è già scaduto?"""
    if not voce:
        return False
    if voce.get("patch_finite" if campo == "patch" else "android_finito"):
        return True
    fino = voce.get(f"{campo}_fino_a")
    return bool(fino and fino < (oggi or datetime.now(timezone.utc).date()).isoformat())
