# ShopClass translations

Every language ShopClass ships in. ShopClass fetches from this repository when you pick a
language during install and from **Settings → Languages** afterwards, so a translation
merged here reaches sites without waiting for a ShopClass release.

Translations for **ShopClass 6.2 and later**. Earlier Osclass-era translations live in
[i10n-osclass](https://github.com/mindstellar/i10n-osclass) and are not updated.

## Layout

```
src/templates/          the English source, generated from Shopclass, do not hand-edit
  core.pot              admin and core strings
  messages.pot          user-facing messages
  theme.pot             bundled theme strings
  mail.json             the 21 email templates
  locale.json           metadata skeleton
src/translations/<locale>/
  core.po  core.mo      one catalogue per domain, .po is the source, .mo is compiled
  messages.po/.mo
  theme.po/.mo
  mail.json             email templates for this language
  locale.json           name, direction, date and currency format
locale_list.json        generated index of every locale here
```

`develop` serves prereleases. `master` serves stable releases, with one pack per core
series. Which branch a site reads follows the version it runs.

## Branches

```
develop          translators' branch: Crowdin, templates from Shopclass develop
release/7.1      the 7.1 pack: Shopclass 7.1 templates, requires 7.1.0
release/7.0      the 7.0 pack: Shopclass 7.0 templates, requires 7.0.0
master           built from the release branches, never edited by hand
```

**All translation work happens on `develop`.** ShopClass publishes its templates there whenever
its own `develop` changes them, Crowdin reads and writes it, and version bumps and re-merges run
there.

**Each core series has a `release/<series>` branch**, listed in `develop`'s `pack.json`
(`releases`). It holds that series' own templates, so a pack never carries strings its core
does not use, and never misses ones it does. `sync-releases.yml` copies every translation
`develop` has into each release branch after each push. A string `develop` no longer has keeps
the release's own translation. Release packs are numbered after their series (`7.1.x`).

**`master` is built from the release branches** by `publish.yml` (`scripts/publish.mjs`):

- `src/<series>/` holds each release branch's pack as it stands. `locale_list.json` lists them
  as `versions` items, and Shopclass 7.1.2 and 7.0.24 install the newest one whose `requires`
  fits the core.
- `src/translations/` is a plain pack for older cores, which ignore `versions`. It has every
  series' strings, each with the newest series' translation, and only the mail templates every
  series sends. It keeps its `1.0.x` numbering, below every series pack.

**`requires`** comes from each branch's `pack.json`. `npm run build-list` writes it into every
`locale.json`, and `npm run check` refuses a pack that disagrees. There is no `requires_php`:
a pack is text, and core already checks PHP itself.

**A new core series** (say 7.2): create `release/7.2` from `develop`, set its `pack.json`
(`"series": "7.2"`, `"requires": "7.2.0"`), take the templates from the Shopclass tag, number
each `locale.json` `7.2.1`, run `npm run merge` and `npm run build-list`, then add `"7.2"` to
`releases` in `develop`'s `pack.json`. Drop a series from that list to stop publishing it.

## Translating

Translation happens on Crowdin: **https://crowdin.com/project/shopclass**. Nothing to clone,
nothing to install.

1. Open the project and sign in. Anyone can join; pick your language from the list.
2. Open a file and translate. `core` is the admin panel, `messages` the notices people see,
   `theme` the public site, `mail.json` the 21 emails ShopClass sends.
3. Leave it. Your work is saved as you go, and reaches this repository on its own.

New English strings appear on Crowdin as soon as ShopClass changes them, so a language can be
ready before the release that needs it.

### What to keep

- **Placeholders stay exactly as they are**: `%s`, `%d`, `%1$s`, `{WEB_TITLE}`, `{ITEM_URL}`.
  ShopClass puts real values there. You may move them within the sentence; `%s` and `%d` without
  a number must keep their order. A lost `{ITEM_URL}` raises no error. It sends a mail with the
  link missing.
- **HTML stays**: translate the words between the tags, not the tags or their links.
- **Plural forms**: Crowdin shows one box per form your language uses, and says which counts each
  one covers. Russian's second box is for 2–4, not for everything above one. Fill every box.
- Product names (ShopClass, PHP, cron, SMTP) stay as they are.

### How your work reaches a site

Crowdin opens a pull request into `develop` here, roughly hourly. Once it is merged, prerelease
sites fetch from `develop`, and the release branches and `master` follow on their own within
minutes, so stable sites get it too.

### Prefer working in the files?

Open a pull request against `develop`: edit the `.po` for your language and run
`npm run merge -- <locale>` to recompile the `.mo`. It is sent up to Crowdin after the merge by
`crowdin-upload.yml`. Crowdin imports translations from this repository only once, so without
that its next pull request would undo your change.

Never edit anything in `src/templates/`. It is generated from the ShopClass source; changes
there are overwritten on the next sync.

### A missing language

If your language is not on the list, open an issue and it will be added. See
*Adding a language* below for what a new locale needs.

## Dates, currency and language names

`scripts/locale-conventions.json` decides `short_name`, `direction`, `date_format` and
`currency_format`; `npm run conventions` writes them into every `locale.json`. Editing a
`locale.json` alone therefore does not last: the next run puts the convention back, which
is what stopped five locales printing American date order.

If a format is wrong for your language, say so in a pull request. Either change
`scripts/locale-conventions.json` directly, or change your `locale.json` and run:

```bash
npm run conventions -- --adopt de_DE
```

which copies what your `locale.json` now says into the conventions file, where it sticks.
While the two disagree, `npm run check` reports it rather than letting the difference
vanish silently.

Language names stay in English: the picker they appear in is the English-speaking admin's.

## Adding a language

```bash
npm install
npm run new-locale -- fr_CA --name "French (Canada)"
```

Options: `--short` (menu label), `--direction ltr|rtl`, `--date-format`, `--author`.

That creates `src/translations/fr_CA/` complete: metadata, email templates, and empty
catalogues for all three domains. Then:

1. Open `src/translations/fr_CA/locale.json` and check `direction`, `date_format` and
   `currency_format`. These decide how dates and prices render, and the defaults are a
   guess.
2. Translate the `.po` files, or push the branch and let Crowdin pick the language up.
3. Run `npm run build-list` to add it to `locale_list.json`.
4. Run `npm run check`.

Copying another language's folder is the one thing not to do: it carries that language's
`locale_code`, author and version, and packs assembled that way have shipped missing
`locale.json` entirely, which makes them impossible to install rather than merely
incomplete.

## Email templates

`mail.json` holds 21 templates. Translate the text freely, but keep every `{PLACEHOLDER}`
exactly as it appears in the English source: ShopClass substitutes real values for them
when it sends. Dropping `{ITEM_URL}` does not raise an error. It sends a mail with the
link missing.

Only `s_title` and `s_description` are translated. The `fk_i_page_id` and `s_internal_name`
fields are hidden in Crowdin, and the `language` field is set from the folder name by
`npm run conventions`. ShopClass refuses a pack whose `mail.json` language disagrees with
its folder, and that is not something to ask a translator for.

`npm run check` reports any placeholder that has gone astray.

## Keeping up with ShopClass

When ShopClass adds strings, the templates here are refreshed and every language re-merged:

```bash
npm run merge
```

Existing translations survive wherever the English string is unchanged; new strings appear
untranslated. Strings ShopClass has removed are dropped.

## Versions

`locale.json` carries a version, and ShopClass compares it against the one a site
installed to decide whether to offer an update. It is bumped automatically: a push that
changes a language's files bumps that language's patch version and rebuilds
`locale_list.json`. Nothing needs editing by hand, and a version only moves when the
content under it did.

## Display conventions

`scripts/locale-conventions.json` records the date order, currency placement and writing
direction for each language. `npm run new-locale` seeds from it, and `npm run conventions`
brings every existing `locale.json` back in line after it is edited.

This file exists because the defaults were wrong for years: German, Czech, Danish, Greek
and Catalan all printed dates as `m/d/Y`, inherited from the English pack they were copied
from.

## Checks

```bash
npm run check
```

Fails on anything that makes a language uninstallable: a missing `locale.json`, a
`locale_code` that disagrees with its folder, malformed JSON, a missing email template.
Reports, without failing, placeholders a translation has lost, since correcting those is a
translator's call.

## Licence

GPL-3.0-or-later, matching ShopClass.
