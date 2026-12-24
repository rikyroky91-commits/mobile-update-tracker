# Passaggio consegne: revisione del 24/12/2026

Ramo `claude/revisione-dicembre-2026`, partito da `main` 953e56b. Suite Python: 1945 test
e 641 subtest verdi in locale (3.13). Test Node e nel browser: li fa la CI.

## Difetti corretti

1. **Cataloghi congelati in produzione.** Indice TAC, codici modello e schede avevano una
   scadenza, controllata però solo al caricamento. Su Oracle il processo vive da un deploy
   al successivo, quindi risponde coi dati dell’ultimo riavvio (l’ultimo deploy su `main` è del 15/11: dedotto, non letto da `/health`). Ora `_rinfresca_i_cataloghi`
   (`web/main.py`) li rinnova ogni 24 ore, con i download fuori dal lucchetto.
   Dipende da `PRERISCALDA_CATALOGHI` e `PRERISCALDA_CONTINUO`, accesi su Oracle.
2. **Motorola irraggiungibile = una richiesta a ogni codice XT.** Dopo un guasto
   `modelcodes.resolve` rifaceva il download ogni volta, col lucchetto in mano. Misurato
   qui: oltre 300 secondi contro 1,3. Stessa correzione per il catalogo aziendale Google.
3. **Schede tecniche spente fino al riavvio** dopo un solo download fallito.
4. **versus.com**: un errore di rete si ricordava per 7 giorni come «scheda inesistente».
5. **Build Pixel beta sfasate**: l'elenco dei nomi si fermava al Pixel 10; con 11 e 10a in
   pagina le build slittavano sui telefoni sbagliati. Ora si accoppiano per codename.
6. **Build Samsung del 2027**: la tabella degli anni finiva alla Z del 2026, e una build
   di gennaio sarebbe risultata più vecchia di tutte. Si ricomincia dalla A.
   **Ipotesi**: Samsung non l'ha confermato; da controllare sulla prima build di gennaio.
7. **Parco**: un campo prima ignoto e ora noto faceva scattare «da ritestare».
8. **IMEI con la marca sbagliata** (SECUMORE G05 → moto g05): unito il lavoro del ramo
   `claude/quirky-maxwell-y497ap`, mai arrivato su `main`.
9. **Test**: cinque erano rossi da soli per date scritte a mano (la CI di `main` lo
   sarebbe stata al prossimo push); con un proxy locale la suite usciva in rete.

## IMEI e schede, misurati

Su 9.478 TAC nuovi delle marche principali. Schede Samsung trovate, su 2.324: 543 → 929.
«Galaxy A55 5G», «A56 5G», «S23 5G» non trovavano la scheda, perché GSMArena toglie il «5G»;
«Galaxy A07» prendeva quella della 5G con un altro processore. Su tutto il database sono
3.388 TAC con la scheda in più e 522 con quella giusta al posto della gemella.
La strada dei codici è ristretta apposta (`specs._corretta_dai_codici`): lasciata libera
cambiava «Moto X4» in «Moto Z2 Force».

Riconosciuti anche i codici Google (GBC0H → Pixel 11 Pro XL), i nomi in codice Motorola
quando accanto c'è il codice XT, e l'anno quando fa parte del nome («Moto G Play (2024)»).

## Non verificato

- `doc.samsungmobile.com` e versus.com per le marche del mirror: raggiungibili solo dal
  server vero. Dopo il deploy provare «Galaxy S24» (deve comparire «uscito il») e
  «Galaxy Z Flip8» (scheda).
- La lettera dell'anno 2027 di Samsung.
- Le frasi nuove della scheda non sono nel dizionario di `lingue.js`: in EN/ES/FR/DE
  restano in italiano.

## Resta aperto

realme, HONOR e vivo: nessuna fonte ufficiale della build corrente. Schede HONOR e realme
solo dai ripieghi in rete. IMEI Check Pro: manca ancora la chiave.
