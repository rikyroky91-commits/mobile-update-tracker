"""Test del sito.

Le pagine si disegnano davvero, con un archivio vero (piccolo, costruito
qui) e senza toccare la rete: `scan.search_model` e il catalogo specifiche
sono sostituiti. Quello che si verifica non è «la pagina ha risposto 200»
— quello lo fa anche una pagina bianca — ma **cosa c'è scritto dentro**.

È la lezione più cara di questo progetto, pagata due volte
sull'interfaccia Streamlit: una regola morta e un foglio di stile mangiato
dal sanificatore non davano errore, davano una pagina che sembrava a posto
finché non la si guardava.
"""
import os
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["AVVIA_WORKER"] = "0"

_FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")


def _prepara():
    """Un archivio vero, in un file temporaneo, con due dispositivi."""
    cartella = tempfile.mkdtemp(prefix="sito-")
    os.environ["DB_PATH"] = os.path.join(cartella, "test.db")

    from core import config as C

    C.DB_PATH = os.environ["DB_PATH"]

    from core import extract, specs, storage, versus

    storage.reset_state()
    storage.init_db()

    with open(os.path.join(_FIXTURES, "specs_devices.tar.gz"), "rb") as f:
        specs._scarica = lambda: None
        specs.carica_da(specs.leggi_archivio(f.read()), "fixture di test")

    # ANCHE IL RIPIEGO ESTERNO VA ZITTITO. Dalla v49 una scheda mancante
    # per un realme o un HONOR fa scattare `core/versus.py`, che è rete: se
    # resta acceso, questi test disegnano una pagina diversa a seconda di
    # cosa risponde un server di terzi — cioè non collaudano più niente.
    versus._scarica = lambda url, parametri=None: None
    versus.reset_cache()

    # LA CHIAVE SI COSTRUISCE COL CODICE VERO, non a mano. È lei che lega
    # gli aggiornamenti a un dispositivo: scriverla a occhio in un test
    # significa collaudare una forma che in produzione non esiste.
    storage.upsert_update({
        "id": "samsung|galaxy-a07|a075fxxs1",
        "device_key": extract.device_key("Samsung", "Galaxy A07"),
        "brand": "Samsung", "device_model": "Galaxy A07",
        "model_code": "SM-A075F", "title": "Galaxy A07 riceve One UI 8",
        "build": "A075FXXS1AYG1", "os_version": "Android 16",
        "android_version": "16", "patch_level": "2026-06-01",
        "severity": "🟢 Patch", "color": "#00CC66", "severity_reason": "patch",
        "source": "samsung_fota", "source_label": "Endpoint FOTA ufficiale",
        "source_trust": "structured", "link": "", "published": "2026-06-20",
        "first_seen": "2026-06-21", "is_relevant": 1,
    })
    storage.upsert_update({
        "id": "samsung|galaxy-s24|s921bxxu",
        "device_key": extract.device_key("Samsung", "Galaxy S24"),
        "brand": "Samsung", "device_model": "Galaxy S24",
        "model_code": "SM-S921B", "title": "Galaxy S24 aggiornato",
        "build": "S921BXXU5CYA1", "os_version": "Android 16",
        "android_version": "16", "patch_level": "2026-05-01",
        "severity": "🟡 Feature", "color": "#FFAA00", "severity_reason": "build",
        "source": "samsung_fota", "source_label": "Endpoint FOTA ufficiale",
        "source_trust": "structured", "link": "", "published": "2026-05-10",
        "first_seen": "2026-05-11", "is_relevant": 1,
    })
    return cartella


class _Sito(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _prepara()
        from fastapi.testclient import TestClient

        from core import scan
        from web.main import app

        # LA RICERCA NON ESCE IN RETE. Si sostituisce l'unico punto che la
        # toccherebbe: il resto della catena — riconoscimento del codice,
        # scheda tecnica, suggerimenti — resta quello vero, ed è quello
        # che si vuole collaudare.
        cls._search_vera = scan.search_model
        # QUESTO FILE LEGGE LA PAGINA COME UN TUTT'UNO, quindi chiede
        # che il server la scriva intera. Dal 17/08/2026 la ricerca
        # risponde in due tempi e il firmware arriva da un secondo
        # caricamento che un client HTTP non fa partire: senza questa
        # riga dodici test qui sotto cercavano nella pagina un dato che
        # ci arriva dopo. Passavano lo stesso, ma solo perché un altro
        # file spegneva l'interruttore prima — cioè non collaudavano
        # niente quando questo file veniva eseguito da solo.
        from core import config as _C

        cls._due_tempi_prima = _C.RICERCA_IN_DUE_TEMPI
        _C.RICERCA_IN_DUE_TEMPI = False
        scan.search_model = lambda q, senza_rete=False: cls.RISPOSTA_RICERCA(q)
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        from core import config as _C, scan, specs

        scan.search_model = cls._search_vera
        specs.reset_cache()
        # E l'interruttore torna com'era: questo file lo spegne per sé,
        # non per chi viene dopo.
        _C.RICERCA_IN_DUE_TEMPI = cls._due_tempi_prima

    def setUp(self):
        """LA MEMORIA CORTA VA AZZERATA FRA UN TEST E L'ALTRO.

        Il sito ricorda l'esito di una ricerca per un quarto d'ora — è la
        correzione dei dodici secondi. Qui però le classi cambiano la
        risposta finta della stessa query da un test all'altro: senza
        questa riga il secondo test riceve la risposta preparata per il
        primo, e fallisce per un motivo che non c'entra niente con quello
        che sta collaudando. È la cache a essere giusta; è il test che
        deve dichiarare da dove parte.
        """
        from web.main import RICERCHE

        RICERCHE.svuota()

    RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [], "error": None})


class _SitoConLogin(_Sito):
    """Il parco di test è dietro login (segnalato dall'utente): le classi
    che ne esercitano le rotte collegano qui un account già approvato,
    così ogni singolo test resta su «cosa fa la funzionalità» invece di
    ripetere la procedura di accesso. Vedi `web/account.py` per come
    nasce un account e `TestAccessoParco` per il collaudo del login vero
    e proprio, cookie compresi."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        from core import auth, storage

        cls._utente_test_id = storage.crea_utente(
            "collaudo", "collaudo@example.com",
            auth.hash_password("password-di-collaudo-lunga"),
            stato=storage.STATO_APPROVATO,
        )

    def setUp(self):
        super().setUp()
        from core import auth, storage
        from web.auth_web import COOKIE_SESSIONE

        # L'impronta della password è parte della sessione (vedi
        # `core/auth.py::impronta_password`): una sessione costruita senza
        # verrebbe rifiutata come una qualsiasi sessione scaduta.
        utente = storage.get_utente(self._utente_test_id)
        self.client.cookies.set(COOKIE_SESSIONE, auth.crea_sessione(
            utente["id"], auth.impronta_password(utente["password_hash"])))


class TestLePagineSiDisegnano(_SitoConLogin):
    def test_ogni_pagina_risponde(self):
        # «/parco» non è qui: è l'unica pagina dietro login, collaudata a
        # parte in TestAccessoParco (sia il rifiuto anonimo sia l'accesso
        # con una sessione valida).
        for percorso in ("/", "/novita", "/dispositivi",
                         "/catalogo", "/health"):
            with self.subTest(percorso=percorso):
                self.assertEqual(self.client.get(percorso).status_code, 200)

    def test_il_nome_del_sito_e_in_ogni_pagina(self):
        """Il difetto più stupido e più visibile della versione Streamlit:
        una testata alta zero, col solo filo nero e senza il nome."""
        for percorso in ("/", "/novita", "/catalogo"):
            with self.subTest(percorso=percorso):
                pagina = self.client.get(percorso).text
                self.assertIn("Mobile Update Tracker", pagina)
                # La sigla M.U.T (26/09/2026): nel titolo della scheda.
                self.assertIn("M.U.T", pagina)

    def test_la_navigazione_marca_la_pagina_corrente(self):
        pagina = self.client.get("/aggiornamenti").text
        self.assertIn('href="/novita" class="attiva"', pagina)

    def test_il_contatore_delle_fonti_e_vero(self):
        """Nel prototipo è scritto a mano. Qui viene dall'archivio, e per
        questo è la prima riga di diagnostica invece di una decorazione."""
        from core import storage

        storage.record_source_status("tale", "Fonte Tale", True, 12, None)
        storage.record_source_status("quale", "Fonte Quale", False, 0, "rotta")
        self.assertIn("1/2 fonti attive", self.client.get("/").text)

    def test_i_dispositivi_compaiono_in_tabella(self):
        # LA TABELLA STA IN «/dispositivi», non più sulla home: la home
        # è la sola barra di ricerca, e l'elenco ha una pagina sua.
        pagina = self.client.get("/dispositivi").text
        self.assertIn("Galaxy A07", pagina)
        self.assertIn("Galaxy S24", pagina)

    def test_il_processore_compare_in_tabella(self):
        """È la segnalazione da cui è partito tutto: il chip mancava."""
        pagina = self.client.get("/dispositivi").text
        self.assertIn("Helio G99", pagina)

    def test_la_diagnostica_mostra_lo_stato_del_backup(self):
        """Segnalato dall'utente: non c'era nessun modo di vedere da fuori
        se il backup esterno fosse configurato e funzionante — la pagina
        elencava fonti e cataloghi ma taceva sul backup, l'unica risposta
        concreta a «la correzione che ho salvato sopravviverà a un
        riavvio?». Vedi `P.stato_backup` e `TestStatoBackup` in
        `test_presenters.py` per i dettagli dei quattro stati."""
        pagina = self.client.get("/catalogo").text
        self.assertIn("Backup esterno", pagina)
        self.assertIn("Ultimo salvataggio riuscito", pagina)
        self.assertIn("Ultimo ripristino", pagina)


class TestDiagnosticaConfigurazioneBackup(_SitoConLogin):
    """Segnalato dall'utente: aveva seguito i passaggi manuali (creare il
    token, creare il Gist, incollare due valori su Render) e la pagina
    continuava a dire «Non configurato» — tre pagine diverse sono tre
    occasioni di sbagliare o di non aver ancora aspettato il riavvio.
    Queste rotte (`POST /diagnostica/backup/crea` e
    `POST /diagnostica/backup/salva`, in `web/main.py`) tolgono di
    mezzo la creazione manuale del Gist e danno un modo diretto di
    verificare la configurazione attuale."""

    def setUp(self):
        # Le rotte del backup sono passate dietro login insieme alla
        # pagina che le contiene: senza questo la sessione non c'e' e
        # ogni POST finisce sul modulo di accesso.
        super().setUp()
        from core import backup

        self._configurato = backup.configurato
        self._stato = backup.stato
        self._verifica_token = backup.verifica_token
        self._crea_archivio = backup.crea_archivio
        self._prova_completa = backup.prova_completa
        self._salva = backup.salva

    def tearDown(self):
        from core import backup

        backup.configurato = self._configurato
        backup.stato = self._stato
        backup.verifica_token = self._verifica_token
        backup.crea_archivio = self._crea_archivio
        backup.prova_completa = self._prova_completa
        backup.salva = self._salva

    def _non_configurato(self):
        from core import backup

        backup.configurato = lambda: False
        backup.stato = lambda: {"ultimo_esito": "non configurato",
                                "ultimo_salvataggio": None, "ultimo_ripristino": None}

    def _configurato_e_attivo(self):
        from core import backup

        backup.configurato = lambda: True
        backup.stato = lambda: {"ultimo_esito": "salvato (12 KB compressi)",
                                "ultimo_salvataggio": "2026-08-12T10:00:00+00:00",
                                "ultimo_ripristino": None}

    def _configurato_con_errore(self):
        # Segnalato dall'utente sul sito vero: aveva incollato lo stesso
        # valore sia in BACKUP_GIST_ID sia in BACKUP_GITHUB_TOKEN — GitHub
        # rispondeva 401 Bad credentials. `configurato()` torna True (le
        # due variabili sono valorizzate, l'app non sa che sono sbagliate),
        # ma non è mai stato salvato niente: questo È lo stato «Errore».
        from core import backup

        backup.configurato = lambda: True
        backup.stato = lambda: {
            "ultimo_esito": 'GitHub ha risposto 401: { "message": "Bad credentials" }',
            "ultimo_salvataggio": None, "ultimo_ripristino": None,
            "ultima_operazione": "salvataggio", "ultima_operazione_ok": False,
        }

    def test_il_modulo_di_configurazione_compare_solo_se_non_configurato(self):
        self._non_configurato()
        pagina = self.client.get("/catalogo").text
        self.assertIn("Configura il backup", pagina)
        self.assertIn('name="token"', pagina)

    def test_a_configurazione_attiva_compare_salva_adesso_non_il_modulo(self):
        self._configurato_e_attivo()
        pagina = self.client.get("/catalogo").text
        self.assertNotIn("Configura il backup", pagina)
        self.assertNotIn("Rifai la configurazione", pagina)
        self.assertIn("Salva adesso, per verificare", pagina)

    def test_in_errore_compaiono_sia_salva_adesso_sia_rifai_la_configurazione(self):
        # Il caso reale: valori sbagliati su Render (per esempio lo stesso
        # valore incollato in entrambe le variabili) producono «Errore»,
        # non «Non configurato» — chi lo vede deve poter sia riprovare sia
        # rifare la configurazione da capo, senza restare bloccato.
        self._configurato_con_errore()
        pagina = self.client.get("/catalogo").text
        self.assertIn("Rifai la configurazione", pagina)
        self.assertIn('name="token"', pagina)
        self.assertIn("Salva adesso, per verificare", pagina)

    def test_token_valido_crea_larchivio_e_mostra_i_due_valori_da_copiare(self):
        from core import backup

        self._non_configurato()
        backup.verifica_token = lambda t: (True, "token valido (utente prova)")
        backup.crea_archivio = lambda t: (True, "archivio creato", "abc123def456")
        backup.prova_completa = lambda gid, t: (True, "scrittura e rilettura riuscite")

        pagina = self.client.post(
            "/catalogo/backup/crea", data={"token": "ghp_finto"}).text
        self.assertIn("Archivio creato e verificato", pagina)
        self.assertIn("abc123def456", pagina)
        self.assertIn("BACKUP_GIST_ID", pagina)
        self.assertIn("BACKUP_GITHUB_TOKEN", pagina)
        # IL TOKEN NON SI RISCRIVE IN CHIARO NELLA RISPOSTA: chi lo ha
        # appena incollato lo riusa da dove lo ha preso, non da qui.
        self.assertNotIn("ghp_finto", pagina)

    def test_token_non_valido_mostra_lerrore_e_non_crea_niente(self):
        from core import backup

        self._non_configurato()
        chiamato = {"crea": False}
        backup.verifica_token = lambda t: (False, "token non valido o scaduto")

        def crea_vietata(t):
            chiamato["crea"] = True
            return True, "non dovrebbe mai partire", "xxx"

        backup.crea_archivio = crea_vietata

        pagina = self.client.post(
            "/catalogo/backup/crea", data={"token": "ghp_scaduto"}).text
        self.assertIn("Il token non va bene", pagina)
        self.assertIn("token non valido o scaduto", pagina)
        self.assertFalse(chiamato["crea"],
                         "un token non valido non deve arrivare a creare l'archivio")

    def test_salva_adesso_mostra_lesito_vero(self):
        from core import backup

        self._configurato_e_attivo()
        backup.salva = lambda forza=False: (True, "salvato (9 KB compressi)")

        pagina = self.client.post("/catalogo/backup/salva").text
        self.assertIn("Salvataggio riuscito", pagina)
        self.assertIn("salvato (9 KB compressi)", pagina)

    def test_salva_adesso_con_esito_negativo_lo_dice(self):
        from core import backup

        self._configurato_e_attivo()
        backup.salva = lambda forza=False: (False, "GitHub ha risposto 401: token non valido")

        pagina = self.client.post("/catalogo/backup/salva").text
        self.assertIn("Salvataggio non riuscito", pagina)
        self.assertIn("401", pagina)


class TestNotaCoperturaConChipTrovato(unittest.TestCase):
    """Il round di inserimento metodico ha esteso `data/soc_modelli.csv` a
    HONOR e realme: per quei codici `chip` si trova (tabella curata) ma
    `scheda` (RAM, storage, fotocamera — dal catalogo automatico di
    `specs.py`, che quelle marche non copre) resta vuota. Prima la pagina
    mostrava comunque «Specifiche hardware non disponibili... realme non
    ci sono» SUBITO SOTTO il processore appena mostrato — sembrava una
    contraddizione, non un buco di copertura parziale. Misurato cercando
    «realme c63» in produzione, insieme al bug di identità distinto
    corretto in `TestNomeAmbiguoNonReindirizzaAUnAltroTelefono`."""

    @classmethod
    def setUpClass(cls):
        _prepara()
        from core import extract, storage

        storage.upsert_update({
            "id": "oppo|realme-c63|rmx3939-rilevato",
            "device_key": extract.device_key("Oppo / Realme / OnePlus", "realme C63"),
            "brand": "Oppo / Realme / OnePlus", "device_model": "realme C63",
            "model_code": "RMX3939", "title": "realme C63 (RMX3939) riconosciuto",
            "build": "", "os_version": "", "android_version": None,
            "patch_level": "", "severity": "", "color": "", "severity_reason": "",
            "source": "official_lookup",
            "source_label": "Riconoscimento del codice modello (ricerca diretta)",
            "source_trust": "structured", "link": "", "published": None,
            "first_seen": "2026-08-11", "is_relevant": 1,
        })

        from fastapi.testclient import TestClient

        from core import scan
        from web.main import app

        cls._search_vera = scan.search_model
        scan.search_model = lambda q, senza_rete=False: {"items": [], "error": None}
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        from core import scan, specs

        scan.search_model = cls._search_vera
        specs.reset_cache()

    def setUp(self):
        from web.main import RICERCHE

        RICERCHE.svuota()

    def _chiave(self) -> str:
        from core import storage

        return next(d["device_key"] for d in storage.get_devices()
                    if "C63" in d["model"])

    def test_mostra_il_processore_curato(self):
        pagina = self.client.get("/dispositivo", params={"k": self._chiave()}).text
        self.assertIn("Tiger T612", pagina)

    def test_la_nota_non_contraddice_il_processore_appena_mostrato(self):
        pagina = self.client.get("/dispositivo", params={"k": self._chiave()}).text
        self.assertIn("Verificato su GSMchoice + Geekbench", pagina)
        self.assertNotIn("Specifiche hardware non disponibili per questo modello.",
                         pagina)


class TestSiVedeDaFuoriSeIlServizioEsternoEAttivo(unittest.TestCase):
    """Una configurazione che si verifica solo dall'interno non si verifica.

    Sapere se `TAC_API_KEY` è stata letta richiedeva di entrare in
    Diagnostica col login. Ma un errore di configurazione lì non si
    manifesta subito: il servizio esterno si interroga SOLO per i TAC che
    nessun database locale conosce, quindi possono passare settimane, e
    quando il buco si vede sembra una lacuna dei dati, non una chiave
    mancante.

    Peggio: la pagina di un IMEI sconosciuto era IDENTICA nei due casi
    opposti — servizio spento, e servizio acceso che risponde «non lo
    conosco». Il primo si risolve mettendo una chiave, il secondo no, e
    non c'era modo di distinguerli guardando il sito.

    Due strade, nessuna delle quali mostra la chiave: un SÌ/NO su
    `/health`, che è pubblica e non tocca l'archivio, e una riga sulla
    pagina quando il TAC resta sconosciuto.
    """

    @classmethod
    def setUpClass(cls):
        _prepara()
        from fastapi.testclient import TestClient

        from web.main import app

        cls.client = TestClient(app)

    def setUp(self):
        import os

        from core import imeicheck
        from web.main import RICERCHE

        RICERCHE.svuota()
        self._chiave = os.environ.get("TAC_API_KEY")
        self.addCleanup(self._rimetti)
        imeicheck.reset_cache()

    def _rimetti(self):
        import os

        from core import imeicheck

        if self._chiave is None:
            os.environ.pop("TAC_API_KEY", None)
        else:
            os.environ["TAC_API_KEY"] = self._chiave
        imeicheck.reset_cache()

    IMEI_IGNOTO = "998877660000006"

    def test_health_dichiara_il_servizio_senza_mostrare_la_chiave(self):
        import os

        os.environ["TAC_API_KEY"] = "una-chiave-che-non-deve-comparire"
        dati = self.client.get("/health").json()
        self.assertEqual(dati.get("tac_esterno"), "configurato")
        self.assertNotIn("una-chiave-che-non-deve-comparire",
                         self.client.get("/health").text,
                         "la chiave è finita nella risposta pubblica")

        os.environ.pop("TAC_API_KEY", None)
        self.assertEqual(self.client.get("/health").json().get("tac_esterno"),
                         "non configurato")

    def test_health_resta_leggera_e_compatibile(self):
        """La usa il servizio che tiene sveglio l'host: il campo nuovo si
        aggiunge, non sostituisce niente, e la rotta non tocca l'archivio."""
        dati = self.client.get("/health").json()
        self.assertTrue(dati.get("ok"))
        self.assertIn("app", dati)
        self.assertEqual(self.client.head("/health").status_code, 200)

    def test_la_pagina_dice_che_il_servizio_e_spento(self):
        import os

        os.environ.pop("TAC_API_KEY", None)
        pagina = self.client.get("/", params={"q": self.IMEI_IGNOTO}).text
        self.assertIn("TAC_API_KEY", pagina,
                      "la pagina non distingue «spento» da «non lo conosce»")

    def test_col_servizio_acceso_non_si_avvisa_di_niente(self):
        import os

        os.environ["TAC_API_KEY"] = "finta-per-il-test"
        pagina = self.client.get("/", params={"q": self.IMEI_IGNOTO}).text
        self.assertNotIn("TAC_API_KEY", pagina,
                         "avvisato di una configurazione che c'è già")


class TestIlServizioEsternoVieneInterrogatoDavvero(unittest.TestCase):
    """Un IMEI che i database locali non conoscono deve finire a HiCellTek.

    La ricerca in due tempi ha spostato quella chiamata dal primo
    caricamento al secondo, ed è la cosa giusta — nel primo non si può
    nemmeno avvisare che si sta aspettando, perché la pagina non è ancora
    partita. Ma sposta anche il rischio: se il secondo tempo non
    ripartisse, o ripartisse ancora in modalità locale, il servizio
    esterno non verrebbe interrogato MAI PIÙ e nessuno se ne accorgerebbe
    — la pagina direbbe semplicemente che il TAC non si conosce, come ha
    sempre fatto prima che il servizio esistesse. Un abbonamento pagato e
    mai usato non fa rumore.

    `tests/test_confronto_imei.py` collauda già i due tempi su
    `_esito_imei`, chiamandola con `solo_locale` scritto a mano. Qui si
    collauda l'ANELLO CHE STA IN MEZZO: che sia la rotta a passare
    `solo_locale=False` al secondo giro. È una riga sola
    (`solo_locale=_in_due_tempi(completo)` in `web/main.py`), non era
    coperta da nessuna parte, e cambiarla non farebbe fallire niente.
    """

    @classmethod
    def setUpClass(cls):
        _prepara()
        from fastapi.testclient import TestClient

        from web.main import app

        cls.client = TestClient(app)

    def setUp(self):
        import os

        from core import imeicheck
        from web.main import RICERCHE

        RICERCHE.svuota()
        self._online = imeicheck.cerca_tac_online_esito
        self._chiave = os.environ.get("TAC_API_KEY")
        os.environ["TAC_API_KEY"] = "finta-per-il-test"
        self.chiamate = {"n": 0}

        def finto(tac):
            self.chiamate["n"] += 1
            return ("trovato", ("ZTE", "Blade A75 5G"))

        imeicheck.cerca_tac_online_esito = finto
        # La risposta comprata viene messa da parte per non ricomprarla:
        # senza questa pulizia il secondo test troverebbe l'acquisto del
        # primo e non chiamerebbe nessuno.
        self.addCleanup(self._rimetti_a_posto)

    def _rimetti_a_posto(self):
        import os

        from core import imeicheck, storage

        imeicheck.cerca_tac_online_esito = self._online
        if self._chiave is None:
            os.environ.pop("TAC_API_KEY", None)
        else:
            os.environ["TAC_API_KEY"] = self._chiave
        # LA CHIAVE VERA E' `imei_tac_esterni`. Con il nome sbagliato
        # questa pulizia non puliva niente: la risposta comprata dal
        # primo test restava in archivio e i test successivi la
        # trovavano gia' pronta, credendo di aver interrogato il
        # servizio quando invece nessuno l'aveva chiamato.
        storage.set_meta("imei_tac_esterni", "{}")
        storage.set_meta("imei_tac_assenti", "{}")
        imeicheck.reset_cache()

    #: Un TAC che nessun database locale conosce.
    IMEI = "998877660000000"

    def test_il_primo_caricamento_non_paga_e_lo_dichiara(self):
        pagina = self.client.get("/", params={"q": self.IMEI})
        self.assertEqual(pagina.status_code, 200)
        self.assertEqual(self.chiamate["n"], 0,
                         "il primo tempo ha interrogato il servizio esterno")
        # `data-ricarica="1"` è il segnale preciso: il template lo scrive
        # solo quando `imei.cerco_fuori` è vero, cioè quando il secondo
        # tempo uscirà davvero. La sola classe `firmware-in-arrivo`
        # comparirebbe anche nel foglio di stile e nello script.
        self.assertIn('data-ricarica="1"', pagina.text,
                      "la pagina non ha chiesto il secondo tempo: "
                      "il servizio esterno non verrebbe mai interrogato")

    def test_il_secondo_caricamento_interroga_e_mostra_la_risposta(self):
        self.client.get("/", params={"q": self.IMEI})
        pagina = self.client.get("/", params={"q": self.IMEI, "completo": 1})
        self.assertEqual(pagina.status_code, 200)
        self.assertEqual(self.chiamate["n"], 1,
                         "il secondo tempo non ha interrogato HiCellTek")
        self.assertIn("Blade A75", pagina.text,
                      "la risposta comprata non è arrivata sulla pagina")

    def test_senza_chiave_non_si_promette_un_secondo_tempo(self):
        """Un avviso per un'attesa che non ci sarà è una bugia."""
        import os

        os.environ.pop("TAC_API_KEY", None)
        pagina = self.client.get("/", params={"q": self.IMEI})
        self.assertEqual(self.chiamate["n"], 0)
        self.assertNotIn('data-ricarica="1"', pagina.text)

    def test_quando_fuori_non_lo_sanno_il_frammento_ferma_la_ricarica(self):
        """La rotellina che non si fermava mai.

        Segnalato dall'utente il 26/08/2026 (TAC `35286149`). Il secondo
        tempo ricarica la pagina quando il modello arriva da fuori; se da
        fuori non arriva niente, la pagina ricaricata e' identica a
        quella di partenza — stessa rotellina, stessa chiamata, stessa
        ricarica — e ogni giro spende un'interrogazione del piano
        gratuito. Il marcatore nel frammento e' cio' che rompe il ciclo.
        """
        from core import imeicheck

        def nessuno(tac):
            self.chiamate["n"] += 1
            return ("assente", None)

        imeicheck.cerca_tac_online_esito = nessuno

        frammento = self.client.get("/ricerca/firmware", params={"q": self.IMEI})
        self.assertEqual(frammento.status_code, 200)
        self.assertIn('data-identita="ignota"', frammento.text,
                      "il frammento non dice al browser di non ricaricare")
        self.assertIn("99887766", frammento.text,
                      "il frammento non dice nemmeno di che TAC si parla")
        # Vale anche per la richiesta che il browser fa davvero dal
        # 05/10/2026 (`pagina=1`, il risultato intero al posto del solo
        # riquadro): quando non c'è un telefono non c'è un risultato da
        # ridisegnare, e la risposta deve restare QUESTO messaggio. Se
        # diventasse una pagina di risultato lo script la metterebbe al
        # posto di tutto, marcatore compreso, e il freno sparirebbe.
        intero = self.client.get("/ricerca/firmware",
                                 params={"q": self.IMEI, "pagina": 1})
        self.assertIn('data-identita="ignota"', intero.text)
        self.assertNotIn('id="risultato-ricerca"', intero.text)

        # E la pagina ricaricata a mano non ripropone l'attesa.
        pagina = self.client.get("/", params={"q": self.IMEI})
        self.assertNotIn('data-ricarica="1"', pagina.text,
                         "la pagina promette di nuovo un'attesa gia' conclusa")
        self.assertEqual(self.chiamate["n"], 1,
                         "il «non lo conosco» e' stato ricomprato")


class TestSchedaDispositivo(_Sito):
    def _chiave(self) -> str:
        from core import storage

        return next(d["device_key"] for d in storage.get_devices()
                    if "A07" in d["model"])

    def test_la_scheda_mostra_hardware_e_ram(self):
        pagina = self.client.get("/dispositivo", params={"k": self._chiave()}).text
        for atteso in ("Helio G99", "4 / 6 / 8 GB", "5000 mAh", "Batteria"):
            with self.subTest(atteso=atteso):
                self.assertIn(atteso, pagina)

    def test_la_chiave_con_le_barre_non_fa_404(self):
        """Le chiavi hanno dentro barre e barre verticali
        (`vivo / iqoo / motorola|v29`). In un segmento di percorso la
        barra è un separatore e l'indirizzo non corrisponderebbe mai."""
        from core import storage

        from core import extract

        chiave = extract.device_key("Vivo / iQOO / Motorola", "vivo V29")
        self.assertIn("|", chiave)
        risposta = self.client.get("/dispositivo", params={"k": chiave},
                                   follow_redirects=False)
        # Non è in archivio, quindi rimanda all'elenco: quello che conta è
        # che l'indirizzo venga instradato invece di dare 404.
        self.assertEqual(risposta.status_code, 303)

    def test_chiave_inesistente_riporta_all_elenco(self):
        risposta = self.client.get("/dispositivo", params={"k": "non|esiste"},
                                   follow_redirects=False)
        self.assertEqual(risposta.status_code, 303)


class TestRicercaRicordata(_SitoConLogin):
    """DODICI SECONDI, E NESSUNA MEMORIA FRA DUE RICERCHE UGUALI.

    Misurato sul sito vero il 2026-08-10: `GET /?q=SM-S928B` impiegava
    12,84 s, e ripeterlo ne impiegava altri dodici — undici richieste di
    rete rifatte identiche. Chi non vede una risposta ricarica la pagina,
    quindi il caso «stessa domanda due volte» non è raro: è il più comune.

    Una cache qui è onesta perché le fonti pubblicano un firmware al
    massimo una volta al giorno e la scansione gira una volta all'ora:
    quindici minuti non nascondono niente che possa essere cambiato.
    """

    def test_la_seconda_ricerca_non_interroga_di_nuovo_le_fonti(self):
        chiamate = []

        def conta(q):
            chiamate.append(q)
            return {"items": [], "error": None}

        type(self).RISPOSTA_RICERCA = staticmethod(conta)
        try:
            self.client.get("/", params={"q": "SM-A075F"})
            self.client.get("/", params={"q": "SM-A075F"})
            self.assertEqual(len(chiamate), 1,
                             "la seconda ricerca ha ripagato la rete")
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_spazi_e_maiuscole_sono_la_stessa_domanda(self):
        chiamate = []

        def conta(q):
            chiamate.append(q)
            return {"items": [], "error": None}

        type(self).RISPOSTA_RICERCA = staticmethod(conta)
        try:
            self.client.get("/", params={"q": "SM-A075F"})
            self.client.get("/", params={"q": "  sm-a075f "})
            self.assertEqual(len(chiamate), 1)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_ricerche_diverse_restano_diverse(self):
        """Una cache che risponde alla domanda sbagliata è molto peggio
        di una cache che non c'è."""
        viste = []
        type(self).RISPOSTA_RICERCA = staticmethod(
            lambda q: (viste.append(q), {"items": [], "error": None})[1])
        try:
            self.client.get("/", params={"q": "SM-A075F"})
            self.client.get("/", params={"q": "SM-S928B"})
            self.assertEqual(viste, ["SM-A075F", "SM-S928B"])
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_salvare_un_tac_a_mano_cancella_la_memoria(self):
        """Hai appena corretto il modello di quel TAC: se la ricerca
        rispondesse dalla cache ti restituirebbe la risposta sbagliata
        che eri venuto a correggere, e sembrerebbe che il salvataggio non
        abbia funzionato."""
        from web.main import RICERCHE

        RICERCHE.scrivi("qualcosa", {"query": "qualcosa"})
        self.client.post("/tac/salva",
                         data={"tac": "35135531", "marca": "Samsung",
                               "modello": "Galaxy A54 5G", "imei": ""},
                         follow_redirects=False)
        self.assertIsNone(RICERCHE.leggi("qualcosa"))


class TestRigheCostruiteSoloSeSiVedono(_Sito):
    """Si costruivano 1536 righe per mostrarne 200.

    Il taglio stava nel template (`righe[:200]`), cioè DOPO che ogni riga
    aveva già risolto il proprio processore — la parte cara. Misurato su
    questo archivio: 50 ms per tutte contro 5 ms per quelle che si
    vedono, su una macchina molto più veloce di quella che serve il sito.
    """

    def test_si_presentano_solo_le_righe_in_pagina(self):
        from web import main as M
        from web import presenters as P

        quante = []
        vera = P.riga_dispositivo

        def conta(device, in_parco=False):
            quante.append(device)
            return vera(device, in_parco)

        P.riga_dispositivo = conta
        try:
            self.client.get("/dispositivi")
        finally:
            P.riga_dispositivo = vera
        self.assertLessEqual(len(quante), M.IN_PAGINA)

    def test_il_totale_resta_quello_vero(self):
        """Impaginare non deve far sparire il conteggio: chi guarda deve
        sapere che sotto le duecento righe ce ne sono altre."""
        from core import storage

        quanti = len(storage.get_devices())
        pagina = self.client.get("/dispositivi").text
        if quanti > 200:
            self.assertIn(str(quanti), pagina)


class TestRicerca(_Sito):
    def test_un_nome_nudo_vivo_conserva_il_brand(self):
        from web import main as M

        self.assertEqual(
            M._modello_con_marca("Vivo / iQOO / Motorola", "V60", "Z2356"),
            "vivo V60",
        )

    def test_marca_davanti_al_codice(self):
        """Dal banco di prova del 26/09/2026: con la marca davanti un codice
        esatto rispondeva «nessun firmware»."""
        from web import main as M

        self.assertEqual(M._codice_senza_marca("Samsung SM-S921B"), "SM-S921B")
        self.assertEqual(M._codice_senza_marca("oppo cph2789"), "CPH2789")
        self.assertEqual(M._codice_senza_marca("1+ CPH2707"), "CPH2707")
        self.assertEqual(M._codice_senza_marca("Honor ABR-NX1"), "ABR-NX1")
        # Un codice di un'altra marca non la sostituisce: «X200» è un
        # tablet Samsung, «vivo X200» è un telefono vivo.
        self.assertEqual(M._codice_senza_marca("vivo X200"), "vivo X200")
        # Un nome commerciale non si tocca.
        self.assertEqual(M._codice_senza_marca("Samsung Galaxy S24"), "Samsung Galaxy S24")
        self.assertEqual(M._codice_senza_marca("realme Note 50"), "realme Note 50")

    def test_solo_la_marca(self):
        """«realme» da solo rispondeva «OPPO A6s» (banco di prova 26/09/2026)."""
        from web import main as M

        self.assertIsNone(M._esito_solo_marca("realme C63"))
        esito = M._esito_solo_marca("realme")
        self.assertFalse(esito["trovato"])
        self.assertIn("è una marca", esito["nota_fonte"])
        self.assertIsInstance(esito["forse"], list)

    def test_non_trovato_dura_di_piu(self):
        from web.cache import CacheATempo

        cache = CacheATempo(0.01)
        cache.scrivi("breve", {"x": 1})
        cache.scrivi("lunga", {"x": 2}, durata=60)
        import time
        time.sleep(0.05)
        self.assertIsNone(cache.leggi("breve"))
        self.assertEqual(cache.leggi("lunga"), {"x": 2})

    def test_nomi_cinesi_in_forma_internazionale(self):
        """Dal banco di prova: «荣耀 X70i», «realme 真我 GT8 Pro»."""
        from core import modelcodes
        from web import main as M

        self.assertEqual(modelcodes.latinizza("荣耀 X70i"), "HONOR X70i")
        self.assertEqual(modelcodes.latinizza("realme 真我 GT8 Pro"), "realme GT8 Pro")
        self.assertEqual(modelcodes.latinizza("荣耀畅玩 60m"), "HONOR Play 60m")
        self.assertEqual(modelcodes.latinizza("Galaxy S24"), "Galaxy S24")
        self.assertEqual(M._modello_con_marca("Huawei / Honor", "荣耀 Magic8"), "HONOR Magic8")

    def test_etichetta_di_gruppo_e_marca_ripetuta(self):
        """Dal banco di prova del 26/09/2026: «Altri brand (Nothing, …) CMF
        Phone 1» e «Google Pixel Pixel 9 Pro»."""
        from core import config as C
        from web import main as M

        self.assertEqual(M._modello_con_marca(C.OTHER, "CMF Phone 1"), "CMF Phone 1")
        self.assertEqual(M._modello_con_marca(C.OTHER, "Phone (3a)"), "Phone (3a)")
        self.assertEqual(M._modello_con_marca(C.PIXEL, "Pixel 9 Pro"), "Google Pixel 9 Pro")
        self.assertEqual(M._modello_con_marca("Samsung", "Galaxy S24"), "Samsung Galaxy S24")

    def test_un_modello_trovato_mostra_la_scheda(self):
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Endpoint FOTA ufficiale",
            "brand": "Samsung", "device_model": "Galaxy A07",
            "model_code": "SM-A075F", "build": "A075FXXS1AYG1",
            "os_version": "Android 16", "android_version": "16",
            "patch_level": "2026-06-01", "published": "2026-06-20",
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "SM-A075F"}).text
            self.assertIn("Galaxy A07", pagina)
            self.assertIn("A075FXXS1AYG1", pagina)
            self.assertIn("Helio G99", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_un_modello_non_trovato_lo_dice_e_propone(self):
        """E NON mostra una scheda di soli trattini: sotto un «nessun
        firmware trovato» non aggiunge niente e fa sembrare guasto quello
        che è un modello inesistente."""
        pagina = self.client.get("/", params={"q": "SMA075F"}).text
        self.assertIn("Nessun firmware", pagina)
        # Il livello gratuito deve aver corretto il codice senza trattino.
        self.assertIn("SM-A075F", pagina)

    def test_i_nomi_gemelli_del_codice_si_vedono_in_pagina(self):
        """Un codice con più di un nome commerciale vero (misurato:
        `RMX3933` = C61/Note 60/Note 60s/NARZO N61) deve mostrarli in
        pagina, non solo quello scelto — vedi `_nomi_gemelli` in
        `web/main.py`."""
        from core import modelcodes

        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Riconoscimento del codice modello",
            "brand": "Oppo / Realme / OnePlus", "device_model": "Test Alpha",
            "model_code": None, "title": "Test Alpha (ZZ5555)", "severity": "",
            "color": "#00CC66", "size_info": "Codice modello riconosciuto (ZZ5555)",
            "os_version": "", "android_version": None,
        }], "error": None})
        if modelcodes._memory_cache is None:
            modelcodes._memory_cache = {}
        modelcodes._memory_cache["ZZ5555"] = ["Test Alpha", "Test Beta"]
        try:
            pagina = self.client.get("/", params={"q": "realme ZZ5555"}).text
            self.assertIn("noto anche come", pagina)
            self.assertIn("Test Beta", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})
            modelcodes._memory_cache.pop("ZZ5555", None)

    def test_riconosciuto_ma_senza_firmware_non_dice_trovato(self):
        """Alcune fonti confermano che il modello esiste ma non pubblicano
        la versione. Dire «trovato» lì fa credere di avere una risposta
        che non c'è."""
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "curated_lookup", "source_label": "Tabella curata",
            "brand": "Samsung", "device_model": "Galaxy A07",
            "model_code": "SM-A075F", "title": "", "severity": "",
            "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "SM-A075F"}).text
            self.assertIn("nessuna fonte ne pubblica la versione", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_il_risultato_propone_il_confronto(self):
        """L'ingresso alla pagina di confronto (vedi `TestConfronto` sotto):
        un clic dal risultato di una ricerca, col primo modello già
        scritto."""
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Endpoint FOTA ufficiale",
            "brand": "Samsung", "device_model": "Galaxy A07",
            "model_code": "SM-A075F", "build": "A075FXXS1AYG1",
            "os_version": "Android 16", "android_version": "16",
            "patch_level": "2026-06-01", "published": "2026-06-20",
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "SM-A075F"}).text
            self.assertIn("/confronto?a=SM-A075F", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})


    def test_versione_di_fabbrica_resta_visibile_e_dichiarata(self):
        """La UI deve mostrare Android anche senza promettere un OTA corrente."""
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Catalogo AER",
            "firmware_kind": "factory",
            "brand": "Oppo / Realme / OnePlus", "device_model": "C63",
            "model_code": "RMX3939", "android_version": 14,
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "RMX3939"}).text
            self.assertIn("<h2>realme C63</h2>", pagina)
            self.assertIn("Versione Android verificata: Android 14 (di lancio/supporto)", pagina)
            self.assertNotIn("nessuna fonte ne pubblica la versione", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_ios_non_viene_chiamato_android(self):
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Apple IPSW",
            "brand": "Apple", "device_model": "iPhone 16e",
            "model_code": "iPhone17,5", "build": "23G71",
            "os_version": "iOS 26.6", "title": "", "severity": "",
            "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "iPhone 16e"}).text
            self.assertIn("Ultima versione verificata: iOS 26.6", pagina)
            self.assertNotIn("Ultimo Android verificato: iOS", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_build_sola_dichiara_android_e_data_non_verificati(self):
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Archivio firmware",
            "brand": "Oppo / Realme / OnePlus", "device_model": "A74",
            "model_code": "CPH2219", "build": "C.42",
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "oppo a74"}).text
            self.assertIn("Versione Android della build: non verificata", pagina)
            self.assertIn("data di rilascio non verificata", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_la_fonte_del_firmware_e_apribile_senza_ai(self):
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Endpoint FOTA ufficiale",
            "brand": "Samsung", "device_model": "Galaxy A07",
            "model_code": "SM-A075F", "build": "A075FXXS1AYG1",
            "os_version": "Android 16", "android_version": "16",
            "link": "https://example.test/fota/a075f", "title": "",
            "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "SM-A075F"}).text
            self.assertIn("Apri la fonte del firmware", pagina)
            self.assertIn("https://example.test/fota/a075f", pagina)
            self.assertNotIn("Verifica con AI una fonte", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_il_risultato_puo_entrare_direttamente_nel_parco(self):
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Endpoint FOTA ufficiale",
            "brand": "Samsung", "device_model": "Galaxy A07",
            "model_code": "SM-A075F", "build": "A075FXXS1AYG1",
            "os_version": "Android 16", "android_version": "16",
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "SM-A075F"}).text
            self.assertIn("Aggiungi al parco di test", pagina)
            self.assertIn('name="ritorno"', pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_supporto_ufficiale_senza_build_non_lascia_una_scheda_vuota(self):
        """La policy di sicurezza è utile, ma non deve sembrare un OTA.

        Vale per qualunque fonte ``support`` senza major/build: HONOR usa
        proprio questa forma perché il suo bollettino pubblico dichiara la
        cadenza ma non il numero dell'aggiornamento installabile.
        """
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup",
            "source_label": "Bollettino HONOR — cadenza trimestrale; il produttore non pubblica una build OTA per modello",
            "firmware_kind": "support", "brand": "Huawei / Honor",
            "device_model": "HONOR Magic7 Lite", "model_code": "BRP-NX1M",
            "size_info": "cadenza trimestrale; il produttore non pubblica una build OTA per modello",
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "BRP-NX1M"}).text
            self.assertIn("Supporto ufficiale: Bollettino HONOR — cadenza trimestrale", pagina)
            self.assertNotIn("nessuna fonte ne pubblica la versione", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_riconoscimento_del_codice_non_si_spaccia_per_supporto(self):
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup",
            "source_label": "Riconoscimento del codice modello (ricerca diretta)",
            "firmware_kind": "support", "brand": "Motorola",
            "device_model": "Moto G05", "model_code": "XT2523-3",
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get("/", params={"q": "MOTO G05"}).text
            self.assertIn("nessuna fonte ne pubblica la versione", pagina)
            self.assertNotIn("Supporto ufficiale: Riconoscimento del codice", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})


class TestSoccorsoAI(_Sito):
    """L'AI entra da sola quando la ricerca normale non porta una versione.

    E' la sostanza della richiesta dell'utente: non un tasto da premere
    dopo essersi accorti del fallimento, ma un soccorso che parte proprio
    nel caso in cui il sito altrimenti non risponde. Costa una chiamata al
    modello e una seconda ricerca, e le paga solo chi non aveva niente.
    """

    def test_una_ricerca_riuscita_non_chiama_lai(self):
        """Chi ha gia' una versione non deve pagare ne' l'attesa ne' la
        chiamata al modello."""
        from web import main

        chiamate = []
        vero = main._soccorso_ai
        main._soccorso_ai = lambda q: chiamate.append(q)
        try:
            forte = {"trovato": True, "senza_firmware": False}
            self.assertFalse(main._ricerca_debole(forte))
        finally:
            main._soccorso_ai = vero
        self.assertEqual(chiamate, [])

    def test_le_due_forme_di_fallimento_contano_come_deboli(self):
        from web import main

        self.assertTrue(main._ricerca_debole({"trovato": False, "senza_firmware": False}))
        self.assertTrue(main._ricerca_debole({"trovato": True, "senza_firmware": True}))

    def test_senza_chiave_il_soccorso_non_parte(self):
        from web import main

        self.assertIsNone(main._soccorso_ai("qualcosa di illeggibile"))

    def test_ai_non_sostituisce_un_modello_riconosciuto_senza_firmware(self):
        from unittest.mock import patch
        from web import main

        originale = {"trovato": True, "senza_firmware": True,
                     "nome": "Motorola Moto G(30)"}
        altro = {"trovato": True, "senza_firmware": False,
                 "nome": "Motorola Edge 50 Neo"}
        main.RICERCHE.svuota()
        with patch.object(main, "_cerca_davvero", return_value=originale), \
             patch.object(main, "_soccorso_ai", return_value=altro):
            self.assertEqual(main._esito_ricerca("MOTO G(30)")["nome"],
                             originale["nome"])
        main.RICERCHE.svuota()
        stesso = dict(altro, nome="Motorola Moto G30")
        with patch.object(main, "_cerca_davvero", return_value=originale), \
             patch.object(main, "_soccorso_ai", return_value=stesso):
            self.assertFalse(main._esito_ricerca("MOTO G(30)")["senza_firmware"])
        main.RICERCHE.svuota()

    def test_uninterpretazione_che_non_migliora_viene_scartata(self):
        """Se l'AI porta a un altro buco, resta la risposta onesta sulla
        domanda originale invece di una domanda diversa e altrettanto
        vuota."""
        from core import aiquery
        from web import main

        finta = aiquery.Interpretazione(proposte=("modello inesistente zzz",),
                                        motivo="prova")
        veri = (aiquery.disponibile, aiquery.interpreta, main._cerca_davvero)
        aiquery.disponibile = lambda: True
        aiquery.interpreta = lambda q, candidati=None: finta
        main._cerca_davvero = lambda q: {"trovato": False, "senza_firmware": False}
        try:
            self.assertIsNone(main._soccorso_ai("xyz"))
        finally:
            aiquery.disponibile, aiquery.interpreta, main._cerca_davvero = veri

    def test_uninterpretazione_migliore_viene_tenuta_e_dichiarata(self):
        from core import aiquery
        from web import main

        finta = aiquery.Interpretazione(proposte=("Galaxy S24 Ultra",),
                                        motivo="sembra un Samsung")
        veri = (aiquery.disponibile, aiquery.interpreta, main._cerca_davvero)
        aiquery.disponibile = lambda: True
        aiquery.interpreta = lambda q, candidati=None: finta
        main._cerca_davvero = lambda q: {"trovato": True, "senza_firmware": False}
        try:
            esito = main._soccorso_ai("quel samsung nero")
        finally:
            aiquery.disponibile, aiquery.interpreta, main._cerca_davvero = veri

        self.assertIsNotNone(esito)
        # Va DETTO: la pagina risponderebbe a una domanda che chi guarda
        # non ricorda di aver fatto.
        self.assertEqual(esito["ai_da"], "quel samsung nero")
        self.assertEqual(esito["ai_a"], "Galaxy S24 Ultra")
        self.assertEqual(esito["ai_perche"], "sembra un Samsung")


class TestCodiceSconosciutoNonCambiaTelefono(_Sito):
    """Segnalato dall'utente il 15/10/2026: cercando «SM-A575G» la pagina
    diceva «Hai scritto SM-A575G, ho cercato SM-A057G» e mostrava il
    Galaxy A05s, mentre l'IMEI dello stesso telefono trovava modello e
    scheda tecnica. Il codice non era sbagliato: era solo assente dai
    cataloghi, e il soccorso AI lo scambiava con il codice più somigliante
    che avesse un firmware. Difetto di QUALUNQUE codice vero sconosciuto
    ai cataloghi, non di quello solo."""

    def _con_ai(self, proposte, cerca):
        from unittest.mock import patch
        from core import aiquery
        from web import main

        finta = aiquery.Interpretazione(proposte=tuple(proposte), motivo="refuso")
        return (patch.object(aiquery, "disponibile", return_value=True),
                patch.object(aiquery, "interpreta", return_value=finta),
                patch.object(main, "_cerca_davvero", side_effect=cerca))

    def test_lai_non_sostituisce_un_codice_con_un_altro_telefono(self):
        from web import main

        def cerca(q, senza_rete=False):
            return {"trovato": True, "senza_firmware": False,
                    "nome": "Samsung Galaxy A05s", "codice": "SM-A057G"}

        scartate = []
        a, b, c = self._con_ai(["SM-A057G"], cerca)
        with a, b, c as finto:
            self.assertIsNone(main._soccorso_ai("SM-A575G", scartate))
        # Scartato prima di pagarne la ricerca.
        finto.assert_not_called()
        self.assertEqual(scartate, ["SM-A057G"])

    def test_neanche_quando_lai_propone_il_nome_dellaltro_telefono(self):
        from web import main

        def cerca(q, senza_rete=False):
            return {"trovato": True, "senza_firmware": False,
                    "nome": "Samsung Galaxy A05s", "codice": "SM-A057G"}

        a, b, c = self._con_ai(["Galaxy A05s"], cerca)
        with a, b, c:
            self.assertIsNone(main._soccorso_ai("a575g"))

    def test_unaltra_variante_di_mercato_dello_stesso_telefono_resta_ammessa(self):
        from web import main

        def cerca(q, senza_rete=False):
            return {"trovato": True, "senza_firmware": False,
                    "nome": "Samsung Galaxy A57", "codice": "SM-A575F"}

        a, b, c = self._con_ai(["SM-A575F"], cerca)
        with a, b, c:
            esito = main._soccorso_ai("SM-A575G")
        self.assertIsNotNone(esito)
        self.assertEqual(esito["ai_a"], "SM-A575F")

    def test_le_frasi_restano_libere(self):
        """Il vincolo vale per i codici: «quel samsung nero» resta il caso
        per cui il soccorso esiste."""
        from web import main

        def cerca(q, senza_rete=False):
            return {"trovato": True, "senza_firmware": False,
                    "nome": "Samsung Galaxy A05s", "codice": "SM-A057G"}

        a, b, c = self._con_ai(["Galaxy A05s"], cerca)
        with a, b, c:
            self.assertIsNotNone(main._soccorso_ai("quel samsung nero"))

    def test_la_proposta_scartata_diventa_un_forse_cercavi(self):
        from unittest.mock import patch
        from web import main

        vuoto = {"trovato": False, "senza_firmware": False, "nome": "SM-A575G",
                 "scheda": {"trovata": False}, "forse": []}
        main.RICERCHE.svuota()
        with patch.object(main, "_cerca_davvero", return_value=vuoto), \
             patch.object(main, "_esito_dal_tac", return_value=None), \
             patch.object(main, "_soccorso_ai",
                          side_effect=lambda q, scartate: scartate.append("SM-A057G")):
            esito = main._esito_ricerca("SM-A575G")
        main.RICERCHE.svuota()
        self.assertFalse(esito["trovato"])
        self.assertNotEqual(esito.get("ai_da"), "SM-A575G")
        self.assertIn("SM-A057G", esito["forse"])

    def test_il_codice_trova_il_telefono_dai_database_tac_come_limei(self):
        """La ricerca per codice prende la stessa strada di quella per IMEI:
        dalle righe TAC che dichiarano il codice al nome commerciale."""
        from unittest.mock import patch
        from core import imeicheck
        from web import main

        def cerca(q, senza_rete=False):
            if q == "SM-A575G":
                return {"trovato": False, "senza_firmware": False, "nome": q,
                        "codice": "", "scheda": {"trovata": False}, "forse": []}
            # Il nome è condiviso: la fonte risponde con la build di un
            # ALTRO codice, che non deve finire sotto SM-A575G.
            return {"trovato": True, "senza_firmware": False, "nome": "Galaxy A07",
                    "codice": "SM-A075F", "riga": "Ultimo Android verificato: Android 16",
                    "fonte": "Endpoint FOTA ufficiale", "tipo_versione": "current",
                    "scheda": {"trovata": False}, "forse": []}

        main.RICERCHE.svuota()
        with patch.object(main, "_cerca_davvero", side_effect=cerca), \
             patch.object(imeicheck, "identita_per_codice",
                          return_value=("SAMSUNG", "SAMSUNG GALAXY A07, Samsung SM-A575G")), \
             patch.object(main, "_soccorso_ai", return_value=None):
            esito = main._esito_ricerca("SM-A575G")
        main.RICERCHE.svuota()
        self.assertTrue(esito["trovato"])
        self.assertIn("Galaxy A07", esito["nome"])
        self.assertEqual(esito["codice"], "SM-A575G")
        self.assertNotIn("Ultimo Android verificato", esito.get("riga") or "")

    def test_identita_per_codice_vuole_il_codice_esatto(self):
        from unittest.mock import patch
        from core import imeicheck

        righe = {"35000001": ("SAMSUNG", "SAMSUNG GALAXY A57, Samsung SM-A575GN"),
                 "35000002": ("SAMSUNG", "SAMSUNG GALAXY A57, Samsung SM-A575G/DS")}
        with patch.object(imeicheck, "tac_inseriti", return_value=righe), \
             patch.object(imeicheck, "_indice_curato", return_value={}), \
             patch.object(imeicheck, "tac_esterni", return_value={}):
            self.assertEqual(imeicheck.identita_per_codice("SM-A575G"), righe["35000002"])
            self.assertIsNone(imeicheck.identita_per_codice("SM-A057G"))


class TestConfrontoConImei(_Sito):
    """Segnalato dall'utente: «quando cerco un dispositivo e poi faccio il
    confronto, la barra di ricerca del confronto non permette la ricerca
    tramite IMEI».

    Il riconoscimento viveva solo dentro la rotta della ricerca, non
    dentro `_esito_ricerca` che il confronto condivide: quindici cifre
    arrivavano al confronto come se fossero il nome di un modello. Ed e'
    il caso d'uso piu' naturale di quella pagina — due telefoni veri in
    mano, due IMEI da confrontare.
    """

    def test_un_imei_diventa_il_modello_prima_di_cercare(self):
        from web.main import _modello_da_imei

        testo, imei = _modello_da_imei("867051060315467")
        self.assertEqual(imei, "867051060315467")
        self.assertNotEqual(testo, "867051060315467",
                            "l'IMEI doveva essere ridotto a un nome di modello")
        self.assertTrue(testo)

    def test_un_nome_normale_non_viene_toccato(self):
        from web.main import _modello_da_imei

        self.assertEqual(_modello_da_imei("realme C63"), ("realme C63", ""))
        self.assertEqual(_modello_da_imei("SM-S928B"), ("SM-S928B", ""))

    def test_la_pagina_dice_quale_imei_e_diventato_quale_modello(self):
        risposta = self.client.get("/confronto?a=867051060315467&b=realme+C63")
        self.assertEqual(risposta.status_code, 200)
        # Sostituire il testo scritto senza dirlo sembrerebbe che il numero
        # sia sparito da solo.
        self.assertIn("867051060315467", risposta.text)


class TestConfronto(_Sito):
    """La pagina che mette due modelli fianco a fianco.

    Nasce dal bug «RMX3939 rispondeva coi dati di RMX3930» (vedi
    FONTI.md): la domanda che quel bug ha reso concreta — due nomi vicini
    sono lo stesso telefono, o due telefoni diversi? — qui la si dà in
    mano a chi guarda invece di lasciarla indovinare al sistema.
    """

    def test_senza_i_due_modelli_mostra_linvito_non_la_tabella(self):
        pagina = self.client.get("/confronto").text
        self.assertIn("Scrivi un nome o un codice", pagina)
        self.assertNotIn('class="tabella minuta tabella-confronto"', pagina)

    def test_un_solo_modello_scritto_mostra_ancora_linvito(self):
        """Metà del confronto non è un confronto: manca l'altro termine di
        paragone, non solo il suo dato."""
        pagina = self.client.get("/confronto", params={"a": "SM-A075F"}).text
        self.assertIn("Scrivi un nome o un codice", pagina)

    def test_due_modelli_diversi_mostrano_nomi_e_differenze_vere(self):
        """Galaxy A07 (Helio G99, dalla fixture specs) contro Galaxy S24
        (Exynos 2400, dalla tabella curata) — una differenza di CPU vera,
        non simulata, esattamente come la vedrebbe chi fa QA."""
        risposte = {
            "SM-A075F": {"items": [{
                "source": "official_lookup", "source_label": "Endpoint FOTA ufficiale",
                "brand": "Samsung", "device_model": "Galaxy A07",
                "model_code": "SM-A075F", "build": "A075FXXS1AYG1",
                "os_version": "Android 16", "android_version": "16",
                "patch_level": "2026-06-01", "published": "2026-06-20",
                "title": "", "severity": "", "color": "#00CC66",
            }], "error": None},
            "SM-S921B": {"items": [{
                "source": "official_lookup", "source_label": "Endpoint FOTA ufficiale",
                "brand": "Samsung", "device_model": "Galaxy S24",
                "model_code": "SM-S921B", "build": "S921BXXU5CYA1",
                "os_version": "Android 16", "android_version": "16",
                "patch_level": "2026-05-01", "published": "2026-05-10",
                "title": "", "severity": "", "color": "#00CC66",
            }], "error": None},
        }
        type(self).RISPOSTA_RICERCA = staticmethod(
            lambda q: risposte.get(q, {"items": [], "error": None}))
        try:
            pagina = self.client.get(
                "/confronto", params={"a": "SM-A075F", "b": "SM-S921B"}).text
            self.assertIn("Galaxy A07", pagina)
            self.assertIn("Galaxy S24", pagina)
            self.assertIn("Helio G99", pagina)
            self.assertIn("Exynos 2400", pagina)
            # La riga del processore deve essere segnata come diversa.
            self.assertIn('<tr class="diversi">', pagina)
            self.assertNotIn("risolvono allo stesso identico modello", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_lo_stesso_modello_scritto_due_volte_lo_dichiara(self):
        """Non un confronto fra due telefoni: lo stesso, chiesto due volte
        — deve dirlo, non lasciarlo capire da una tabella tutta uguale."""
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Endpoint FOTA ufficiale",
            "brand": "Samsung", "device_model": "Galaxy A07",
            "model_code": "SM-A075F", "build": "A075FXXS1AYG1",
            "os_version": "Android 16", "android_version": "16",
            "patch_level": "2026-06-01", "published": "2026-06-20",
            "title": "", "severity": "", "color": "#00CC66",
        }], "error": None})
        try:
            pagina = self.client.get(
                "/confronto", params={"a": "SM-A075F", "b": "sm-a075f"}).text
            self.assertIn("risolvono allo stesso identico modello", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})


class TestCorrezioneNomeModello(_SitoConLogin):
    """Il nome commerciale scelto a mano per un codice — vedi il
    commento in `web.main._cerca_davvero` per il bug reale che l'ha
    motivato: un codice con più nomi veri (misurato su `RMX3933`: C61,
    Note 60, Note 60s, NARZO N61) mostra un nome scelto in automatico
    (il più corto) che può non essere quello di chi ha il telefono in
    mano. Qui si verifica che la correzione si salvi e valga per ogni
    ricerca futura di quel codice, con qualsiasi dei suoi nomi.

    `ZZ5555` è un codice di prova, non uno vero (stessa convenzione di
    `test_i_nomi_gemelli_del_codice_si_vedono_in_pagina`): iniettato in
    `modelcodes._memory_cache` invece di dipendere dal dataset scaricato,
    così il test resta deterministico.
    """

    def setUp(self):
        super().setUp()
        from core import modelcodes

        from web.main import RICERCHE

        RICERCHE.svuota()
        if modelcodes._memory_cache is None:
            modelcodes._memory_cache = {}
        modelcodes._memory_cache["ZZ5555"] = ["Test Alpha", "Test Beta"]
        # `codes_for_name` (usata da `_codici_del_risultato`, che decide su
        # quale codice si appoggia la correzione) tiene un indice inverso
        # costruito UNA VOLTA SOLA da `_memory_cache` e mai più aggiornato
        # (vedi il suo docstring): senza invalidarlo qui, il test userebbe
        # un indice costruito da un giro precedente, senza «ZZ5555» dentro.
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Riconoscimento del codice modello",
            "brand": "Oppo / Realme / OnePlus", "device_model": "Test Alpha",
            "model_code": "ZZ5555", "title": "Test Alpha (ZZ5555)", "severity": "",
            "color": "#00CC66", "os_version": "", "android_version": None,
        }], "error": None})

    def tearDown(self):
        from core import modelcodes, storage

        from web.main import RICERCHE

        type(self).RISPOSTA_RICERCA = staticmethod(
            lambda q: {"items": [], "error": None})
        modelcodes._memory_cache.pop("ZZ5555", None)
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        storage.set_nome_modello("ZZ5555", "")
        RICERCHE.svuota()

    def test_senza_correzione_mostra_il_nome_della_fonte(self):
        pagina = self.client.get("/", params={"q": "realme ZZ5555"}).text
        self.assertIn("Test Alpha", pagina)
        self.assertIn("Non è il nome giusto?", pagina)

    def test_la_correzione_salvata_diventa_il_nome_mostrato(self):
        risposta = self.client.post(
            "/modello/correggi",
            data={"codice": "ZZ5555", "nome": "Test Beta", "query": "realme ZZ5555"},
            follow_redirects=False)
        self.assertEqual(risposta.status_code, 303)

        pagina = self.client.get("/", params={"q": "realme ZZ5555"}).text
        self.assertIn("Test Beta", pagina)
        self.assertIn("Nome corretto a mano", pagina)
        # Il nome scartato ora è un gemello, non più il titolo.
        self.assertIn("noto anche come", pagina)

    def test_la_correzione_vale_anche_cercando_con_un_altro_nome_vero(self):
        """Il punto della funzionalità: non solo con la stessa forma
        scritta la prima volta. Stesso codice, nome diverso digitato —
        deve trovare comunque la scelta salvata."""
        storage_set = self.client.post(
            "/modello/correggi",
            data={"codice": "ZZ5555", "nome": "Test Beta", "query": "realme ZZ5555"},
            follow_redirects=False)
        self.assertEqual(storage_set.status_code, 303)

        # La fonte simulata risponde sempre "Test Alpha" come device_model
        # (la risposta è fissa, vedi RISPOSTA_RICERCA in setUp): quello che
        # cambia è solo il testo digitato, esattamente come cercare lo
        # stesso telefono scrivendolo in un altro modo.
        pagina = self.client.get("/", params={"q": "Test Alpha"}).text
        self.assertIn("Test Beta", pagina)

    def test_si_puo_tornare_alla_scelta_automatica(self):
        self.client.post("/modello/correggi",
                         data={"codice": "ZZ5555", "nome": "Test Beta",
                               "query": "realme ZZ5555"})
        self.client.post("/modello/correggi",
                         data={"codice": "ZZ5555", "nome": "",
                               "query": "realme ZZ5555"})
        pagina = self.client.get("/", params={"q": "realme ZZ5555"}).text
        self.assertIn("Test Alpha", pagina)
        self.assertNotIn("Nome corretto a mano", pagina)

    def test_la_memoria_corta_si_dimentica_dopo_il_salvataggio(self):
        """Come `test_salvare_un_tac_a_mano_cancella_la_memoria`: senza
        svuotare la cache la ricerca ripeterebbe la risposta di prima e
        la correzione sembrerebbe non aver funzionato.

        Il client di test segue il redirect del POST, che rifà quindi una
        `GET /` e ripopola la cache: quello che conta è che la ripopoli
        con la risposta CORRETTA, non con quella vecchia rimasta lì."""
        from web.main import RICERCHE

        self.client.get("/", params={"q": "realme ZZ5555"})
        self.assertEqual(RICERCHE.leggi("realme zz5555")["nome"], "Test Alpha")
        self.client.post("/modello/correggi",
                         data={"codice": "ZZ5555", "nome": "Test Beta",
                               "query": "realme ZZ5555"})
        self.assertEqual(RICERCHE.leggi("realme zz5555")["nome"], "Test Beta")


class TestCorrezioneNomeModelloConMarcaSintetica(_SitoConLogin):
    """Il caso reale che ha motivato `_opzioni_correzione`: RMX3933.

    Nel dataset vero nessuno dei nomi di quel codice scrive «realme» per
    esteso — solo «NARZO N61», riconosciuto come sinonimo — quindi
    «realme Note 60» non è mai stato un nome che i «gemelli» potessero
    mostrare (sono solo forme verificate dal dataset). Qui si verifica che
    il menu di correzione proponga comunque quella forma, aggiunta perché
    la marca si conosce e la forma resta collegata alla stessa scheda.

    `ZZ6001` è un codice di prova, stessa convenzione delle altre classi
    di questo file.
    """

    def setUp(self):
        super().setUp()
        from core import aer_catalog, modelcodes

        from web.main import RICERCHE

        RICERCHE.svuota()
        aer_catalog.reset_cache()
        if modelcodes._memory_cache is None:
            modelcodes._memory_cache = {}
        modelcodes._memory_cache["ZZ6001"] = ["Nota Prova", "NARZO Nota Prova"]
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Riconoscimento del codice modello",
            "brand": "Oppo / Realme / OnePlus", "device_model": "Nota Prova",
            "model_code": "ZZ6001", "title": "Nota Prova (ZZ6001)", "severity": "",
            "color": "#00CC66", "os_version": "", "android_version": None,
        }], "error": None})

    def tearDown(self):
        from core import aer_catalog, modelcodes, storage

        from web.main import RICERCHE

        type(self).RISPOSTA_RICERCA = staticmethod(
            lambda q: {"items": [], "error": None})
        modelcodes._memory_cache.pop("ZZ6001", None)
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        storage.set_nome_modello("ZZ6001", "")
        aer_catalog.reset_cache()
        RICERCHE.svuota()

    def test_la_forma_con_la_marca_compare_fra_le_opzioni_anche_se_non_e_un_gemello(self):
        pagina = self.client.get("/", params={"q": "ZZ6001"}).text
        self.assertIn("Nota Prova", pagina)
        # NON è un nome verificato dal dataset: non deve comparire come
        # pastiglia fra i «gemelli» dichiarati (quel link punta a una
        # ricerca, e userebbe questa forma esattamente come le altre).
        self.assertNotIn('href="/?q=Realme%20Nota%20Prova"', pagina)
        # Ma resta un'opzione valida nel menu di correzione.
        self.assertIn('<option value="Realme Nota Prova">', pagina)

    def test_si_puo_scegliere_la_forma_con_la_marca_come_nome_principale(self):
        risposta = self.client.post(
            "/modello/correggi",
            data={"codice": "ZZ6001", "nome": "Realme Nota Prova", "query": "ZZ6001"},
            follow_redirects=False)
        self.assertEqual(risposta.status_code, 303)

        pagina = self.client.get("/", params={"q": "ZZ6001"}).text
        self.assertIn("Realme Nota Prova", pagina)
        self.assertIn("Nome corretto a mano", pagina)


class TestCorrezioneNomeScrittaAMano(_SitoConLogin):
    """Il testo libero, ultima via d'uscita per chi non riconosce il
    proprio telefono in NESSUNA delle forme proposte — segnalato
    dall'utente, che chiedeva la stessa cosa già disponibile per un TAC
    sconosciuto (vedi `_imei_confronto.html` e `imeicheck.aggiungi_tac`).
    Stesso
    campo `nome` del menu a tendina, solo un widget diverso: il backend
    (`POST /modello/correggi`) non ha bisogno di sapere da quale dei due
    è arrivato.
    """

    def setUp(self):
        super().setUp()
        from core import modelcodes

        from web.main import RICERCHE

        RICERCHE.svuota()
        if modelcodes._memory_cache is None:
            modelcodes._memory_cache = {}
        modelcodes._memory_cache["ZZ7001"] = ["Test Alpha", "Test Beta"]
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Riconoscimento del codice modello",
            "brand": "", "device_model": "Test Alpha",
            "model_code": "ZZ7001", "title": "Test Alpha (ZZ7001)", "severity": "",
            "color": "#00CC66", "os_version": "", "android_version": None,
        }], "error": None})

    def tearDown(self):
        from core import modelcodes, storage

        from web.main import RICERCHE

        type(self).RISPOSTA_RICERCA = staticmethod(
            lambda q: {"items": [], "error": None})
        modelcodes._memory_cache.pop("ZZ7001", None)
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        storage.set_nome_modello("ZZ7001", "")
        RICERCHE.svuota()

    def test_il_campo_di_testo_libero_compare_nella_pagina(self):
        pagina = self.client.get("/", params={"q": "ZZ7001"}).text
        self.assertIn("Non trovi il nome giusto? Scrivilo tu", pagina)
        self.assertIn('id="correzione-nome-libero"', pagina)

    def test_si_puo_salvare_un_nome_scritto_a_mano(self):
        risposta = self.client.post(
            "/modello/correggi",
            data={"codice": "ZZ7001", "nome": "Nome Scritto A Mano", "query": "ZZ7001"},
            follow_redirects=False)
        self.assertEqual(risposta.status_code, 303)

        pagina = self.client.get("/", params={"q": "ZZ7001"}).text
        self.assertIn("Nome Scritto A Mano", pagina)
        self.assertIn("Nome corretto a mano", pagina)


class TestNomeDallaSchedaSenzaFirmware(_Sito):
    """Segnalato dall'utente cercando «m1910f4g» (Xiaomi Mi Note 10):
    nessuna fonte firmware conosceva quel codice, ma la scheda tecnica
    (foto, processore) lo trovava lo stesso — `specs.cerca` prova il
    testo anche senza che abbia la forma di un codice riconosciuto. Il
    risultato era «Nessun firmware per «m1910f4g»» sopra una scheda con
    la foto del telefono giusto: nessun nome, solo il codice grezzo
    ripetuto.

    Qui si riproduce lo stesso scarto con un codice sintetico che NON è
    nella forma di nessun codice riconosciuto (vedi
    `TestCodiceXiaomiStileClassico` per il caso Xiaomi vero, dove la
    causa era la forma del codice; qui la causa è più a monte — anche un
    codice che non ha affatto la forma di uno vero, ma che la scheda
    tecnica sa comunque risolvere) — per collaudare il ramo di
    `_cerca_davvero` senza dipendere dal dataset Xiaomi vero.
    """

    _RIGA_SINTETICA = {
        "nome": "Test Phone X9", "marca": "TestBrand",
        "foto": "https://example.com/foto-test.jpg",
        "codici": ("ZZFAKE001",), "rilascio": "2024, gennaio",
        "chipset": "Test Chip 9000", "cpu": "Octa-core", "gpu": "Test GPU",
        "ram_gb": (8,), "storage_gb": (128,),
        "display": "6.5 pollici", "display_tipo": "AMOLED",
        "batteria": "5000 mAh", "ricarica": "33W",
        "camera_post": "50 MP", "camera_front": "16 MP",
        "os_lancio": "Android 14", "peso": "190 g", "dimensioni": "160 x 75 x 8 mm",
    }

    def setUp(self):
        from core import specs

        from web.main import RICERCHE

        RICERCHE.svuota()
        # SI AGGIUNGE ALLA FIXTURE REALE, non la si sostituisce: `specs` è
        # un catalogo globale condiviso da tutti i test di questo processo,
        # e rimpiazzarla lascerebbe gli altri test senza le schede vere
        # che si aspettano.
        self._schede_originali = list(specs._schede)
        specs.carica_da(self._schede_originali + [self._RIGA_SINTETICA],
                        "fixture di test + scheda sintetica")

    def tearDown(self):
        from core import specs

        from web.main import RICERCHE

        specs.carica_da(self._schede_originali, "fixture di test")
        RICERCHE.svuota()

    def test_il_nome_risolto_dalla_scheda_compare_in_testata(self):
        pagina = self.client.get("/", params={"q": "ZZFAKE001"}).text
        self.assertIn("Test Phone X9", pagina)
        self.assertNotIn("Nessun firmware per «ZZFAKE001»", pagina)

    def test_dice_onestamente_che_manca_solo_il_firmware(self):
        pagina = self.client.get("/", params={"q": "ZZFAKE001"}).text
        self.assertIn("riconosciuto dalla scheda tecnica", pagina)

    def test_un_codice_davvero_sconosciuto_resta_senza_nome(self):
        """Il ramo nuovo non deve far comparire un nome dal nulla: senza
        una scheda risolta, resta il messaggio onesto di sempre."""
        pagina = self.client.get("/", params={"q": "ZZNONESISTE999"}).text
        self.assertIn("Nessun firmware per «ZZNONESISTE999»", pagina)


class TestCorrezioneAvviaSubitoIlBackup(_SitoConLogin):
    """Segnalato dall'utente: «assicurati che quando correggo il nome il
    risultato si salvi perché sembra che non lo faccia».

    Il salvataggio in sé funzionava già (finisce nella tabella
    `nomi_modello` di `tracker.db`), ma quel database vive in `/tmp`
    (disco effimero per scelta, vedi `Dockerfile`) e l'unica copia
    duratura è il backup su Gist — caricato prima SOLO a fine di ogni
    scansione periodica, non più spesso di `BACKUP_EVERY_MINUTES` (30 di
    default). Sul piano gratuito il servizio si addormenta dopo ~15
    minuti, portando via con sé anche il thread di scansione: una
    correzione fatta in quella finestra poteva restare solo nel database
    locale e sparire al riavvio successivo. Qui si collauda che
    `_backup_subito` (in `web/main.py`) faccia partire un salvataggio
    subito dopo ogni correzione, senza aspettare quel giro.

    DAL 16/08/2026 IL MECCANISMO È CAMBIATO, l'esigenza no. Prima ogni
    correzione lanciava un thread che salvava all'istante, uno per click;
    ora alza una bandierina che un thread raccoglie entro
    `backup.RITARDO_SALVATAGGIO`, così una raffica di modifiche (le note
    e gli allegati del parco ne producono molte più di una correzione di
    nome) diventa un invio solo invece di dieci da 7,6 MB. Il test tiene
    quindi la stessa domanda — «la correzione arriva alla copia duratura
    senza aspettare la prossima scansione?» — e la verifica sulla catena
    vera, con il ritardo azzerato: non basta controllare che la
    bandierina si alzi, deve arrivare fino a `salva()`.
    """

    def setUp(self):
        super().setUp()
        from core import backup, modelcodes

        from web.main import RICERCHE

        RICERCHE.svuota()
        if modelcodes._memory_cache is None:
            modelcodes._memory_cache = {}
        modelcodes._memory_cache["ZZ8001"] = ["Test Gamma"]
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {"items": [{
            "source": "official_lookup", "source_label": "Riconoscimento del codice modello",
            "brand": "", "device_model": "Test Gamma",
            "model_code": "ZZ8001", "title": "Test Gamma (ZZ8001)", "severity": "",
            "color": "#00CC66", "os_version": "", "android_version": None,
        }], "error": None})

        self._salva_vera = backup.salva
        self._configurato_vero = backup.configurato
        self._ritardo_vero = backup.RITARDO_SALVATAGGIO
        self.chiamato = threading.Event()

        def salva_finta():
            self.chiamato.set()
            return True, "ok (finto)"

        backup.salva = salva_finta
        # Il thread parte solo se un archivio è configurato, e qui non
        # lo è (nessun Gist nei test): lo si dichiara configurato senza
        # toccare la rete, perché `salva` è già finto.
        backup.configurato = lambda: True
        # Senza ritardo la finestra di raggruppamento non c'è: il test
        # misura la catena, non la pazienza di chi lo esegue.
        backup.RITARDO_SALVATAGGIO = 0
        backup.avvia_salvataggio_continuo()

    def tearDown(self):
        from core import backup, modelcodes, storage

        from web.main import RICERCHE

        backup.ferma_salvataggio_continuo(attesa=5)
        backup.salva = self._salva_vera
        backup.configurato = self._configurato_vero
        backup.RITARDO_SALVATAGGIO = self._ritardo_vero
        type(self).RISPOSTA_RICERCA = staticmethod(
            lambda q: {"items": [], "error": None})
        modelcodes._memory_cache.pop("ZZ8001", None)
        modelcodes._reverse_cache = None
        modelcodes._reverse_senza_suffisso = None
        modelcodes._reverse_compatto = None
        storage.set_nome_modello("ZZ8001", "")
        RICERCHE.svuota()

    def test_la_correzione_del_nome_avvia_subito_un_backup(self):
        self.client.post(
            "/modello/correggi",
            data={"codice": "ZZ8001", "nome": "Nome Corretto", "query": "ZZ8001"},
            follow_redirects=False)
        self.assertTrue(
            self.chiamato.wait(timeout=2),
            "backup.salva() non è stato chiamato entro 2 secondi dalla correzione")

    def test_il_salvataggio_tac_avvia_subito_un_backup(self):
        self.client.post(
            "/tac/salva",
            data={"tac": "12345678", "marca": "Test", "modello": "Test Gamma"},
            follow_redirects=False)
        self.assertTrue(
            self.chiamato.wait(timeout=2),
            "backup.salva() non è stato chiamato entro 2 secondi dal salvataggio TAC")


class TestRicercaPerImei(_Sito):
    """IL RAMO CHE ERA RIMASTO INDIETRO NEL PASSAGGIO AL SITO.

    Quindici cifre non sono né un nome né un codice modello: passarle
    dritte a `search_model` significa cercare un telefono che si chiama
    «867051060315467», e trovarne zero. Va prima riconosciuto l'IMEI,
    ridotto al TAC e tradotto in un modello.

    In produzione si è visto come «nessun firmware» su un IMEI valido —
    cioè come un buco delle fonti invece che come una funzione mancante.
    """

    def test_un_imei_valido_viene_riconosciuto(self):
        # IMEI con cifra di controllo valida, TAC di un modello noto ai
        # database locali.
        from core import imeicheck

        imei = "867051060315467"
        self.assertTrue(imeicheck.is_valid_imei(imei))
        pagina = self.client.get("/", params={"q": imei}).text
        self.assertIn("IMEI riconosciuto", pagina)
        self.assertIn("86705106", pagina)          # il TAC
        self.assertNotIn("Nessun firmware per «867051060315467»", pagina)

    def test_un_imeisv_di_sedici_cifre_arriva_allo_stesso_modello(self):
        """«ho bisogno di trovare piu imei possibili», 04/09/2026.

        Sedici cifre sono l'IMEISV: le ultime due dicono la versione del
        software, non fanno parte dell'IMEI, e sui Samsung è quello che
        `*#06#` mostra per primo. Prima `is_imei_like` le rifiutava e il
        numero finiva a `search_model` — cioè si cercava un telefono che
        si chiama «8670510603154612», con zero risultati e il messaggio
        sbagliato.
        """
        pagina = self.client.get("/", params={"q": "8670510603154612"}).text
        self.assertIn("IMEI riconosciuto", pagina)
        self.assertIn("86705106", pagina)          # lo stesso TAC
        self.assertIn("IMEISV", pagina,
                      "la pagina deve dire che forma ha letto")

    def test_quattordici_cifre_senza_controllo_arrivano_allo_stesso_modello(self):
        """È la forma che stampano le etichette e che restituiscono
        parecchi gestionali, che la cifra di controllo la calcolano e non
        la salvano."""
        pagina = self.client.get("/", params={"q": "86705106031546"}).text
        self.assertIn("IMEI riconosciuto", pagina)
        self.assertIn("86705106", pagina)
        self.assertIn("867051060315467", pagina,
                      "la pagina deve proporre l'IMEI completo")

    def test_le_forme_corte_non_gridano_alla_cifra_sbagliata(self):
        """Luhn è un controllo SULLA quindicesima cifra: dirlo a un numero
        che quella cifra non ce l'ha è un allarme falso."""
        for numero in ("86705106031546", "8670510603154612"):
            pagina = self.client.get("/", params={"q": numero}).text
            self.assertNotIn("La cifra di controllo calcolata con Luhn",
                             pagina, numero)

    def test_per_un_tac_ignoto_il_campo_per_insegnarlo_e_in_chiaro(self):
        """La risposta era a un clic, il modo di riportarla dentro l'app no.

        Segnalato dall'utente il 26/08/2026: il TAC `35286149` non e' in
        nessun database gratuito, ma imei.info lo dà come Samsung A16 —
        cioè bastava aprire uno dei link che la pagina già offre. Il
        campo per scrivere quel nome dentro l'app però stava chiuso nel
        `<details>` «Confronto fra le fonti IMEI», che nessuno apre: la
        via d'uscita esisteva nel codice e non si vedeva, che per chi la
        userebbe è la stessa cosa di non esserci.
        """
        # Non l'IMEI reale segnalato: quel TAC ora sta nella tabella
        # curata e viene riconosciuto, quindi non esercita piu' questo
        # ramo. La storia resta nel docstring, il test usa un TAC che
        # nessuna fonte di prova conosce.
        pagina = self.client.get("/", params={"q": "998877660000000"}).text
        self.assertIn("modello non riconosciuto", pagina.lower())
        # L'avviso Luhn ha ora un dettaglio espandibile prima del modulo.
        # Verifichiamo che il modulo resti fuori dai dettagli chiusi.
        import re
        prima_del_details = re.sub(r"<details\b.*?</details>", "", pagina, flags=re.S)
        self.assertIn('action="/tac/salva"', prima_del_details,
                      "il campo per insegnare il TAC e' ancora sepolto "
                      "dentro il riquadro del confronto")

    def test_un_servizio_esterno_rotto_lo_dice_la_pagina(self):
        """«il servizio esterno non funziona», segnalato il 01/09/2026.

        Fino a quel giorno un guasto del servizio — chiave rifiutata,
        quota finita, servizio giù — produceva ESATTAMENTE la pagina di
        un TAC che nessun catalogo al mondo conosce. Chi guarda conclude
        che il telefono non esiste da nessuna parte, mentre il problema
        sta a monte e di solito si ripara in un minuto.
        """
        from core import imeicheck

        imeicheck._ricorda_esito_servizio("errore", "HTTP 401: chiave rifiutata")
        self.addCleanup(imeicheck.reset_cache)
        pagina = self.client.get("/", params={"q": "998877660000000"}).text
        self.assertIn("la verifica online in questo", pagina)
        self.assertIn("non vuol dire che il telefono sia introvabile", pagina)
        # 22/09/2026: la risposta grezza resta, ma dentro «Dettagli
        # tecnici» — non in chiaro davanti a chi fa i test.
        self.assertIn("HTTP 401: chiave rifiutata", pagina)
        import re
        in_chiaro = re.sub(r"<details\b.*?</details>", "", pagina, flags=re.S)
        self.assertNotIn("HTTP 401: chiave rifiutata", in_chiaro)

    def test_un_guasto_vecchio_non_spiega_il_silenzio_di_oggi(self):
        """La finestra di sei ore: un guasto di tre giorni fa
        spiegherebbe una cosa diversa da quella che sta succedendo, che è
        il modo peggiore di aiutare."""
        from core import imeicheck, storage
        import json as _json

        storage.set_meta(imeicheck._META_ESITO_SERVIZIO, _json.dumps({
            "quando": "2020-01-01T00:00:00+00:00",
            "esito": "errore",
            "dettaglio": "HTTP 401: chiave rifiutata",
        }))
        imeicheck.reset_cache()
        self.addCleanup(imeicheck.reset_cache)
        pagina = self.client.get("/", params={"q": "998877660000000"}).text
        self.assertIn("modello non riconosciuto", pagina.lower())
        self.assertNotIn("HTTP 401", pagina)

    def test_per_un_tac_noto_la_correzione_resta_dove_stava(self):
        """Su una risposta che c'è, riscrivere il modello è una
        correzione: un'azione rara, che non deve competere con il
        risultato per l'attenzione di chi guarda."""
        pagina = self.client.get("/", params={"q": "867051060315467"}).text
        self.assertIn("IMEI riconosciuto", pagina)
        prima_del_details = pagina.split("<details")[0]
        self.assertNotIn('action="/tac/salva"', prima_del_details)
        self.assertIn('action="/tac/salva"', pagina)

    def test_il_confronto_fra_le_fonti_si_mostra_sempre(self):
        """Anche quando l'IMEI è stato riconosciuto: i database TAC si
        contraddicono, e mostrare una risposta sola come se fosse LA
        risposta fa preparare il test sul telefono sbagliato."""
        pagina = self.client.get("/", params={"q": "867051060315467"}).text
        self.assertIn("Confronto fra le fonti", pagina)
        self.assertIn("Controlla lo stesso IMEI su un'altra fonte", pagina)

    def test_imei_riconosciuto_mostra_il_modello_anche_senza_firmware(self):
        """L'identita' dal TAC non deve sparire se la ricerca firmware e' vuota.

        Il caso segnalato e' il TAC 86120607: la pagina deve dire subito
        realme Note 50, anche quando nessuna fonte firmware ha ancora dati
        da rendere nel resto del risultato.
        """
        # `completo=1` PERCHÉ QUI SI GUARDA ANCHE IL FIRMWARE. Dal
        # 17/08/2026 la pagina risponde in due tempi e la riga della
        # versione arriva dal secondo, che un client HTTP senza
        # JavaScript non fa partire. L'identità — le prime due
        # asserzioni, il motivo per cui questo test esiste — resta invece
        # nel primo tempo, e infatti si verifica anche senza.
        subito = self.client.get("/", params={"q": "861206074094914"}).text
        self.assertIn("IMEI riconosciuto: <strong>Note 50</strong>", subito)
        self.assertIn("<h2>realme Note 50</h2>", subito)

        pagina = self.client.get(
            "/", params={"q": "861206074094914", "completo": 1}).text
        self.assertIn("Versione Android verificata: Android 13", pagina)

    def test_l_imei_non_puo_essere_rinominato_dalla_ricerca_firmware(self):
        """Il TAC Note 50 non deve finire con un titolo C60 nella pagina."""
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {
            "items": [{
                "source": "official_lookup", "device_model": "C60",
                "model_code": "RMX3834", "brand": "Oppo / Realme / OnePlus",
                "source_label": "fonte finta",
            }], "error": None})
        pagina = self.client.get("/", params={"q": "861206074094914"}).text
        self.assertIn("<h2>realme Note 50</h2>", pagina)
        self.assertNotIn("<h2>C60</h2>", pagina)

    def test_il_tac_del_galaxy_a16_ha_modello_e_codice(self):
        pagina = self.client.get("/", params={"q": "351355315430630"}).text
        self.assertIn("Galaxy A16 4G", pagina)
        self.assertIn("SM-A165F", pagina)

    def test_il_note_50_usa_la_scheda_curata_senza_catalogo_bulk(self):
        from core import specs

        specs.reset_cache()
        pagina = self.client.get("/", params={"q": "861206074094914"}).text
        self.assertIn("Unisoc Tiger T612", pagina)
        self.assertIn("5000 mAh", pagina)
        self.assertIn("6,74 pollici", pagina)
        self.assertFalse(specs._schede, "il catalogo bulk non deve essere caricato")

    def test_imei_mantiene_marca_modello_e_android_della_scheda(self):
        """Il codice è una chiave tecnica, non il titolo della pagina."""
        type(self).RISPOSTA_RICERCA = staticmethod(lambda q: {
            "items": [{
                "source": "official_lookup", "source_label": "fonte finta",
                "brand": "Samsung", "device_model": "A-16 4G",
                "model_code": "SM-A165F",
            }], "error": None})
        try:
            # `completo=1`: la riga della versione arriva dal secondo
            # tempo della ricerca (vedi la nota estesa più sopra). Il
            # titolo, che è ciò che questo test difende, sta nel primo.
            pagina = self.client.get(
                "/", params={"q": "351355315430630", "completo": 1}).text
            # Dal 31/08/2026 il titolo puo' portare la pastiglia 4G/5G
            # (chiesta dall'utente), quindi non finisce per forza subito
            # dopo il nome. Qui pero' la pastiglia NON deve esserci: il
            # nome dice gia' «4G», e ripeterlo attaccato darebbe «Galaxy
            # A16 4G 4G» — visto in produzione su «vivo Y76 5G 5G».
            self.assertIn("<h2>Samsung Galaxy A16 4G", pagina)
            self.assertNotIn('<span class="pastiglia-rete"', pagina)
            self.assertIn("Versione Android verificata: Android 14", pagina)
            self.assertNotIn("<h2>SM-A165F</h2>", pagina)
        finally:
            type(self).RISPOSTA_RICERCA = staticmethod(
                lambda q: {"items": [], "error": None})

    def test_tac_redmi_mostra_nome_e_scheda_europea(self):
        pagina = self.client.get("/", params={"q": "867207081400866"}).text
        self.assertIn("<h2>Redmi A7 Pro</h2>", pagina)
        self.assertIn("Unisoc T7250", pagina)
        self.assertIn("6000 mAh", pagina)
        self.assertIn("Android 16", pagina)

    def test_un_imei_non_valido_resta_una_ricerca_tac_con_avviso(self):
        """Quindici cifre a caso non superano il controllo di Luhn: non
        vanno trattate come IMEI, o si direbbe «TAC sconosciuto» a chi ha
        semplicemente digitato male."""
        from core import imeicheck

        self.assertFalse(imeicheck.is_valid_imei("111111111111111"))
        pagina = self.client.get("/", params={"q": "111111111111111"}).text
        self.assertIn("modello non riconosciuto", pagina.lower())
        self.assertNotIn("IMEI valido", pagina)
        self.assertIn("cifra di controllo", pagina)
        self.assertIn("imei.info", pagina)

    def test_imei_con_checksum_errato_mantiene_tac_link_e_avviso(self):
        """L'ultimo numero puo' essere copiato male, il TAC no.

        Il caso reale non deve ricadere nella ricerca modello: deve ancora
        mostrare identita', avviso Luhn e le azioni per controllarlo fuori.
        """
        pagina = self.client.get("/", params={"q": "356909222457120"}).text
        self.assertIn("Samsung Galaxy A05s", pagina)
        self.assertIn("35690922", pagina)
        self.assertIn("cifra di controllo", pagina)
        self.assertIn("La cifra di controllo calcolata con Luhn", pagina)
        self.assertIn("356909222457121", pagina)
        self.assertIn("/?q=356909222457121", pagina)
        for servizio in ("imei.info", "IMEIpro", "IMEI Check"):
            with self.subTest(servizio=servizio):
                self.assertIn(servizio, pagina)
        self.assertIn("imei=356909222457120", pagina)

    def test_la_correzione_luhn_agisce_solo_sulla_cifra_finale(self):
        from core import imeicheck

        corretto = imeicheck.imei_con_cifra_di_controllo("356909222457120")
        self.assertEqual(corretto, "356909222457121")
        self.assertEqual(corretto[:14], "356909222457120"[:14])
        self.assertTrue(imeicheck.is_valid_imei(corretto))
        self.assertIsNone(imeicheck.imei_con_cifra_di_controllo("35690922"))

    def test_il_tac_sconosciuto_lo_dice_e_offre_la_correzione(self):
        """NON È UN GUASTO, È UN BUCO DI COPERTURA. Sono due cose che si
        vivono allo stesso modo e si risolvono in modi opposti."""
        from core import imeicheck

        # Un IMEI valido con un TAC che nessun database può conoscere: si
        # cerca la cifra di controllo provando le dieci possibili, invece
        # di scriverne uno a memoria che potrebbe non superare Luhn.
        candidato = None
        for cifra in range(10):
            prova = f"99999999000000{cifra}"
            if imeicheck.is_valid_imei(prova):
                candidato = prova
                break
        self.assertIsNotNone(candidato, "nessun IMEI di prova costruibile")
        pagina = self.client.get("/", params={"q": candidato}).text
        self.assertIn("modello non riconosciuto", pagina.lower())
        # La frase di invito e' cambiata quando il modulo e' uscito dal
        # `<details>`: quello che il test difende non e' il testo, e' che
        # una via per insegnare il TAC all'app ci sia.
        self.assertIn('action="/tac/salva"', pagina)


class TestInterpreteAI(_Sito):
    def setUp(self):
        super().setUp()
        from core import aiquery

        self._chiavi = {v: os.environ.pop(v, None) for v, *_ in aiquery.FORNITORI}
        self._chiama = aiquery._chiama

    def tearDown(self):
        from core import aiquery

        aiquery._chiama = self._chiama
        for variabile, valore in self._chiavi.items():
            if valore is not None:
                os.environ[variabile] = valore

    def test_il_tasto_non_compare_senza_chiave(self):
        """Un pulsante che risponde «non configurato» è un pulsante rotto.

        E con lui non deve partire nemmeno lo script: mandarlo a tutti
        significa far scaricare del codice che non può mai servire.
        """
        pagina = self.client.get("/", params={"q": "xyz9000"}).text
        self.assertNotIn('id="btn-ai"', pagina)
        self.assertNotIn("/static/ai.js", pagina)

    def test_un_tasto_solo_con_la_dicitura_sotto(self):
        """IL TASTO AI NON ESISTE PIU' (16/08/2026).

        Segnalato dall'utente: «vista l'attuale inutilita' del tasto AI la
        integrerei nella ricerca normale». Aveva ragione, e il motivo era
        nel codice: quel tasto non cercava sul web, riordinava candidati
        gia' presenti nei cataloghi, e la correzione automatica dei refusi
        girava comunque per prima. Quando la ricerca normale bastava non
        aggiungeva niente; quando non bastava, bisognava accorgersene e
        premerlo — cioe' proprio quando una persona conclude che il sito
        non sa rispondere e se ne va.

        Ora l'AI parte dal server sulla sola strada debole
        (`_soccorso_ai`), quindi non c'e' piu' niente da premere. Resta
        scritto che c'e', perche' e' giusto dirlo.
        """
        os.environ["GEMINI_API_KEY"] = "finta"
        for percorso in ("/", "/novita", "/catalogo"):
            with self.subTest(percorso=percorso):
                pagina = self.client.get(percorso).text
                self.assertNotIn('id="btn-ai"', pagina)
                # «AI» e' in grassetto maiuscolo dal 17/08/2026: la
                # scritta tutta minuscola sembrava una nota dimenticata
                # li'. Si controlla la classe, non il testo esatto, cosi'
                # il test non si rompe alla prossima rifinitura.
                self.assertIn('class="powered-ai"', pagina)
                self.assertIn("<b>AI</b>", pagina)
                # Lo script pilotava solo quel tasto: mandarlo a tutti
                # sarebbe far scaricare codice che non puo' piu' servire.
                self.assertNotIn("/static/ai.js", pagina)

    def test_la_dicitura_non_compare_senza_chiave(self):
        """Senza chiave l'AI non parte: dire «powered by ai» sarebbe
        scrivere una cosa non vera."""
        pagina = self.client.get("/").text
        self.assertNotIn('class="powered-ai"', pagina)

    def test_lo_script_resta_servibile_anche_se_non_e_piu_incluso(self):
        """`ai.js` e `/api/interpreta` restano nel repository: sono la
        stessa funzione, e riattivare il tasto e' rimettere due righe in
        `base.html`. Il test difende quel ritorno, non l'uso attuale."""
        risposta = self.client.get("/static/ai.js")
        self.assertEqual(risposta.status_code, 200)
        self.assertIn("/api/interpreta", risposta.text)

    def test_la_rotta_restituisce_solo_voci_dei_cataloghi(self):
        """IL VINCOLO CHE CONTA. Quello che il modello propone viene
        ricontrollato contro i nostri cataloghi: un modello inventato non
        deve poter uscire da questa rotta."""
        import json

        from core import aiquery

        os.environ["GEMINI_API_KEY"] = "finta"
        aiquery._chiama = lambda domanda: json.dumps(
            {"scelte": ["SM-A075F", "SM-Z999X Inventato"], "motivo": "ok"})
        # «sma075f» — il codice copiato male — è la forma che fa entrare
        # SM-A075F fra i candidati. Con una ricerca per nome i candidati
        # sarebbero nomi commerciali, e un codice non ci sarebbe: il
        # filtro lo scarterebbe, giustamente.
        risposta = self.client.post("/api/interpreta", data={"q": "sma075f"})
        dati = risposta.json()
        self.assertIn("SM-A075F", dati["proposte"])
        self.assertNotIn("SM-Z999X Inventato", dati["proposte"])
        self.assertEqual(dati["scartate"], ["SM-Z999X Inventato"])

    def test_senza_chiave_la_rotta_risponde_senza_esplodere(self):
        """Senza chiave l'AI non può interpretare niente — ma la rotta non
        deve rispondere PEGGIO di «Cerca» sullo stesso testo: si ripiega
        sul testo digitato invece di un vicolo cieco, e il motivo per cui
        l'AI non ha aiutato resta scritto, onestamente, nella spiegazione."""
        dati = self.client.post("/api/interpreta", data={"q": "a07"}).json()
        self.assertEqual(dati["proposte"], ["a07"])
        self.assertIsNone(dati["errore"])
        self.assertIn("chiave", dati["motivo"])

    def test_un_imei_non_passa_dal_modello(self):
        """Quindici cifre non somigliano a nessun nome di catalogo: prima
        finivano nell'elenco dei candidati (vuoto) e la rotta rispondeva
        «nessun candidato da sottoporre al modello» — peggio di «Cerca»,
        che un IMEI lo riconosce da sempre. Qui si passa il numero così
        com'è, senza nemmeno interrogare il modello."""
        imei = "356938035643809"
        dati = self.client.post("/api/interpreta", data={"q": imei}).json()
        self.assertEqual(dati["proposte"], [imei])
        self.assertIsNone(dati["errore"])

    def test_un_imei_con_checksum_errato_non_passa_dal_modello(self):
        dati = self.client.post("/api/interpreta", data={"q": "356909222457120"}).json()
        self.assertEqual(dati["proposte"], ["356909222457120"])
        self.assertIsNone(dati["errore"])

    def test_nessuna_corrispondenza_ripiega_sul_testo_digitato(self):
        """Anche con la chiave attiva, se l'AI non trova corrispondenze
        utili la ricerca deve comunque partire — sullo stesso testo che
        «Cerca» avrebbe usato — invece di fermarsi su un messaggio
        d'errore nel pannello AI."""
        import json

        from core import aiquery

        os.environ["GEMINI_API_KEY"] = "finta"
        aiquery._chiama = lambda domanda: json.dumps(
            {"scelte": [], "motivo": "non riconosco nessun modello"})
        dati = self.client.post("/api/interpreta", data={"q": "xyzxyz"}).json()
        self.assertEqual(dati["proposte"], ["xyzxyz"])
        self.assertIsNone(dati["errore"])


class TestParcoDiTest(_SitoConLogin):
    def test_aggiungere_e_togliere(self):
        from core import storage

        chiave = next(d["device_key"] for d in storage.get_devices()
                      if "S24" in d["model"])
        self.client.post("/parco/aggiungi",
                         data={"chiave": chiave, "brand": "Samsung",
                               "modello": "Galaxy S24"},
                         follow_redirects=False)
        self.assertIn(chiave, storage.watched_keys())
        self.assertIn("Galaxy S24", self.client.get("/parco").text)

        self.client.post("/parco/togli", data={"chiave": chiave},
                         follow_redirects=False)
        self.assertNotIn(chiave, storage.watched_keys())

    def test_aggiunta_dalla_ricerca_torna_al_risultato(self):
        from core import storage

        chiave = next(d["device_key"] for d in storage.get_devices()
                      if "S24" in d["model"])
        risposta = self.client.post(
            "/parco/aggiungi",
            data={"chiave": chiave, "brand": "Samsung", "modello": "Galaxy S24",
                  "ritorno": "/?q=Galaxy+S24"},
            follow_redirects=False,
        )
        self.assertEqual(risposta.status_code, 303)
        self.assertEqual(risposta.headers["location"], "/?q=Galaxy+S24&parco=1")
        self.assertIn(chiave, storage.watched_keys())

    def test_si_puo_registrare_subito_la_data_del_test(self):
        """Una data scelta nel parco salva anche la baseline del firmware.

        Senza baseline la data sarebbe solo una nota: il parco non saprebbe
        dire se nel frattempo e' cambiata build, patch o versione Android.
        """
        from core import storage

        chiave = next(d["device_key"] for d in storage.get_devices()
                      if "S24" in d["model"])
        storage.add_to_watchlist(chiave, "Samsung", "Galaxy S24")
        risposta = self.client.post(
            "/parco/segna-test",
            data={"chiave": chiave, "data_test": "2026-08-12"},
            follow_redirects=False,
        )
        self.assertEqual(risposta.status_code, 303)
        self.assertEqual(risposta.headers["location"], "/parco?test_salvato=1")
        baseline = storage.get_test_baseline(chiave)
        self.assertEqual(baseline["tested_at"], "2026-08-12T12:00:00+00:00")
        pagina = self.client.get("/parco?test_salvato=1").text
        self.assertIn('type="date"', pagina)
        self.assertIn("Test registrato", pagina)

    def test_data_test_non_valida_non_sovrascrive_la_baseline(self):
        from core import storage

        chiave = next(d["device_key"] for d in storage.get_devices()
                      if "S24" in d["model"])
        storage.add_to_watchlist(chiave, "Samsung", "Galaxy S24")
        risposta = self.client.post(
            "/parco/segna-test",
            data={"chiave": chiave, "data_test": "12/08/2026"},
            follow_redirects=False,
        )
        self.assertEqual(risposta.headers["location"], "/parco?errore_test=data")
        self.assertIsNone(storage.get_test_baseline(chiave))

    def test_salva_software_installato_ed_esito_senza_usare_la_fonte(self):
        from core import storage
        chiave = next(d["device_key"] for d in storage.get_devices() if "S24" in d["model"])
        storage.add_to_watchlist(chiave, "Samsung", "Galaxy S24")
        dati = {"chiave": chiave, "data_test": "2026-08-12", "manuale": "true",
                "android_installato": "14", "build_installata": "BUILD-DEL-TELEFONO", "esito_test": "Fallito"}
        self.assertEqual(self.client.post('/parco/segna-test', data=dati, follow_redirects=False).status_code, 303)
        baseline = storage.get_test_baseline(chiave)
        self.assertEqual(baseline['android_version'], 14)
        self.assertEqual(baseline['build'], 'BUILD-DEL-TELEFONO')
        import json
        self.assertEqual(json.loads(baseline['note']), {'origine': 'telefono', 'esito': 'Fallito'})
        self.assertIn('BUILD-DEL-TELEFONO', self.client.get('/parco').text)
        self.assertEqual(self.client.post('/parco/segna-test', data=dict(dati, esito_test='altro'), follow_redirects=False).status_code, 422)
        self.assertEqual(storage.get_test_baseline(chiave), baseline)
        self.client.post('/parco/segna-test', data=dict(dati, android_installato='', build_installata=''), follow_redirects=False)
        vuota = storage.get_test_baseline(chiave)
        self.assertIsNone(vuota['android_version'])
        self.assertFalse(vuota['build'])

    def test_la_ricerca_nel_parco_filtra_per_marca_o_modello(self):
        """Segnalato dall'utente: con più modelli nel parco serve poter
        cercare invece di scorrere tutta la tabella a occhio."""
        from core import storage

        for frammento in ("A07", "S24"):
            chiave = next(d["device_key"] for d in storage.get_devices()
                          if frammento in d["model"])
            storage.add_to_watchlist(chiave, "Samsung", f"Galaxy {frammento}")

        pagina = self.client.get("/parco", params={"q": "A07"}).text
        self.assertIn("Galaxy A07", pagina)
        self.assertNotIn("Galaxy S24", pagina)
        # «1 dispositivo», non «1 dispositivi»: il singolare e' arrivato
        # con l'impaginazione, che ha riscritto questo titolo.
        self.assertIn("1 dispositivo su 2", pagina)

        pagina = self.client.get("/parco", params={"q": "Samsung"}).text
        self.assertIn("Galaxy A07", pagina)
        self.assertIn("Galaxy S24", pagina)

    def test_la_ricerca_senza_risultati_non_dice_che_il_parco_e_vuoto(self):
        from core import storage

        chiave = next(d["device_key"] for d in storage.get_devices()
                      if "S24" in d["model"])
        storage.add_to_watchlist(chiave, "Samsung", "Galaxy S24")

        pagina = self.client.get("/parco", params={"q": "xiaomi"}).text
        self.assertIn("Nessun modello nel parco corrisponde", pagina)
        self.assertNotIn("Il parco è vuoto", pagina)

    def test_ordina_per_test_piu_recente_e_meno_recente(self):
        """Segnalato dall'utente: vuole poter ordinare il parco per quando
        i telefoni sono stati provati, non solo per marca/modello."""
        from core import storage

        chiave_a07 = next(d["device_key"] for d in storage.get_devices()
                          if "A07" in d["model"])
        chiave_s24 = next(d["device_key"] for d in storage.get_devices()
                          if "S24" in d["model"])
        storage.add_to_watchlist(chiave_a07, "Samsung", "Galaxy A07")
        storage.add_to_watchlist(chiave_s24, "Samsung", "Galaxy S24")

        dispositivo_a07 = next(d for d in storage.get_devices() if d["device_key"] == chiave_a07)
        dispositivo_s24 = next(d for d in storage.get_devices() if d["device_key"] == chiave_s24)
        # A07 provato per primo (maggio), S24 provato dopo (giugno): il
        # test verifica l'ordine relativo, non solo che non vada in errore.
        storage.set_test_baseline(dispositivo_a07, tested_at="2026-05-01T12:00:00+00:00")
        storage.set_test_baseline(dispositivo_s24, tested_at="2026-06-01T12:00:00+00:00")

        pagina = self.client.get("/parco", params={"ordina": "piu_recente"}).text
        self.assertLess(pagina.index("Galaxy S24"), pagina.index("Galaxy A07"))

        pagina = self.client.get("/parco", params={"ordina": "meno_recente"}).text
        self.assertLess(pagina.index("Galaxy A07"), pagina.index("Galaxy S24"))

    def test_i_mai_testati_restano_un_gruppo_a_parte_nellordinamento(self):
        from core import storage

        chiave_a07 = next(d["device_key"] for d in storage.get_devices()
                          if "A07" in d["model"])
        chiave_s24 = next(d["device_key"] for d in storage.get_devices()
                          if "S24" in d["model"])
        storage.add_to_watchlist(chiave_a07, "Samsung", "Galaxy A07")  # mai testato
        storage.add_to_watchlist(chiave_s24, "Samsung", "Galaxy S24")
        dispositivo_s24 = next(d for d in storage.get_devices() if d["device_key"] == chiave_s24)
        storage.set_test_baseline(dispositivo_s24, tested_at="2026-06-01T12:00:00+00:00")

        # «meno recente prima»: chi non è mai stato testato è il più
        # urgente da testare, quindi in cima.
        pagina = self.client.get("/parco", params={"ordina": "meno_recente"}).text
        self.assertLess(pagina.index("Galaxy A07"), pagina.index("Galaxy S24"))

        # «più recente prima»: chi non è mai stato testato non ha una
        # recency con cui competere, quindi in fondo.
        pagina = self.client.get("/parco", params={"ordina": "piu_recente"}).text
        self.assertLess(pagina.index("Galaxy S24"), pagina.index("Galaxy A07"))


class TestControlliDiSalute(_Sito):
    """IL DIFETTO CHE HA FATTO RIAVVIARE IL SERVIZIO IN CICLO.

    Gli host controllano che il servizio sia vivo con una richiesta
    `HEAD`. FastAPI, a differenza di Starlette sotto di lui, **non**
    aggiunge `HEAD` da solo a una rotta dichiarata `GET`: risponde 405,
    l'host lo legge come «non risponde» e riavvia il container. Ogni
    pochi minuti, all'infinito.

    La parte insidiosa è che non c'è nessun errore da cercare: le pagine
    rispondono 200, i registri sono puliti, e da fuori si vede solo un
    sito che ogni tanto è lento. Nei registri di produzione era una riga
    sola in mezzo alle altre.
    """

    def test_head_sulla_radice(self):
        self.assertEqual(self.client.head("/").status_code, 200)

    def test_head_su_health(self):
        self.assertEqual(self.client.head("/health").status_code, 200)

    def test_head_non_disegna_la_pagina(self):
        """`HEAD` chiede solo se il servizio è vivo: costruire l'elenco
        dei dispositivi per poi buttarlo via sarebbe una scansione del
        database ogni pochi minuti, per sempre."""
        risposta = self.client.head("/")
        self.assertEqual(risposta.text, "")


class TestSaluteLeggera(_Sito):
    def test_il_controllo_di_salute_non_tocca_l_archivio(self):
        """Un controllo che interroga il database ogni cinque minuti è un
        carico costante, e fallirebbe proprio mentre l'archivio è in
        riparazione — cioè quando l'host NON deve riavviare il servizio."""
        from core import storage

        vera = storage.connect

        def vietata(*args, **kwargs):
            raise AssertionError("/health ha aperto il database")

        storage.connect = vietata
        try:
            self.assertEqual(self.client.get("/health").status_code, 200)
        finally:
            storage.connect = vera


if __name__ == "__main__":
    unittest.main()


class TestMemoria(unittest.TestCase):
    """I due cataloghi grandi non devono tornare a tenersi tutto in chiaro.

    IL GUASTO CHE QUESTO TEST FERMA: su un host da 512 MB il servizio è
    stato riavviato d'ufficio per superamento della memoria. Le due voci
    più grosse erano le sezioni complete di 4766 schede tenute in chiaro
    (45 MB perenni per un pannello che si apre di rado) e un CSV da 12 MB
    che veniva tenuto in archivio e ricaricato in tre copie vive insieme.

    Nessuna delle due dava un errore: davano un numero che cresceva.
    """

    def test_le_sezioni_stanno_compresse(self):
        from core import specs

        with open(os.path.join(_FIXTURES, "specs_devices.tar.gz"), "rb") as f:
            schede = specs.leggi_archivio(f.read())
        for riga in schede:
            with self.subTest(scheda=riga["nome"]):
                self.assertNotIn("sezioni", riga,
                                 "le sezioni in chiaro sono tornate in memoria")
        specs.carica_da(schede, "fixture")
        try:
            scheda = specs.per_codice("SM-A075F")
            # Compresse sì, ma leggibili: il pannello deve continuare a
            # funzionare, altrimenti si è risparmiata memoria togliendo una
            # funzione invece che una spesa.
            self.assertIn("Platform", scheda.sezioni)
            self.assertIn("Chipset", scheda.sezioni["Platform"])
        finally:
            specs.reset_cache()

    def test_l_indice_dei_processori_si_serializza_in_poco(self):
        """L'indice compresso deve pesare kilobyte, non megabyte: è ciò
        che sostituisce il CSV sia in archivio sia nel salvataggio."""
        from core import soc

        indice = {f"MODELLO {i}": soc.Soc(nome="Snapdragon 8 Gen 3",
                                          produttore="Qualcomm",
                                          fonte="prova")
                  for i in range(2000)}
        compresso = soc._indice_a_json(indice)
        self.assertLess(len(compresso), 200_000)
        # E si deve poter rileggere identico, o la cache sarebbe una
        # perdita di dati silenziosa.
        riletto = soc._indice_da_json(compresso)
        self.assertEqual(len(riletto), 2000)
        self.assertEqual(riletto["MODELLO 7"].nome, "Snapdragon 8 Gen 3")
        self.assertEqual(riletto["MODELLO 7"].produttore, "Qualcomm")


class TestDockerfile(unittest.TestCase):
    """Il Dockerfile si collauda solo al deploy, quindi qui.

    Un `#` dentro una continuazione con la barra rovesciata NON è un
    commento: è parte del valore. Una `ENV` scritta così crea variabili
    d'ambiente che si chiamano «# DUE» e il container parte sbagliato — o
    non parte. Il ciclo per accorgersene è: commit, push, attesa della
    build, log.
    """

    RADICE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def test_nessun_commento_dentro_una_continuazione(self):
        percorso = os.path.join(self.RADICE, "Dockerfile")
        if not os.path.exists(percorso):
            self.skipTest("Dockerfile assente")
        with open(percorso, encoding="utf-8") as f:
            righe = f.read().splitlines()
        continua = False
        for numero, riga in enumerate(righe, start=1):
            if continua and riga.strip().startswith("#"):
                self.fail(f"riga {numero}: commento dentro una continuazione "
                          f"— finirebbe nel valore dell'istruzione")
            continua = riga.rstrip().endswith("\\")


class TestIlTastoAiCerca(_Sito):
    """Il tasto AI deve DARE IL RISULTATO, non un elenco di link.

    Segnalazione: «ho cercato samsung s23 ma mi ha detto forse cercavi
    s23 plus o ultra. deve funzionare come la ricerca normale
    potenziata». Aveva ragione: il tasto restituiva delle proposte da
    cliccare, cioè faceva scegliere all'utente il lavoro per cui aveva
    premuto il tasto.

    Ora la pagina del risultato accetta l'interpretazione e la dichiara:
    che cosa era stato scritto, che cosa è stato cercato al posto suo, e
    le alternative a un clic.
    """

    def test_la_pagina_dice_cosa_ha_interpretato(self):
        pagina = self.client.get("/", params={
            "q": "Galaxy A07", "ai": "quel samsung nero",
            "alt": ["Galaxy A05"], "perche": "un Samsung della serie A"}).text
        self.assertIn("quel samsung nero", pagina)
        self.assertIn("un Samsung della serie A", pagina)
        self.assertIn("Galaxy A05", pagina)

    def test_senza_interpretazione_non_compare_nulla(self):
        """Una ricerca normale non deve portarsi dietro il riquadro
        dell'AI: chi ha digitato il nome sa già cosa ha cercato."""
        pagina = self.client.get("/", params={"q": "Galaxy A07"}).text
        self.assertNotIn("ho cercato", pagina)

    def test_lo_script_manda_alla_ricerca_invece_di_disegnare_link(self):
        """La prova sul comportamento sta nel file servito: se tornasse
        a costruire un elenco di `<a class="proposta">` il tasto
        ricomincerebbe a far scegliere invece di cercare."""
        script = self.client.get("/static/ai.js").text
        self.assertIn("window.location", script)
        self.assertNotIn('class="proposta"', script)

    def test_l_attesa_e_una_rotellina_non_una_frase(self):
        script = self.client.get("/static/ai.js").text
        self.assertIn("rotella", script)
        foglio = self.client.get("/static/style.css").text
        self.assertIn("@keyframes gira", foglio)


class TestLaMemoriaSiAlleggerisceDaSola(_Sito):
    """Il gancio che mancava: il controllo a ogni richiesta servita.

    `libera_memoria()` esisteva già ed è la cura giusta, ma la chiamavano
    solo la scansione (ogni ora), il salvataggio (ogni mezz'ora) e un
    tasto in Diagnostica. Fra due scansioni ci stanno sessanta minuti di
    ricerche: se il pavimento arriva a 500 MB dentro quell'ora, nessuno se
    ne accorge finché Render non uccide il contenitore.
    """

    def setUp(self):
        import os

        from core import util

        self.util = util
        self._soglia = os.environ.get("MEMORIA_SOGLIA_MB")
        self._contatori = dict(util._alleggerimenti)
        util._ultimo_tentativo = 0.0

        def rimetti():
            if self._soglia is None:
                os.environ.pop("MEMORIA_SOGLIA_MB", None)
            else:
                os.environ["MEMORIA_SOGLIA_MB"] = self._soglia
            util._alleggerimenti.clear()
            util._alleggerimenti.update(self._contatori)
            util._ultimo_tentativo = 0.0

        self.addCleanup(rimetti)

    def test_una_richiesta_sopra_soglia_alleggerisce(self):
        import os

        from core import imeicheck

        from web.main import RICERCHE

        os.environ["MEMORIA_SOGLIA_MB"] = "1"
        imeicheck._memory_index = {"12345678": "x\x1fSAMSUNG\x1fGalaxy"}
        RICERCHE.scrivi("una-ricerca-qualsiasi", {"nome": "x"})
        self.client.get("/health")
        self.assertIsNone(imeicheck._memory_index,
                          "l'indice TAC doveva essere liberato")
        self.assertEqual(RICERCHE.stato()["voci"], 0)
        self.assertGreater(self.util.stato_alleggerimento()["quanti"], 0)

    def test_sotto_soglia_non_tocca_niente(self):
        import os

        from core import imeicheck

        os.environ["MEMORIA_SOGLIA_MB"] = "999999"
        imeicheck._memory_index = {"12345678": "x\x1fSAMSUNG\x1fGalaxy"}
        self.client.get("/health")
        self.assertIsNotNone(imeicheck._memory_index)
        imeicheck.reset_cache()

    def test_health_dice_la_soglia_e_gli_interventi(self):
        dati = self.client.get("/health").json()
        self.assertIn("memoria_soglia_mb", dati)
        self.assertIn("alleggerimenti", dati)

    def test_il_dettaglio_separa_cataloghi_e_resto(self):
        """«secondo me non sono tutti cataloghi»: la rotta dava i pesi uno
        per uno e lasciava la somma a chi legge."""
        dati = self.client.get("/health", params={"dettaglio": "1"}).json()
        self.assertIn("cataloghi_totale_mb", dati)
        self.assertIn("non_cataloghi_mb", dati)
        self.assertGreaterEqual(dati["non_cataloghi_mb"], 0)

    def test_una_misura_che_esplode_non_rompe_la_pagina(self):
        """Una pulizia che fallisce non deve mai trasformare una pagina
        buona in un 500."""
        vero = self.util.alleggerisci_se_serve
        import web.main as M

        def rotta():
            raise RuntimeError("misura fallita")

        M.alleggerisci_se_serve = rotta
        try:
            self.assertEqual(self.client.get("/health").status_code, 200)
        finally:
            M.alleggerisci_se_serve = vero


class TestEsportazioneDeiTacInseriti(_Sito):
    """La rotta che rende permanente il lavoro manuale.

    Un TAC insegnato all'app dalla pagina dell'IMEI finisce in
    `tracker.db`, che su Render vive in `/tmp`: sopravvive solo finché
    regge il backup su Gist. È l'unica fonte di copertura TAC che non
    dipende da un servizio esterno, da una quota o da un antibot — e
    finché resta solo lì è anche l'unica che si può perdere del tutto.
    """

    def setUp(self):
        super().setUp()
        from core import imeicheck, storage

        storage.set_meta("imei_tac_inseriti", "{}")
        imeicheck.reset_cache()
        self.addCleanup(lambda: (storage.set_meta("imei_tac_inseriti", "{}"),
                                 imeicheck.reset_cache()))

    def test_senza_inserimenti_dice_che_non_ce_n_e(self):
        risposta = self.client.get("/tac/esporta")
        self.assertEqual(risposta.status_code, 404)
        self.assertIn("Nessun TAC inserito", risposta.text)

    def test_con_un_inserimento_si_scarica_il_csv(self):
        from core import imeicheck

        imeicheck.aggiungi_tac("35139740", "Samsung", "Galaxy A56 5G")
        risposta = self.client.get("/tac/esporta")
        self.assertEqual(risposta.status_code, 200)
        self.assertIn("attachment", risposta.headers["content-disposition"])
        self.assertIn("tac_inseriti.csv", risposta.headers["content-disposition"])
        self.assertIn("35139740,Samsung,Galaxy A56 5G", risposta.text)

    def test_diagnostica_dice_quanti_ne_restano_da_salvare(self):
        """«Ancora solo in archivio» e «già permanenti» sono due
        situazioni diverse, e la prima è quella che si può perdere."""
        from web.main import _riga_tac_inseriti

        self.assertIn("nessuno", _riga_tac_inseriti())
        from core import imeicheck

        imeicheck.aggiungi_tac("35139740", "Samsung", "Galaxy A56 5G")
        riga = _riga_tac_inseriti()
        self.assertIn("1 inseriti", riga)
        self.assertIn("ancora solo in archivio", riga)
        self.assertIn("/tac/esporta", riga)


class TestSalvaIncollando(_SitoConLogin):
    """Il campo unico: si incolla quello che si è letto altrove.

    L'app non va a leggere quei siti da sola — bloccano l'accesso
    automatico o lo vietano nei termini d'uso. La consultazione la fa una
    persona; qui si toglie solo la ribattitura in due caselle.
    """

    def setUp(self):
        super().setUp()
        from core import imeicheck, storage

        storage.set_meta("imei_tac_inseriti", "{}")
        imeicheck.reset_cache()
        self.addCleanup(lambda: (storage.set_meta("imei_tac_inseriti", "{}"),
                                 imeicheck.reset_cache()))

    def test_una_riga_incollata_salva_marca_e_modello(self):
        from core import imeicheck

        self.client.post("/tac/salva", data={
            "tac": "35139740", "imei": "351397403741486",
            "incollato": "SAMSUNG GALAXY A56 5G"})
        self.assertEqual(imeicheck.tac_inseriti().get("35139740"),
                         ("SAMSUNG", "GALAXY A56 5G"))

    def test_i_campi_separati_vincono_su_quello_incollato(self):
        """Chi scrive a mano sta correggendo, e una correzione non si
        reinterpreta."""
        from core import imeicheck

        self.client.post("/tac/salva", data={
            "tac": "35139740", "imei": "351397403741486",
            "marca": "Samsung", "modello": "Galaxy A56 5G",
            "incollato": "QUALCOSA DI SBAGLIATO"})
        self.assertEqual(imeicheck.tac_inseriti().get("35139740"),
                         ("Samsung", "Galaxy A56 5G"))

    def test_il_campo_da_incollare_e_in_pagina(self):
        pagina = self.client.get("/", params={"q": "998877660000000"}).text
        self.assertIn('name="incollato"', pagina)


class TestIlSalvataggioAutomaticoNonSeppellisceIBuoni(_SitoConLogin):
    """La protezione vista dalla parte delle rotte.

    Il salvataggio automatico (ogni mezz'ora) deve fermarsi davanti a un
    crollo di dimensione; «Salva adesso», che preme una persona che ha
    appena guardato la pagina, deve passare oltre.
    """

    def test_salva_adesso_forza(self):
        from core import backup

        visti = {}

        def finto(forza=False):
            visti["forza"] = forza
            return True, "salvato"

        vero = backup.salva
        backup.salva = finto
        try:
            self.client.post("/catalogo/backup/salva")
        finally:
            backup.salva = vero
        self.assertIs(visti.get("forza"), True)

    def test_il_ciclo_automatico_non_forza(self):
        """È il punto: la guardia esiste proprio per quel percorso."""
        import inspect

        from core import backup

        sorgente = inspect.getsource(backup._ciclo_salvataggio)
        self.assertNotIn("forza", sorgente)
        self.assertIn("salva()", sorgente)

    def test_health_dice_com_e_andato_il_ripristino(self):
        """Finora quella riga stava solo in Diagnostica, dietro
        l'accesso: si vedeva solo entrando apposta, che è esattamente
        quello che nessuno fa finché non manca qualcosa."""
        from web.main import STATO_AVVIO

        STATO_AVVIO["archivio esterno"] = "non riuscito: prova"
        try:
            dati = self.client.get("/health").json()
            self.assertEqual(dati.get("archivio_esterno_allavvio"),
                             "non riuscito: prova")
        finally:
            STATO_AVVIO.pop("archivio esterno", None)


class TestParcoSenzaDatiFirmware(_SitoConLogin):
    """«dopo un certo numero di test scompare "Segna test" con il
    calendario», 07/09/2026.

    Non era una questione di numero: spariva sulle righe che dicono «Dati
    firmware non disponibili», cioè sui modelli che nessuna fonte
    pubblica. Il ragionamento di prima era che «Segna test» salva la data
    INSIEME alla versione del momento, e senza dati non c'è niente da
    fotografare — ma mette il secondo scopo davanti al primo. La data del
    test è un dato di chi il telefono l'ha provato, e non dipende da cosa
    pubblica il produttore.
    """

    CHIAVE = "marca ignota|modello che nessuna fonte conosce"

    def setUp(self):
        # `_SitoConLogin.setUp` mette il cookie di sessione: senza questa
        # riga ogni richiesta finisce sulla pagina di login.
        super().setUp()
        from core import storage

        storage.add_to_watchlist(self.CHIAVE, brand="Marca ignota",
                                 model="Modello che nessuna fonte conosce")
        self.addCleanup(lambda: storage.remove_from_watchlist(self.CHIAVE))

    def test_il_calendario_c_e_anche_senza_firmware(self):
        pagina = self.client.get("/parco").text
        self.assertIn("Modello che nessuna fonte conosce", pagina)
        self.assertNotIn("Dati firmware non disponibili", pagina)

    def test_la_data_si_registra_lo_stesso(self):
        from core import storage

        risposta = self.client.post(
            "/parco/segna-test",
            data={"chiave": self.CHIAVE, "data_test": "2026-09-07"},
            follow_redirects=False)
        self.assertEqual(risposta.status_code, 303)
        self.assertIn("test_salvato=1", risposta.headers["location"])
        riferimento = storage.get_test_baselines().get(self.CHIAVE)
        self.assertIsNotNone(riferimento, "la data del test non è stata salvata")
        self.assertTrue(riferimento["tested_at"].startswith("2026-09-07"))

    def test_la_fotografia_resta_vuota_e_lo_dice(self):
        """Non si inventa uno stato software che non si conosce: la
        colonna Stato resta «—», che è la verità."""
        from core import storage

        self.client.post("/parco/segna-test",
                         data={"chiave": self.CHIAVE, "data_test": "2026-09-07"},
                         follow_redirects=False)
        riferimento = storage.get_test_baselines()[self.CHIAVE]
        for campo in ("os_version", "build", "patch_level", "android_version"):
            self.assertIsNone(riferimento[campo], campo)

    def test_una_data_sbagliata_resta_un_errore(self):
        risposta = self.client.post(
            "/parco/segna-test",
            data={"chiave": self.CHIAVE, "data_test": "non-una-data"},
            follow_redirects=False)
        self.assertIn("errore_test=data", risposta.headers["location"])


class TestParcoImpaginato(_SitoConLogin):
    """«magari potresti mettere 20-30 risultati per pagina se può
    aiutare», 07/09/2026.

    Non è solo comodità di lettura: ogni riga porta un modulo con il
    calendario, un `<details>` per la nota e uno per ogni allegato. Su
    cento modelli sono centinaia di controlli in una pagina sola.
    """

    QUANTI = 60

    def setUp(self):
        super().setUp()
        from core import storage

        self.chiavi = [f"prova{n:03d}|modello prova {n:03d}"
                       for n in range(self.QUANTI)]
        for n, chiave in enumerate(self.chiavi):
            storage.add_to_watchlist(chiave, brand="Prova",
                                     model=f"Modello prova {n:03d}")

        def pulisci():
            for chiave in self.chiavi:
                storage.remove_from_watchlist(chiave)

        self.addCleanup(pulisci)

    def test_una_pagina_non_mostra_tutto(self):
        from web.main import PARCO_PER_PAGINA

        self.assertLessEqual(PARCO_PER_PAGINA, 30)
        self.assertGreaterEqual(PARCO_PER_PAGINA, 20)
        pagina = self.client.get("/parco").text
        mostrati = sum(1 for n in range(self.QUANTI)
                       if f"Modello prova {n:03d}" in pagina)
        self.assertEqual(mostrati, PARCO_PER_PAGINA)

    def test_la_seconda_pagina_mostra_i_successivi(self):
        from web.main import PARCO_PER_PAGINA

        prima = self.client.get("/parco").text
        seconda = self.client.get("/parco", params={"pagina": 2}).text
        self.assertIn("Modello prova 000", prima)
        self.assertNotIn("Modello prova 000", seconda)
        self.assertIn(f"Modello prova {PARCO_PER_PAGINA:03d}", seconda)

    def test_una_pagina_fuori_intervallo_si_riporta_dentro(self):
        """Succede tornando indietro dopo aver tolto un modello: meglio
        l'ultima pagina che una tabella vuota."""
        risposta = self.client.get("/parco", params={"pagina": 999})
        self.assertEqual(risposta.status_code, 200)
        self.assertIn("Modello prova", risposta.text)

    def test_la_ricerca_viaggia_con_la_pagina(self):
        """Senza, il primo «Avanti» butterebbe via il filtro appena
        scritto."""
        pagina = self.client.get("/parco", params={"q": "prova"}).text
        self.assertIn("q=prova", pagina)

    def test_il_titolo_dice_quanti_su_quanti(self):
        """Con l'impaginazione il numero di righe disegnate non è più
        quante ne hai, ed era proprio quello che il titolo diceva."""
        pagina = self.client.get("/parco").text
        self.assertIn(f"di {self.QUANTI}", pagina)


class TestScansioneManuale(_SitoConLogin):
    """`POST /scansione` (10/10/2026): dietro login come la pagina che ha
    il tasto, e mai due scansioni a mano a meno di dieci minuti. Prima
    chiunque poteva chiamarla a ripetizione, e ogni chiamata era una
    raffica di richieste ai siti dei produttori."""

    def setUp(self):
        super().setUp()
        import web.main as M

        M._scansione_manuale["avviata"] = 0.0
        self.partite = threading.Event()
        self.chiamate = []

        def finta(auto_notify=True):
            self.chiamate.append(auto_notify)
            self.partite.set()
            return {"skipped": False}

        from unittest.mock import patch

        for bersaglio, valore in (("core.scan.run_scan_isolata", finta),
                                  ("core.storage.last_scan", lambda: None)):
            p = patch(bersaglio, valore)
            p.start()
            self.addCleanup(p.stop)

    def test_senza_login_non_parte(self):
        self.client.cookies.clear()
        risposta = self.client.post("/scansione", follow_redirects=False)
        self.assertEqual(risposta.status_code, 303)
        self.assertTrue(risposta.headers["location"].startswith("/login"))
        self.assertFalse(self.partite.wait(0.3))

    def test_con_login_parte_una_volta_sola(self):
        prima = self.client.post("/scansione", follow_redirects=False)
        self.assertEqual(prima.headers["location"], "/dispositivi?scansione=avviata")
        self.assertTrue(self.partite.wait(5))
        seconda = self.client.post("/scansione", follow_redirects=False)
        self.assertEqual(seconda.headers["location"], "/dispositivi?scansione=recente")
        self.assertEqual(len(self.chiamate), 1)
        self.assertIn("da pochi minuti", self.client.get("/dispositivi?scansione=recente").text)

    def test_una_scansione_appena_finita_basta(self):
        from datetime import datetime, timezone
        from unittest.mock import patch

        adesso = datetime.now(timezone.utc).isoformat()
        with patch("core.storage.last_scan", lambda: {"finished_at": adesso}):
            risposta = self.client.post("/scansione", follow_redirects=False)
        self.assertEqual(risposta.headers["location"], "/dispositivi?scansione=recente")
        self.assertFalse(self.partite.wait(0.3))
