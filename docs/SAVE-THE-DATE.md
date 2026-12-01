# Creare un template Save the date per Bespoke Invite

Guida per gli agenti che creano template **Save the date**. Il Save the date è il terzo prodotto, accanto a inviti e planner: si manda prima dell'invito per fissare la data. Ha il suo link (`/i/<link>`), si costruisce nel builder, si pubblica e si traduce come un invito. L'Invito VIP lo include; dalla console si assegna anche da solo.

Questa guida descrive solo ciò che è **diverso** dagli inviti. Tutto il resto vale come in `docs/TEMI.md`: regole non negoziabili, `theme.css`, font, asset, sicurezza dei template, validazione, esportazione ZIP per la console. Leggi prima `docs/TEMI.md` e `docs/MOTORE.md`.

## Com'è fatto un Save the date

- **Una pagina sola**, a tutto schermo, animata. Niente busta, niente scorrimento lungo: è come la sola intestazione di un invito, con il conto alla rovescia incorporato.
- **Un solo blocco**: `savethedate`. Accanto c'è solo il blocco `music` (il pulsante della musica). Nessun altro blocco: il motore li scarta.
- La musica parte al **primo tocco sulla pagina** (i browser non la avviano da soli); il pulsante la ferma e la riprende.
- Il cliente modifica i contenuti nel builder; il builder legge da solo i campi del blocco e quelli che il template dichiara (vedi *Campi del template*).

Riferimento: `themes/velo-d-avorio/` è il primo template Save the date. Copialo come punto di partenza.

## Struttura

```
themes/<id>/
├── theme.json          con "kind": "savethedate"
├── theme.css
├── assets/             immagini, video, svg
└── blocks/
    └── savethedate.html   il markup della pagina (consigliato: senza, vale quello del motore)
```

## theme.json

Come per gli inviti (`engine`, `id`, `name`, `nameEn`, `description`, `descriptionEn`, `models`, `themeColor`, `fonts`, `demo`, `demoEn`, `fixedDemo`, `background`, `backgroundVideo`), più:

- `"kind": "savethedate"` — **obbligatorio**. Senza, il template è un invito.
- `fields` — facoltativo: i campi propri del template (sotto).
- **Niente `envelope`**: il validatore rifiuta un Save the date con la busta.

### Esempi (`demo`)

```json
"demo": {
  "event": { "title": "Giulia & Matteo", "eventDate": "2027-06-12", "eventTime": "17:00", "venue": "Villa delle Rose Bianche", "address": "Via Regina 21, Cernobbio (Como)" },
  "savethedate": { "kicker": "Save the date", "phrase": "Tenetevi liberi…", "place": "Lago di Como", "photo": "assets/coppia.jpg" }
},
"demoEn": { "savethedate": { "phrase": "Keep the date free…", "place": "Lake Como" } }
```

- `demo.savethedate.photo` è anche la **copertina** del template nei caroselli e nelle griglie di scelta: usa una foto bella e verticale.
- I file della demo sono copiati nell'invito del cliente quando lo crea (come per gli inviti): la foto d'esempio resta finché il cliente non la cambia.
- Con `fixedDemo: true` anteprime e demo usano sempre questi dati.

## Il blocco `savethedate`

Campi del motore (il builder li mostra sempre, nell'ordine *Testi*, *Colori*, *Immagini*):

| Chiave | Tipo | Cosa è |
|---|---|---|
| `kicker` | testo | Riga sopra i nomi («Save the date») |
| `phrase` | testo | Frase sotto la data |
| `place` | testo | Luogo (città o location); il wizard lo compila con il luogo dell'evento |
| `photo` | foto | Foto centrale |
| `bgPhoto` | foto | Foto di sfondo |
| `bgVideo` | video | Video di sfondo (muto, in ciclo); se c'è, vale al posto della foto di sfondo |
| `showCountdown` | interruttore | Mostra il conto alla rovescia (acceso di serie) |
| `showCalendar` | interruttore | Mostra «Aggiungi al calendario» (acceso di serie) |
| `calendarLabel` | testo | Testo del pulsante calendario |
| `lookBg`, `lookInk` | colore | Sfondo e testo scelti dal cliente (vuoti = quelli del template) |
| `photoShape`, `photoFit`, `photoFocus` | scelta | Forma, adattamento e centratura della foto (come negli inviti) |

Dati dell'evento disponibili nel template: `{{title}}` (nomi), `{{eventDate}}`, `{{eventTime}}`, `{{venue}}`, `{{address}}`, `{{hosts}}`, `{{date.day}}`, `{{date.month}}`, `{{date.monthShort}}`, `{{date.year}}`, `{{date.weekday}}`, `{{date.long}}`, `{{monogram}}`, le etichette `{{t.*}}` nella lingua della pagina (`t.days`, `t.hours`, `t.minutes`, `t.seconds`, `t.countdownAria`…).

Calendario (`{{calendar}}`, assente se la data non c'è):

- `{{calendar.ics}}` — file .ics (Apple, Outlook, Android): usalo con `download`.
- `{{calendar.google}}` — link di Google Calendar: `target="_blank" rel="noopener"`.

Con l'ora l'evento dura tre ore nel fuso di Roma; senza ora è di tutto il giorno.

### Campi del template (`fields`)

Un template può aggiungere al blocco **fino a 20 campi suoi**: cornici, decorazioni, varianti, colori d'accento. Il builder li legge dal manifest e li mostra da solo, con l'etichetta in italiano o in inglese; BeSpoke AI può modificarli.

```json
"fields": [
  { "key": "frameShape", "label": "Forma della cornice", "labelEn": "Frame shape", "type": "choice", "group": "Stile", "default": "arch",
    "options": [{ "value": "arch", "label": "Arco" }, { "value": "oval", "label": "Ovale" }] },
  { "key": "florals", "label": "Fiori agli angoli", "labelEn": "Florals in the corners", "type": "toggle", "default": true },
  { "key": "accent", "label": "Colore d'accento", "labelEn": "Accent colour", "type": "color", "default": "" }
]
```

Regole (il validatore le controlla):

- `key`: lettere e numeri, inizia con una minuscola, non riservata, diversa dai campi del motore (tabella sopra) e dalle altre chiavi.
- `type`: `text`, `longtext`, `toggle`, `color`, `choice`, `photo`.
- `label` e `labelEn` obbligatori (fino a 60 caratteri). `group` facoltativo («Stile» di serie).
- `choice`: almeno due `options` `{ value, label }`; `value` con le stesse regole della chiave. `default` deve essere una delle opzioni.
- `color`: `default` `#RRGGBB` oppure vuoto (= colore del template). `toggle`: `true` o `false`. `text`: `max` facoltativo (120 di serie, fino a 400).
- Nel template il valore si legge come gli altri: `{{frameShape}}`, `{{#florals}}…{{/florals}}`, `{{#accent}}style="--accent:{{accent}}"{{/accent}}`.

Usa i campi per **variazioni pensate** (forma della cornice, decorazione sì/no, una tinta), non per ricostruire un editor grafico: ogni campo deve dare un risultato bello con qualunque valore.

## `blocks/savethedate.html`

Parti da `engine/blocks/savethedate.html` (il markup di serie) o da quello di `velo-d-avorio`. Stesse regole delle sostituzioni di blocco degli inviti: niente `<script>`, niente `<style>`, niente gestori `on…=`. Gli attributi `style="--var:…"` con valori del cliente (colori, già validati `#RRGGBB`) sono ammessi.

Elementi e attributi che il runtime usa (non cambiarli):

- **Conto alla rovescia**: un contenitore `data-countdown="{{eventDate}}T{{eventTime}}"` con figli `data-cd="days|hours|minutes|seconds"` (e, se vuoi, `data-cd-block="…"` sui riquadri). Mettilo dentro `{{#showCountdown}}…{{/showCountdown}}`.
- **Animazioni d'ingresso**: `data-anim="fadein|fadeinup|zoomin|fadeinright"` con `style="--d:.3s"` per il ritardo. Tutto entra in sequenza all'apertura: nomi, foto, data, conto alla rovescia, calendario. Con «riduci movimento» il motore le spegne.
- **Video di sfondo**: `<video … autoplay muted loop playsinline src="{{bgVideo}}">` dentro `{{#bgVideo}}`; foto di sfondo dentro `{{^bgVideo}}{{#bgPhoto}}…{{/bgPhoto}}{{/bgVideo}}`.
- Classi suggerite: `std`, `std-inner`, `std-kicker`, `std-photo`, `std-names`, `std-date`, `std-place`, `std-phrase`, `std-countdown`, `std-calendar`, `std-btn`. Il motore non le stila: le stila il tuo `theme.css`.

## theme.css

- La pagina deve stare **in uno schermo** di telefono (390×844) senza scorrere, con la foto, i nomi, la data e il conto alla rovescia; su desktop centrata, con aria. Usa `min-height:100svh` e `display:grid; place-items:center` sul blocco.
- Stila anche il **pulsante della musica** (`.music-toggle`, fisso in basso a destra) e lo stato dei testi vuoti: un campo svuotato dal cliente non deve lasciare riquadri o bordi vuoti.
- Il pulsante del calendario deve essere ben visibile ma non dominare; il link Google è secondario.
- Rispetta `prefers-reduced-motion`.

## Validazione e prova

```
npm run validate-theme -w @inviteme/api -- themes/<id>
npm run preview-theme -w @inviteme/api -- --theme <id>
```

Poi, nella console (voce «Template Save the date»): carica lo ZIP, apri l'anteprima, attiva il template. Assegna a un cliente di prova un **Save the date** (scheda cliente → «Assegna un acquisto»), attivalo scegliendo il tuo template, compila il wizard (lingua, nomi, data, luogo), prova nel builder ogni campo, svuota i testi, cambia foto e colori, pubblica e apri il link su telefono: conto alla rovescia che scorre, «Aggiungi al calendario» che scarica l'evento, musica al primo tocco.

## Esportare il template per la console (ZIP)

Un template finito si installa dalla console, voce **Template Save the date → Carica un template Save the date**, senza rilascio. Lo ZIP passa dallo stesso validatore di `validate-theme`; se va bene il server lo installa in `themes/<id>/`. Il template nuovo nasce **disattivato**: aprine l'anteprima e poi attivalo dalla stessa voce.

Formato (le regole sono le stesse degli inviti, `docs/TEMI.md` → «Formato esatto»):

```
<id>.zip
└── <id>/
    ├── theme.json            "id" uguale al nome della cartella, "kind": "savethedate"
    ├── theme.css
    ├── assets/               solo file (jpg, jpeg, png, webp, gif, avif, svg, mp4, webm, mp3, m4a, ogg), niente sottocartelle
    └── blocks/
        └── savethedate.html  facoltativo ma consigliato
```

Comandi, dalla radice del progetto:

```bash
npm run validate-theme -w @inviteme/api -- themes/<id>      # deve passare senza errori
cd themes
zip -r -X ../<id>.zip <id> -x '*.DS_Store' -x '__MACOSX/*' -x '*/._*'
unzip -l ../<id>.zip                                          # solo <id>/theme.json, theme.css, assets/…, blocks/…
cd ..
npm run check-theme-zip -w @inviteme/api -- <id>.zip          # stesso controllo della console: deve dire OK
```

Senza `zip`: `cd themes && python3 -c "import shutil; shutil.make_archive('../<id>', 'zip', '.', '<id>')"`.

Errori frequenti: `kind` mancante (il template finisce tra gli inviti), `envelope` presente (rifiutato), campi in `fields` con chiavi già usate dal blocco o senza `labelEn`, file in sottocartelle di `assets/`, `id` diverso dal nome della cartella. Stesso `id` di un template esistente = sostituzione (la console chiede conferma).

## Checklist

- [ ] `"kind": "savethedate"`, niente `envelope`, `nameEn`/`descriptionEn`/`demoEn` presenti.
- [ ] `demo.savethedate.photo` verticale e bella: è anche la copertina del template.
- [ ] Una sola schermata su telefono, nessun testo tagliato con nomi lunghi («Maria Francesca & Giovanni Battista»).
- [ ] Ogni campo dichiarato in `fields` funziona con ogni valore; testi vuoti senza riquadri vuoti.
- [ ] Conto alla rovescia, calendario e musica funzionanti; animazioni spente con «riduci movimento».
- [ ] Validatore pulito.
