/**
 * Scaffold a locale directory that is complete on the first commit.
 *
 * Copying an existing locale is how packs end up with someone else's author
 * name and version, or missing locale.json entirely -- which makes them
 * uninstallable rather than merely untranslated.
 *
 * Usage: npm run new-locale -- fr_CA --name "French (Canada)" [--direction rtl]
 *                              [--short French] [--date-format d/m/Y] [--author "Name"]
 */
import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { DOMAINS, readPo, merge, writeCatalogue, readPack, isSeries } from './lib.mjs';

const pack = await readPack();

const plurals = JSON.parse(await readFile('scripts/plural-forms.json', 'utf8'));

const argv = process.argv.slice(2);
const locale = argv[0];
if (!locale || !/^[a-z]{2,3}_[A-Za-z]{2,4}$/.test(locale)) {
    console.error('Usage: npm run new-locale -- <locale>  e.g. fr_CA');
    process.exit(1);
}
const flag = (n, d = '') => { const i = argv.indexOf('--' + n); return i > -1 ? argv[i + 1] : d; };

const dir = `src/translations/${locale}`;
try { await access(dir); console.error(`${locale} already exists`); process.exit(1); } catch {}
await mkdir(dir, { recursive: true });

const meta = JSON.parse(await readFile('src/templates/locale.json', 'utf8'));
// Known conventions win over the flags' defaults, so a new locale never inherits
// en_US's date order just because nobody thought to pass --date-format.
const conv = JSON.parse(await readFile('scripts/locale-conventions.json', 'utf8'))[locale] || {};
const name = flag('name', locale);
await writeFile(`${dir}/locale.json`, JSON.stringify({
    ...meta,
    locale_code: locale,
    name,
    short_name: flag('short', conv.short_name || name.split(' ')[0]),
    description: `${name} translation`,
    direction: flag('direction', conv.direction || 'ltr'),
    // A release branch numbers its packs after its series (see check.mjs).
    version: isSeries(pack.series) ? `${pack.series}.0` : '1.0.0',
    ...(pack.requires ? { requires: pack.requires } : {}),
    author_name: flag('author', 'Shopclass community'),
    author_url: 'https://github.com/mindstellar/shopclass-i18n',
    date_format: flag('date-format', conv.date_format || 'd/m/Y'),
    currency_format: conv.currency_format || meta.currency_format,
}, null, 4) + '\n');

// Email templates start as the English set so the locale is installable at once;
// translators overwrite the strings, never the {PLACEHOLDER} tokens.
await writeFile(`${dir}/mail.json`, (await readFile('src/templates/mail.json', 'utf8'))
    .replace(/"language"\s*:\s*"[^"]+"/, `"language": "${locale}"`));

for (const d of DOMAINS) {
    const tpl = await readPo(`src/templates/${d}.pot`);
    // A locale scripts/plural-forms.json does not list yet gets the template's rule
    // and a failing npm run check, which is the prompt to add it there.
    const { catalogue } = merge(tpl, { headers: { Language: locale }, translations: {} },
        { pluralForms: plurals[locale] });
    await writeCatalogue(dir, d, catalogue);
}

console.log(`  created ${dir}`);
console.log('  next: check locale.json (direction, date_format, currency_format), then npm run check');
