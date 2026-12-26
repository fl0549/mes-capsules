# Mes Capsules

A small offline web app (in French) for champagne cap collectors: photograph a cap, crop it round, file it in an album, track doubles and wanted caps.

Plain HTML, CSS and ES modules. No framework, no build step, no backend, no analytics, no third-party request. Everything is stored in IndexedDB on the device.

## Run it

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000>. A service worker needs HTTPS or `localhost`.

## Publish it

```sh
node scripts/stamp.mjs
```

This rewrites the version in `sw.js` from the content of the shipped files, so installed apps notice the update. Then serve the folder over HTTPS. All URLs are relative, so a subpath works.

On iOS, Safari and the installed home screen app have separate storage: install first, then add caps.

## Backup file

A ZIP with `collection.json`, `referentiel.jsonl` (the price catalogue, one entry per line), `photos/` and `miniatures/`. It is checked in full before anything is written, and the switch happens in one transaction. Older files without a catalogue can still be imported; the current catalogue is then kept.

## Price catalogue (Référentiel)

The app ships with no price data. Entries come from the cap form, from the catalogue screen, or from a CSV file.

| Column | Required | Example | Also accepted as |
| --- | --- | --- | --- |
| `maison` | yes | `Maison Exemple` | `producteur`, `marque`, `champagne` |
| `numero` | yes | `12`, `2.a`, `NR` | `n°`, `num`, `n° lambert`, `lambert` |
| `description` | no | `Fond rouge` | `designation`, `libelle`, `nom` |
| `couleur` | no | `or et noir` | `couleurs` |
| `cote` | no | `3,50` | `prix`, `valeur`, `cote (€)` |
| `edition` | no | `Lambert 2024` | `source` |

```csv
maison;numero;description;couleur;cote;edition
Maison Exemple;2.a;"Couronne ""royale""; bord strié";or;3,50;Lambert 2024
```

- The first line names the columns, in any order. Accents and case are ignored, other columns are skipped.
- UTF-8 with or without BOM (Windows-1252 is tried when UTF-8 fails). Separator: comma, semicolon or tab. With a comma separator, quote decimal commas: `"3,50"`.
- An entry is identified by house and number, ignoring accents, case and spaces. `2.a`, `2a` and `02a` are the same number, `1.1` and `11` are not.
- A new edition replaces the cote and moves the previous one to the history. An older edition only completes the history. Empty cells never erase anything.
- Rows without a house or number, with an unreadable cote, or repeated in the file are rejected and listed. A preview comes before any write, and the import is all or nothing.

## Fonts

Young Serif and Atkinson Hyperlegible Next, both under the SIL Open Font License (see `fonts/`).
