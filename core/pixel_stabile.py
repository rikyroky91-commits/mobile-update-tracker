"""La build STABILE di ogni Pixel, che finora mancava del tutto.

La pagina ufficiale delle immagini stabili (`developers.google.com/android/
ota`) è resa in JavaScript dietro l'accettazione dei termini, e le pagine
statiche di Android Developers hanno solo le beta: per «Pixel 9» il sito
sapeva l'anteprima e non la versione installata.

`build.prop` è un archivio community generato dalle immagini OTA di Google:
un `index.json` con, per ogni dispositivo, i canali `release`, `beta` e
`canary`, e per ciascuno build, Android e livello di patch. Misurato il
24/12/2026: 25 Pixel, dal 6 all'11 Pro Fold, canale `release` pieno per
tutti. Le build di dicembre coincidono con quelle pubblicate dalla stampa per
Pixel 8 Pro e 10 Pro; per l'11 Pro la stampa riporta un suffisso diverso
(variante per operatore), quindi il dato è CURATED, non ufficiale.

L'archivio vive in più copie. Si legge la prima che risponde e, se è ferma da
più di `GIORNI_FRESCO`, si guardano le altre e si tiene la più recente: una
copia abbandonata risponde 200 per sempre.

La data di pubblicazione NON c'è: `security_patch` è il livello di patch, non
il giorno del rilascio, e non si spaccia per tale.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

INDICI_URL = [
    "https://raw.githubusercontent.com/Bernstein94/build.prop/main/index.json",
    "https://raw.githubusercontent.com/kukIux/build.prop/main/index.json",
    "https://raw.githubusercontent.com/VictorGabriel7Dev/build.prop/main/index.json",
]
HOMEPAGE = "https://github.com/Bernstein94/build.prop"
GIORNI_FRESCO = 45


@dataclass(frozen=True)
class BuildPixel:
    codename: str
    nome: str
    build: str
    android: int | None
    patch: str | None
    chip: str | None = None


def generato_il(indice) -> datetime | None:
    try:
        quando = datetime.fromisoformat(str(indice.get("generated")).replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    return quando if quando.tzinfo else quando.replace(tzinfo=timezone.utc)


def e_fresco(indice, adesso: datetime | None = None) -> bool:
    quando = generato_il(indice)
    adesso = adesso or datetime.now(timezone.utc)
    return bool(quando and (adesso - quando).days <= GIORNI_FRESCO)


def leggi_indice(indice) -> list[BuildPixel]:
    """Le build del canale stabile. Un dispositivo senza `release` si salta."""
    dispositivi = indice.get("devices") if isinstance(indice, dict) else None
    if not isinstance(dispositivi, dict):
        return []
    trovate = []
    for codename, voce in dispositivi.items():
        if not isinstance(voce, dict):
            continue
        canali = voce.get("channels")
        stabile = canali.get("release") if isinstance(canali, dict) else None
        nome = " ".join(str(voce.get("model") or "").split())
        if not isinstance(stabile, dict) or not nome.lower().startswith("pixel"):
            continue
        build = str(stabile.get("build") or "").strip()
        if not build:
            continue
        android = str(stabile.get("android") or "").split(".")[0]
        trovate.append(BuildPixel(
            codename=str(codename), nome=nome, build=build,
            android=int(android) if android.isdigit() else None,
            patch=str(stabile.get("security_patch") or "").strip() or None,
            chip=str(voce.get("soc") or "").strip() or None,
        ))
    return trovate
