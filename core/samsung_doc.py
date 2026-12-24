"""Il registro ufficiale degli aggiornamenti Samsung: data, patch, novità.

L'endpoint FOTA dice QUALE build è corrente e basta: niente data, niente
livello di patch. Samsung però pubblica, per ogni codice e regione, la pagina
che il telefono apre da «Informazioni sull'aggiornamento»:

    https://doc.samsungmobile.com/SM-S921B/EUX/doc.html        (scelta lingua)
    https://doc.samsungmobile.com/SM-S921B/<id>/ita.html       (l'elenco)

L'elenco ripete, per ogni build, quattro righe — build, «C(Android 17)»,
data di pubblicazione, livello di patch — e poi il testo delle novità.
Verificato il 24/12/2026 nel browser su SM-S921B in italiano e in inglese:
S921BXXSKEZL1, pubblicata il 2026-12-21, patch 2026-12-05.

## Le regole

* La build corrente la decide sempre il FOTA. Questa fonte la DATA: si
  accetta solo la voce che ha esattamente quella build.
* La data è della regione letta e cambia di qualche giorno fra una regione e
  l'altra: si conserva quale regione l'ha data.
* Nessuna pagina (la risposta è 403 «AccessDenied», è un deposito statico) =
  nessuna data. Non si deduce niente.

Il parser guarda la forma dei valori e non le etichette, che cambiano con la
lingua («Numero build», «Build Number», «Build-Nummer»).
"""
from __future__ import annotations

import html
import re
from dataclasses import dataclass
from urllib.parse import urljoin

BASE_URL = "https://doc.samsungmobile.com"
#: Italiano se c'è, altrimenti inglese: sono le due lingue che si leggono qui.
LINGUE = ("ita", "eng")

_RE_LINGUA = r"""["']([^"'<>\s]*/%s\.html)["']"""
_RE_TAG = re.compile(r"<[^>]+>")
_RE_CAPO = re.compile(r"<(?:br|/p|/div|/li|/h\d|hr)\b[^>]*>", re.IGNORECASE)
_RE_NASCOSTI = re.compile(r"<(script|style)\b.*?</\1>", re.IGNORECASE | re.DOTALL)
_RE_DATA = re.compile(r"\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b")
_RE_ANDROID = re.compile(r"\(\s*Android\s+(\d{1,2})", re.IGNORECASE)


@dataclass(frozen=True)
class Rilascio:
    build: str
    android: int | None
    pubblicato: str | None
    patch: str | None
    novita: str = ""


def url_indice(codice: str, regione: str) -> str:
    return f"{BASE_URL}/{codice.upper()}/{regione.upper()}/doc.html"


def url_elenco(pagina_indice: str, url_di_partenza: str) -> str | None:
    """L'indirizzo dell'elenco nella lingua preferita, o None."""
    for lingua in LINGUE:
        trovato = re.search(_RE_LINGUA % lingua, pagina_indice or "")
        if trovato:
            assoluto = urljoin(url_di_partenza, html.unescape(trovato.group(1)))
            # Un collegamento fuori dal dominio non è l'elenco di Samsung.
            if assoluto.startswith(BASE_URL + "/"):
                return assoluto
    return None


def _righe(pagina: str) -> list[str]:
    testo = _RE_NASCOSTI.sub(" ", pagina or "")
    testo = html.unescape(_RE_TAG.sub(" ", _RE_CAPO.sub("\n", testo)))
    return [r for r in (" ".join(x.split()) for x in testo.splitlines()) if r]


def leggi_elenco(pagina: str, codice: str) -> list[Rilascio]:
    """Le build pubblicate, nell'ordine della pagina (la più recente prima)."""
    modello = re.sub(r"^SM-", "", (codice or "").upper()).split("/")[0]
    if not modello:
        return []
    # La build comincia col modello (S921B…) e finisce con lettere e cifre
    # maiuscole; il titolo della pagina, «(SM-S921B)», non ha niente dopo.
    re_build = re.compile(rf"(?<![A-Z0-9-])({re.escape(modello)}[A-Z0-9]{{6,12}})(?![A-Z0-9])")
    testo = "\n".join(_righe(pagina))
    inizi = list(re_build.finditer(testo))
    rilasci: list[Rilascio] = []
    viste: set[str] = set()
    for posto, inizio in enumerate(inizi):
        build = inizio.group(1)
        if build in viste:
            continue
        viste.add(build)
        fine = inizi[posto + 1].start() if posto + 1 < len(inizi) else len(testo)
        blocco = testo[inizio.end():fine]
        android = _RE_ANDROID.search(blocco[:400])
        # Le due date stanno in testa al blocco: più sotto c'è il testo delle
        # novità, e una data scritta lì non è una data di pubblicazione.
        date = list(_RE_DATA.finditer(blocco[:400]))[:2]
        resto = blocco[date[-1].end():] if date else ""
        novita = [r.lstrip("• ").strip() for r in resto.splitlines()]
        # L'ultima riga di ogni blocco è l'etichetta della build successiva.
        novita = [r for r in novita if r and not r.endswith(":")]
        rilasci.append(Rilascio(
            build=build,
            android=int(android.group(1)) if android else None,
            pubblicato=date[0].group(1) if date else None,
            patch=date[1].group(1) if len(date) > 1 else None,
            novita=" · ".join(novita)[:400],
        ))
    return rilasci


def cerca_build(rilasci: list[Rilascio], build: str) -> Rilascio | None:
    chiave = (build or "").strip().upper()
    return next((r for r in rilasci if r.build == chiave), None)
