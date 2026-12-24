"""La revisione del 24/12/2026: fonti nuove, cataloghi che invecchiavano,
IMEI senza codice modello. Ogni classe dice quale difetto protegge."""
from __future__ import annotations

import csv
import io
import json
import os
import tempfile
import time
import unittest
from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

from core import aer_catalog, config as C, extract, imeicheck, modelcodes
from core import motorola_catalog, pixel_stabile, retest, samsung_doc, scan
from core import sources, specs, storage, supporto, versus

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")

# La forma vera della pagina (SM-S921B, letta nel browser il 24/12/2026):
# quattro righe etichettate e poi un riquadro col testo.
INDICE = """<html><body><select onchange="go(this.value)">
<option value="../../SM-S921B/029280240224/deu.html">Deutsch</option>
<option value="../../SM-S921B/029280240224/eng.html">English</option>
<option value="../../SM-S921B/029280240224/ita.html">Italiano</option></select></body></html>"""


def _voce(build, android, uscita, patch_, testo, etichette):
    return (f"<div class='row'><div><b>{etichette[0]} :</b> {build}</div>"
            f"<div><b>{etichette[1]} :</b> {android}</div>"
            f"<div><b>{etichette[2]} :</b> {uscita}</div>"
            + (f"<div><b>{etichette[3]} :</b> {patch_}</div>" if patch_ else "")
            + f"</div><div class='row'>{testo}</div><hr>")


IT = ("Numero build", "Versione Android", "Data di pubblicazione", "Livello patch di sicurezza")
DE = ("Build-Nummer", "Android-Version", "Veröffentlichungsdatum", "Sicherheitspatch-Ebene")


def _elenco(etichette=IT):
    return ("<html><head><title>x</title><style>b{}</style></head><body>"
            "<h1>Galaxy S24 (SM-S921B)</h1><hr>"
            + _voce("S921BXXSKEZL1", "C(Android 17)", "2026-12-21", "2026-12-05",
                    "&bull; Sicurezza<br>Il dispositivo &egrave; pi&ugrave; sicuro.", etichette)
            + _voce("S921BXXUHEZIF", "C(Android 17)", "2026-10-12", "2026-09-05",
                    "One UI 9<br>Promemoria per il 2027-01-01", etichette)
            + _voce("S921BXXU1AXB7", "U(Android 14)", "2024-02-28", "", "Prima versione", etichette)
            + "</body></html>")


class _ConArchivio(unittest.TestCase):
    def setUp(self):
        self._prima = C.DB_PATH
        C.DB_PATH = os.path.join(tempfile.mkdtemp(), "t.db")
        storage.reset_state()
        storage.init_db()
        sources.azzera_cache_fonti()

    def tearDown(self):
        sources.azzera_cache_fonti()
        C.DB_PATH = self._prima
        storage.reset_state()


class TestRegistroSamsung(_ConArchivio):
    def test_legge_build_android_date(self):
        for etichette in (IT, DE):
            with self.subTest(etichette[0]):
                r = samsung_doc.leggi_elenco(_elenco(etichette), "SM-S921B")
                self.assertEqual([x.build for x in r],
                                 ["S921BXXSKEZL1", "S921BXXUHEZIF", "S921BXXU1AXB7"])
                self.assertEqual((r[0].android, r[0].pubblicato, r[0].patch),
                                 (17, "2026-12-21", "2026-12-05"))
                # Senza livello di patch la data nel testo non lo diventa.
                self.assertIsNone(r[2].patch)
                self.assertEqual(r[2].pubblicato, "2024-02-28")
        self.assertIn("più sicuro", samsung_doc.leggi_elenco(_elenco(), "SM-S921B")[0].novita)

    def test_preferisce_l_italiano_e_resta_su_samsung(self):
        base = samsung_doc.url_indice("SM-S921B", "EUX")
        self.assertEqual(samsung_doc.url_elenco(INDICE, base),
                         "https://doc.samsungmobile.com/SM-S921B/029280240224/ita.html")
        self.assertIsNone(samsung_doc.url_elenco(
            '<a href="https://altrove.invalid/x/ita.html">', base))

    def _rete(self, mappa):
        chiamate = []

        def http_get(url, timeout=None, headers=None):
            chiamate.append(url)
            corpo = mappa.get(url)
            return SimpleNamespace(status_code=200 if corpo else 403, text=corpo or "", encoding="")
        return http_get, chiamate

    def test_data_solo_la_build_esatta_e_una_volta_sola(self):
        base = "https://doc.samsungmobile.com/SM-S921B/"
        http_get, chiamate = self._rete({base + "EUX/doc.html": INDICE,
                                         base + "029280240224/ita.html": _elenco()})
        with patch.object(sources, "http_get", http_get), \
             patch.object(sources, "_samsung_fus_latest",
                          return_value=("S921BXXSKEZL1", "17", "EUX")):
            for _ in range(2):
                item = sources._lookup_samsung("SM-S921B")[0]
            self.assertEqual(item.published, "2026-12-21")
            self.assertIn("Patch di sicurezza 2026-12-05", item.summary)
            self.assertEqual(len(chiamate), 2)     # la seconda volta dall'archivio
        voce = scan.normalize(item, next(s for s in sources.SOURCES if s.key == "samsung_fus"))
        self.assertEqual((voce["patch_level"], voce["build"], voce["android_version"],
                          voce["published"]), ("2026-12", "S921BXXSKEZL1", 17, "2026-12-21"))
        self.assertTrue(voce["is_relevant"])

    def test_una_build_che_il_registro_non_ha_resta_senza_data(self):
        base = "https://doc.samsungmobile.com/SM-S921B/"
        http_get, chiamate = self._rete({base + "EUX/doc.html": INDICE,
                                         base + "029280240224/ita.html": _elenco()})
        with patch.object(sources, "http_get", http_get), \
             patch.object(sources, "_samsung_fus_latest",
                          return_value=("S921BXXSLEZM1", "17", "ITV")):
            item = sources._lookup_samsung("SM-S921B")[0]
            self.assertIsNone(item.published)
            self.assertEqual(item.build, "S921BXXSLEZM1")
            prima = len(chiamate)
            sources._lookup_samsung("SM-S921B")
            self.assertEqual(len(chiamate), prima)  # il «no» si ricorda qualche ora


class TestAnnoSamsung(unittest.TestCase):
    """Le lettere finiscono con la Z del 2026: una build di gennaio 2027
    risultava più vecchia di tutte."""

    def test_giro_dell_alfabeto(self):
        gennaio = datetime(2027, 1, 20, tzinfo=timezone.utc)
        casi = {"R": 2018, "Y": 2025, "Z": 2026, "A": 2027}
        for lettera, anno in casi.items():
            self.assertEqual(extract.anno_da_lettera_samsung(lettera, gennaio), anno)
        self.assertIsNone(extract.anno_da_lettera_samsung("B", gennaio))
        self.assertIsNone(extract.anno_da_lettera_samsung(
            "A", datetime(2026, 6, 1, tzinfo=timezone.utc)))
        for storto in ("", "1", "[", None):
            self.assertIsNone(extract.anno_da_lettera_samsung(storto, gennaio))

    def test_la_build_del_2027_batte_quella_del_2026(self):
        with patch.object(extract, "anno_da_lettera_samsung",
                          side_effect=lambda c, oggi=None: {"Z": 2026, "A": 2027}.get(c)):
            self.assertGreater(sources._eta_build_samsung("S921BXXSLEAA1"),
                               sources._eta_build_samsung("S921BXXSKEZL1"))


class TestPixel(_ConArchivio):
    def _indice(self, **cambi):
        with open(os.path.join(FIXTURES, "pixel_build_prop.json"), encoding="utf-8") as f:
            return {**json.load(f), "generated": datetime.now(timezone.utc).isoformat(), **cambi}

    def test_la_stabile_e_non_la_beta(self):
        with patch.object(sources, "http_get", lambda *a, **k: SimpleNamespace(
                status_code=200, json=self._indice)):
            for nome in ("Pixel 9", "Google Pixel 9", "pixel 9"):
                item = sources._lookup_pixel_stabile(nome)[0]
                self.assertEqual((item.device, item.build, item.android_version),
                                 ("Pixel 9", "CP4A.261205.008.B2", 17))
            self.assertEqual(sources._lookup_pixel_stabile("Pixel 10a")[0].device, "Pixel 10a")
            with patch.object(modelcodes, "resolve", return_value=["Pixel 11"]):
                self.assertEqual(sources._lookup_pixel_stabile("GX1YZ")[0].device, "Pixel 11")
        voce = scan.normalize(item, next(s for s in sources.SOURCES if s.key == "pixel_stabile"))
        self.assertEqual((voce["firmware_kind"], voce["patch_level"], voce["published"]),
                         (C.FW_CURRENT, "2026-12", None))

    def test_un_archivio_fermo_non_e_l_ultimo_firmware(self):
        vecchio = self._indice(generated="2026-01-10T00:00:00Z")
        with patch.object(sources, "http_get", lambda *a, **k: SimpleNamespace(
                status_code=200, json=lambda: vecchio)):
            items, errore = sources.fetch_pixel_stabile(forza=True)
        self.assertEqual(items, [])
        self.assertIn("2026-01-10", errore)

    def test_fra_le_copie_vince_la_piu_recente(self):
        indici = iter([self._indice(generated="2026-01-10T00:00:00Z"), self._indice()])
        with patch.object(sources, "http_get", lambda *a, **k: SimpleNamespace(
                status_code=200, json=lambda: next(indici))):
            items, errore = sources.fetch_pixel_stabile(forza=True)
        self.assertIsNone(errore)
        self.assertEqual(len(items), 5)

    def test_forme_di_indice_impreviste(self):
        for storto in (None, [], {}, {"devices": []}, {"devices": {"a": None}},
                       {"devices": {"a": {"model": "Pixel 9", "channels": {"beta": {}}}}}):
            self.assertEqual(pixel_stabile.leggi_indice(storto), [])

    def test_le_beta_si_accoppiano_per_codename(self):
        """Il Pixel 11 non era nell'elenco dei nomi: la sua build finiva al 9."""
        pagina = ("<p>Pixel 6 e successivi</p><p>Release date: December 2, 2026</p>"
                  "Pixel 11 cubs_beta-ota-dp11.261109.008.a9-aaaaaaaa.zip "
                  "Pixel 9 tokay_beta-ota-dp11.261109.008.a1-bbbbbbbb.zip")
        with patch.object(sources, "http_get", lambda *a, **k: SimpleNamespace(
                status_code=200, text=pagina)):
            items, _ = sources.fetch_pixel_ota(forza=True)
        self.assertEqual({i.device: i.build for i in items},
                         {"Pixel 11": "dp11.261109.008.a9", "Pixel 9": "dp11.261109.008.a1"})

    def test_chip_delle_ultime_generazioni(self):
        from core import soc
        for nome, chip in (("Pixel 11 Pro", "Tensor G6"), ("Pixel 10a", "Tensor G4"),
                           ("Pixel 10 Pro", "Tensor G5"), ("Pixel 9a", "Tensor G4")):
            self.assertEqual(soc._soc_pixel(nome).nome, chip, nome)

    def test_periodo_dalla_build_aosp(self):
        self.assertEqual(extract.mese_leggibile_pixel("CP4A.261205.008.B2"), "dicembre 2026")
        self.assertIsNone(extract.mese_leggibile_pixel("CP4A.991305.008"))
        self.assertIsNone(extract.mese_leggibile("CP4A.261205.008.B2"))  # solo Pixel


class TestSupporto(unittest.TestCase):
    DOC = """---
title: Samsung Mobile
releases:
  - releaseCycle: "galaxy-a16"
    releaseLabel: "Galaxy A16"
    eoas: 2030-11-20
    eol: 2030-11-20
  - releaseCycle: "galaxy-a16-5g"
    releaseLabel: "Galaxy A16 5G"
    eoas: 2030-10-25
    eol: 2030-10-25
  - releaseCycle: "galaxy-s24"
    releaseLabel: "Galaxy S24"
    eoas: 2031-01-24
    eol: 2031-01-24
  - releaseCycle: "galaxy-s21p"
    releaseLabel: "Galaxy S21+ 5G"
    eoas: 2025-10-06
    eol: 2026-02-21
  - releaseCycle: "w27"
    releaseLabel: "W27"
    eoas: false
    eol: false
---
testo
"""

    def setUp(self):
        supporto.carica_da(supporto.leggi_prodotto(self.DOC, "Samsung"))

    def tearDown(self):
        supporto.reset_cache()

    def _patch(self, nome):
        return (supporto.cerca(nome) or {}).get("patch_fino_a")

    def test_4g_e_5g_non_si_scambiano(self):
        self.assertEqual(self._patch("Galaxy A16 5G"), "2030-10-25")
        self.assertEqual(self._patch("Galaxy A16 4G"), "2030-11-20")
        self.assertEqual(self._patch("Samsung Galaxy S24 5G"), "2031-01-24")
        self.assertEqual(self._patch("Galaxy S21+"), "2026-02-21")
        self.assertIsNone(self._patch("Galaxy S24 4G"))
        self.assertIsNone(self._patch("Galaxy S24 Ultra"))
        self.assertIsNone(self._patch("OnePlus A16"))

    def test_scaduto_solo_con_una_prova(self):
        oggi = date(2026, 12, 24)
        self.assertTrue(supporto.finito(supporto.cerca("Galaxy S21+"), "patch", oggi))
        self.assertFalse(supporto.finito(supporto.cerca("Galaxy S24"), "patch", oggi))
        self.assertFalse(supporto.finito(None))
        self.assertFalse(supporto.finito({"patch_fino_a": None, "patch_finite": False}))

    def test_un_guasto_non_si_ripete_a_ogni_pagina(self):
        supporto.reset_cache()
        with patch.object(supporto, "_scarica", return_value=[]) as rete, \
             patch.object(storage, "get_blob", return_value=None):
            self.assertIsNone(supporto.cerca("Galaxy S24"))
            self.assertIsNone(supporto.cerca("Galaxy S24"))
        self.assertEqual(rete.call_count, 1)


class TestUnGuastoNonSiRipaga(_ConArchivio):
    """Con il sito Motorola irraggiungibile OGNI `resolve("XT…")` rifaceva il
    download, con decine di secondi di timeout e il lucchetto in mano."""

    def test_motorola(self):
        motorola_catalog.reset_cache()
        self.addCleanup(motorola_catalog.reset_cache)
        with patch.object(motorola_catalog, "_download", side_effect=OSError("giù")) as rete:
            for _ in range(5):
                self.assertTrue(motorola_catalog.carica())
            self.assertEqual(rete.call_count, 1)
            motorola_catalog.carica(forza=True)
            self.assertEqual(rete.call_count, 2)

    def test_catalogo_aziendale(self):
        aer_catalog.reset_cache()
        self.addCleanup(aer_catalog.reset_cache)
        with patch.object(aer_catalog, "_scarica", side_effect=OSError("giù")) as rete:
            for _ in range(5):
                aer_catalog.lookup("CPH2791")
        self.assertEqual(rete.call_count, 1)

    def test_schede_si_riprovano_dopo_la_pausa(self):
        specs.reset_cache()
        self.addCleanup(specs.reset_cache)
        with patch.object(specs, "_scarica", return_value=None) as rete:
            self.assertEqual(specs.carica(), [])
            self.assertEqual(specs.carica(), [])
            self.assertEqual(rete.call_count, 1)
            specs._fallito_a = time.monotonic() - specs._RITENTA_DOPO_SECONDI - 1
            specs.carica()
            self.assertEqual(rete.call_count, 2)


class TestCataloghiSiRinfrescano(unittest.TestCase):
    """Su Oracle il processo vive settimane e gli indici in memoria non
    scadevano mai: restavano quelli dell'ultimo riavvio."""

    def test_l_indice_dei_codici_si_sostituisce(self):
        self.addCleanup(modelcodes.reset_cache)
        with patch.object(modelcodes, "_build_index", return_value={"SM-NUOVO": ["Galaxy Nuovo"]}):
            self.assertTrue(modelcodes.rinfresca())
        self.assertEqual(modelcodes.resolve("SM-NUOVO"), ["Galaxy Nuovo"])
        with patch.object(modelcodes, "_build_index", return_value={}):
            self.assertFalse(modelcodes.rinfresca())      # a vuoto non si butta il buono
        self.assertEqual(modelcodes.resolve("SM-NUOVO"), ["Galaxy Nuovo"])

    def test_un_passo_che_cade_non_ferma_gli_altri(self):
        from web import main
        with patch.object(imeicheck, "rinfresca", side_effect=OSError("giù")), \
             patch.object(modelcodes, "rinfresca") as codici, \
             patch.object(supporto, "carica") as date_supporto:
            main._rinfresca_i_cataloghi()
        codici.assert_called_once()
        date_supporto.assert_called_once_with(forza=True)

    def test_copia_dell_elenco_google(self):
        grezzo = json.dumps({"SM-A276B": [{"brand": "Samsung", "name": "Galaxy A27 5G",
                                           "device": "a27x"}]}).encode()
        righe = list(csv.DictReader(io.StringIO(
            modelcodes._righe_dalla_copia(grezzo).decode("utf-16"))))
        self.assertEqual(righe[0]["Marketing Name"], "Galaxy A27 5G")
        self.assertIsNone(modelcodes._righe_dalla_copia(b"<html>"))


def _scheda(nome, codici, chip="Chip"):
    return {"nome": nome, "marca": C.SAMSUNG, "codici": codici, "chipset": chip}


class TestSchedaDalNome(unittest.TestCase):
    """Il database TAC scrive ormai i Samsung senza codice modello, e
    «Galaxy A55 5G» non trovava la scheda «Galaxy A55»."""

    def setUp(self):
        self._ripiego = specs.RIPIEGO_ESTERNO
        specs.RIPIEGO_ESTERNO = False
        specs.carica_da([
            _scheda("Samsung Galaxy A07", ["SM-A076B"], "Dimensity 6300"),
            _scheda("Samsung Galaxy A07 4G", ["SM-A075F"], "Helio G99"),
            _scheda("Samsung Galaxy A95", ["SM-A956B"], "Exynos"),
            {**_scheda("Motorola Edge", ["XT2063-3"]), "marca": C.VIVO},
            {**_scheda("Motorola Edge 20", ["XT2143-1"]), "marca": C.VIVO},
            {**_scheda("vivo V90", ["V2427"]), "marca": C.VIVO},
        ])
        modelcodes.carica_indice({
            "SM-A075F": ["Galaxy A07"], "SM-A076B": ["Galaxy A07 5G"],
            "SM-A956B": ["Galaxy A95 5G"], "XT2143-1": ["Motorola Edge"], "V2427": ["V90"],
        })

    def tearDown(self):
        specs.RIPIEGO_ESTERNO = self._ripiego
        specs.reset_cache()
        modelcodes.reset_cache()

    def _nome(self, testo, marca=None):
        scheda = specs.cerca(testo, marca=marca)
        return scheda.nome if scheda else None

    def test_4g_e_5g(self):
        self.assertEqual(self._nome("Galaxy A07"), "Samsung Galaxy A07 4G")
        self.assertEqual(self._nome("Galaxy A07 5G"), "Samsung Galaxy A07")
        self.assertEqual(self._nome("Galaxy A95 5G", "SAMSUNG"), "Samsung Galaxy A95")

    def test_un_codice_attribuito_male_non_cambia_telefono(self):
        self.assertEqual(self._nome("Motorola Edge"), "Motorola Edge")
        self.assertIsNone(self._nome("Motorola V90", "MOTOROLA"))


class TestVersusOltreIlMirror(unittest.TestCase):
    def test_solo_nomi_di_modello(self):
        self.assertEqual(versus.marca_del_mirror("Samsung Galaxy Z Flip8"), "Samsung")
        self.assertEqual(versus.marca_del_mirror("iPhone 18 Pro"), "Apple")
        for no in ("Pixel", "SM-S921B", "", None, "Telefono 12", "Galaxy Z"):
            self.assertIsNone(versus.marca_del_mirror(no), no)

    def test_un_guasto_non_vale_una_settimana(self):
        from datetime import timedelta
        due_ore_fa = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
        assente = {"quando": due_ore_fa, "riga": None, "v": versus._VERSIONE_ASSENZA}
        self.assertFalse(versus._scaduta(assente))
        self.assertTrue(versus._scaduta({**assente, "guasto": True}))
        self.assertTrue(versus._scaduta({"quando": due_ore_fa, "riga": None}))  # vecchia

    def test_pagina_senza_data_prop(self):
        """Etichette e valori visti nel browser sullo Z Flip 8."""
        def tr(nome, valore_):
            return f"<tr class='x'><td>{nome}</td><td>{valore_}</td><td>beats 50%</td></tr>"
        pagina = ("<h1>Samsung Galaxy Z Flip 8</h1>"
                  "<details open><summary><b>1. Design</b> <i>+23 vs avg</i> ▾</summary><table>"
                  "<tr><th>Fact</th><th>Samsung Galaxy Z Flip 8</th><th>vs all</th></tr>"
                  + tr("Weight", "180 g") + "</table></details>"
                  "<details><summary>3. Performance +34 vs avg ▾</summary><table>"
                  + tr("RAM", "12GB") + tr("Internal storage", "512GB")
                  + tr("Chipset (SoC) name", "Exynos 2600") + "</table></details>"
                  "<details><summary>6. Battery +20 vs avg ▾</summary><table>"
                  + tr("Battery power", "4,300 mAh")
                  + tr("Has wireless charging", "<svg aria-label='yes'></svg>Yes")
                  + "</table></details>")
        scheda = versus.costruisci_scheda("Samsung Galaxy Z Flip 8", pagina, C.SAMSUNG)
        self.assertEqual((scheda["chipset"], scheda["ram_gb"], scheda["storage_gb"],
                          scheda["batteria"], scheda["ricarica"], scheda["peso"]),
                         ("Exynos 2600", [12], [512], "4,300 mAh", "ricarica wireless", "180 g"))
        self.assertEqual(set(json.loads(scheda["sezioni_json"])),
                         {"Design", "Performance", "Battery"})
        self.assertIsNone(versus.costruisci_scheda("X", "<details><summary>1. A</summary>"
                          "<table><tr><td>RAM</td><td>8GB</td></tr></table></details>", C.SAMSUNG))

    def test_una_pagina_non_letta_si_riprova_presto(self):
        with patch.object(versus, "risolvi", return_value={"name": "X 1", "name_url": "x-1"}), \
             patch.object(versus, "_scarica", return_value=SimpleNamespace(text="<html>" * 20000)), \
             patch.object(versus, "_leggi_cache", return_value=(cache := {})), \
             patch.object(versus, "_scrivi_cache"):
            self.assertIsNone(versus.scheda_grezza("Galaxy X1", marca="Samsung"))
        self.assertTrue(next(iter(cache.values()))["guasto"])
        self.assertIn("0 data-prop", versus.ultima_prova()["pagina"])


class TestImeiSenzaCodice(unittest.TestCase):
    def test_codici_google(self):
        self.assertEqual(imeicheck._split_code_and_year("GOOGLE GBC0H"), ("GBC0H", None))
        self.assertEqual(imeicheck._split_code_and_year(
            "GOOGLE PIXEL 11 PRO XL, Google GBC0H, 2026"), ("GBC0H", "2026"))
        for no in ("GOOGLE GLASS", "GOOGLE PIXEL 9", "GALAXY G1234X"):
            self.assertNotEqual((imeicheck._split_code_and_year(no)[0] or "")[:2], "GL", no)
        self.assertIsNone(imeicheck._split_code_and_year("GOOGLE PIXEL 9")[0])

    def test_nome_in_codice_con_il_codice_accanto(self):
        with patch.object(modelcodes, "resolve", return_value=["motorola edge 70 max"]):
            self.assertEqual(imeicheck.parse_specs(
                "MOTOROLA", "AVIATOR26, Motorola XT2611-3")["model"], "motorola edge 70 max")
            # Un nome commerciale vero non si tocca.
            self.assertNotEqual(imeicheck.parse_specs(
                "MOTOROLA", "MOTOROLA SIGNATURE, Motorola XT2611-3")["model"],
                "motorola edge 70 max")
        with patch.object(modelcodes, "resolve", return_value=["moto g67", "moto g77"]):
            self.assertIn("aples26", imeicheck.parse_specs(
                "MOTOROLA", "NAPLES26, Motorola XT2621-1")["model"].lower())

    def test_il_codice_nel_nome_resta_maiuscolo(self):
        with patch.object(modelcodes, "resolve", return_value=[]):
            self.assertIn("CPH2809", imeicheck.parse_specs("OPPO", "OPPO CPH2809")["model"])

    def test_l_anno_quando_fa_parte_del_nome(self):
        from web import main
        scheda = SimpleNamespace(nome="Motorola Moto G Play (2024)")
        for trovata, atteso in ((scheda, "Motorola Moto G Play (2024)"),
                                (None, "Motorola Moto G Play")):
            with patch.object(imeicheck, "identify",
                              return_value=("MOTOROLA", "MOTOROLA MOTO G PLAY, 2024")), \
                 patch.object(imeicheck, "confronto", return_value={}), \
                 patch.object(specs, "per_nome", return_value=trovata):
                esito = main._esito_imei("351961860000009", solo_locale=True)
            self.assertEqual(esito["modello"], atteso)
            self.assertEqual(esito["modello_cercato"], atteso)


class TestRetestDatoNuovo(unittest.TestCase):
    def test_un_campo_prima_ignoto_non_e_un_aggiornamento(self):
        baseline = {"android_version": 17, "build": "S921BXXSKEZL1", "patch_level": None}
        device = {**baseline, "patch_level": "2026-12"}
        self.assertEqual(retest.confronta(device, baseline)["stato"], retest.INVARIATO)

    def test_ma_una_build_diversa_si(self):
        baseline = {"android_version": 17, "build": "A", "patch_level": None}
        esito = retest.confronta({"android_version": 17, "build": "B",
                                  "patch_level": "2026-12"}, baseline)
        self.assertEqual(esito["stato"], retest.DA_RITESTARE)
        self.assertEqual([c["campo"] for c in esito["cambiamenti"]], ["build"])


class TestNovitaECodici(unittest.TestCase):
    """Errori letti sul sito vero il 24/12/2026."""

    def _item(self, titolo, sommario="", chiave="gsmarena", **campi):
        fonte = next(s for s in sources.SOURCES if s.key == chiave)
        return scan.normalize(sources.RawItem(title=titolo, link="https://x.it/a",
                                              summary=sommario, **campi), fonte)

    def test_una_custodia_non_e_un_aggiornamento(self):
        for titolo, sommario in (
                ("Realme 17 Ultra will have a very special case",
                 "Realme began teasing the 17 Ultra. The phone's design is known."),
                ("What are the 4 mysterious pins on the Realme 17 Ultra? Two theories", ""),
                ("Here's what the Redmi Note 18 devices will allegedly be called",
                 "The base version of the Note 18 will arrive as Poco M9 Pro.")):
            self.assertFalse(self._item(titolo, sommario)["is_relevant"], titolo)

    def test_gli_aggiornamenti_veri_restano(self):
        for titolo in ("Samsung Galaxy S23 FE finally gets One UI 9 beta",
                       "OnePlus Pad Go 2 receives ColorOS 17 update ahead of schedule",
                       "Samsung updates Galaxy A27 with December 2026 security patch",
                       "Nothing Phone (3) is getting a new firmware"):
            self.assertTrue(self._item(titolo)["is_relevant"], titolo)

    def test_la_beta_del_titolo_vince_sul_sommario(self):
        beta = self._item("Samsung Galaxy S23 FE finally gets One UI 9 beta",
                          "The stable One UI 9 update reached the S23 series in October.")
        self.assertEqual(beta["severity"], C.SEV_BETA)
        for titolo in ("Galaxy S23 exits beta: One UI 9 arrives for everyone",
                       "Stable One UI 9 replaces the beta on Galaxy S23"):
            self.assertNotEqual(self._item(titolo, "stable update")["severity"], C.SEV_BETA)

    def test_una_build_xiaomi_non_e_un_codice_samsung(self):
        self.assertIsNone(scan._codice_dal_build("V816.0.10.0.WGREUXM", C.XIAOMI))
        self.assertEqual(scan._codice_dal_build("A325FXXSCDYB2", C.SAMSUNG), "SM-A325F")
        self.assertEqual(scan._codice_dal_build("CPH2653_16.0.9.402", C.OPPO), "CPH2653")

    def test_vivo_x200_non_mostra_un_tablet_samsung(self):
        from web import main as M
        self.assertNotIn("SM-X200", M._codici_del_risultato("vivo X200", "vivo X200"))
        self.assertNotIn("SM-X200PRO", M._codici_del_risultato("vivo X200 Pro", "vivo X200 Pro"))
        self.assertIn("SM-S921B", M._codici_del_risultato("Samsung S921B", "Galaxy S24"))
        self.assertIn("RMX3933", M._codici_del_risultato("realme RMX3933", "C61"))

    def test_la_sigla_di_progetto_vivo_va_in_fondo(self):
        from web import main as M
        with patch.object(M, "_codici_del_risultato", return_value=["PD2415", "V2415A"]):
            esito = M._codici_da_mostrare({"query": "vivo X200", "nome": "vivo X200",
                                           "trovato": True, "scheda": {}})
        self.assertEqual(esito["codici_modello"], ["V2415A"])

    def test_iphone_tiene_l_identificativo_anche_col_catalogo_pieno(self):
        from core import appledevices
        from web import main as M
        with patch.object(M, "_codici_del_risultato", return_value=["A3293", "A3083"]), \
             patch.object(appledevices, "identifiers_for", return_value=["iPhone17,1"]):
            esito = M._codici_da_mostrare({"query": "iPhone 16 Pro", "trovato": True,
                                           "nome": "Apple iPhone 16 Pro", "scheda": {}})
        self.assertEqual(esito["codici_modello"], ["A3293"])
        self.assertIn("iPhone17,1", esito["altri_codici"])


class TestPianoScaduto(unittest.TestCase):
    CORPO = ('{"error":"evaluation_expired","message":"Your 14-day free evaluation has '
             'ended. Open your dashboard to upgrade to Starter or Pro."}')

    def test_prova_finita_non_e_una_chiave_sbagliata(self):
        self.assertTrue(imeicheck._RE_PIANO_SCADUTO.search(self.CORPO))
        self.assertTrue(imeicheck._RE_PIANO_SCADUTO.search("subscription has expired"))
        self.assertFalse(imeicheck._RE_PIANO_SCADUTO.search('{"error":"invalid_key"}'))

    def test_si_ferma_per_un_giorno(self):
        with patch.object(imeicheck, "_pausa_lunga", {}), \
             patch.object(imeicheck, "_pausa_servizio", {}), \
             patch.object(imeicheck, "_ultimo_esito", None), \
             patch.object(imeicheck, "_storico", []), \
             patch.object(imeicheck.storage, "set_meta"):
            imeicheck._ricorda_esito_servizio(
                "errore", f"HTTP 403: {imeicheck._SEGNO_PIANO_SCADUTO} — x", "HiCellTek")
            self.assertIn("piano scaduto", imeicheck.pausa_lunga("HiCellTek") or "")


if __name__ == "__main__":
    unittest.main()
