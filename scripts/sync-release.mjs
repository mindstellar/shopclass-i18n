/**
 * Bring develop's translations into a release branch.
 *
 * Translators work on develop only (Crowdin reads and writes it), but each core
 * series keeps its own pack on release/<series>, built against that series' own
 * templates. This copies every translation develop has for a string the release
 * still uses. A string develop no longer has keeps the release's own translation,
 * so a release never loses text because develop moved on.
 *
 * Run it in a checkout of the release branch, with develop fetched:
 *
 *   node scripts/sync-release.mjs [--from origin/develop]
 *
 * then npm run merge, npm run check, node scripts/bump.mjs --since HEAD and
 * npm run build-list, as .github/workflows/sync-releases.yml does.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import gettextParser from 'gettext-parser';
import {
    DOMAINS, merge, placeholderProblems, readPack, readPo, withUtf8Header,
    writeCatalogue, writeMail, isSeries,
} from './lib.mjs';

const argv = process.argv.slice(2);
const fromAt = argv.indexOf('--from');
const FROM = fromAt > -1 ? argv[fromAt + 1] : 'origin/develop';
const TRANS = 'src/translations';

const pack = await readPack();
if (!isSeries(pack.series)) {
    console.error(`pack.json series is "${pack.series}": run this on a release/<series> branch`);
    process.exit(1);
}

const show = (path) => {
    try { return execFileSync('git', ['show', `${FROM}:${path}`], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { return null; }
};
const parsePo = (buf) => gettextParser.po.parse(withUtf8Header(buf), 'utf-8');
const filled = (e) => (e?.msgstr || []).some((s) => s);

// Theme strings belong to the themes, not to a core series, so every release takes
// develop's. Core and mail templates stay the release's own.
const theme = show('src/templates/theme.pot');
if (theme) await writeFile('src/templates/theme.pot', theme);

const plurals = JSON.parse(await readFile('scripts/plural-forms.json', 'utf8'));
const templates = {};
for (const d of DOMAINS) templates[d] = await readPo(`src/templates/${d}.pot`);
const mailTpl = JSON.parse(await readFile('src/templates/mail.json', 'utf8'));

const devLocales = execFileSync('git', ['ls-tree', '--name-only', `${FROM}:${TRANS}`], { encoding: 'utf8' })
    .split('\n').filter(Boolean);

let took = 0, added = 0;
for (const locale of devLocales) {
    const dir = `${TRANS}/${locale}`;
    const devMetaBuf = show(`${dir}/locale.json`);
    if (!devMetaBuf) continue;
    const devMeta = JSON.parse(devMetaBuf.toString());

    // A language added on develop arrives here too, numbered for this series.
    let meta;
    if (existsSync(`${dir}/locale.json`)) {
        meta = JSON.parse(await readFile(`${dir}/locale.json`, 'utf8'));
    } else {
        await mkdir(dir, { recursive: true });
        meta = { version: `${pack.series}.0` };
        added++;
    }
    // Everything a maintainer sets on develop (names, formats, stop words) applies to
    // every series; the version and requires are this branch's own.
    const nextMeta = { ...devMeta, version: meta.version };
    if (pack.requires) nextMeta.requires = pack.requires; else delete nextMeta.requires;
    await writeFile(`${dir}/locale.json`, JSON.stringify(nextMeta, null, 4) + '\n');

    for (const d of DOMAINS) {
        const devBuf = show(`${dir}/${d}.po`);
        const dev = devBuf ? parsePo(devBuf) : { translations: {} };
        const mine = existsSync(`${dir}/${d}.po`) ? await readPo(`${dir}/${d}.po`) : { headers: { Language: locale }, translations: {} };
        const { catalogue } = merge(templates[d], mine, { pluralForms: plurals[locale] });
        let n = 0;
        for (const [ctx, entries] of Object.entries(catalogue.translations)) {
            for (const [msgid, e] of Object.entries(entries)) {
                if (!msgid) continue;
                const o = dev.translations?.[ctx]?.[msgid];
                if (!filled(o)) continue;
                // Same number of plural forms, and nothing a sprintf call would choke on.
                if (o.msgstr.length !== e.msgstr.length) continue;
                const sources = e.msgid_plural ? [msgid, e.msgid_plural] : [msgid];
                if (o.msgstr.some((s) => s && placeholderProblems(sources, s).length)) continue;
                if (o.msgstr.join('\u0001') === e.msgstr.join('\u0001')) continue;
                e.msgstr = [...o.msgstr];
                n++;
            }
        }
        await writeCatalogue(dir, d, catalogue);
        took += n;
    }

    // Mail is matched by internal name: the same id can be another page on another
    // series. develop's text counts only where it is translated, not the English.
    const devMailBuf = show(`${dir}/mail.json`);
    const devMailTplBuf = show('src/templates/mail.json');
    const devMail = devMailBuf ? JSON.parse(devMailBuf.toString()) : { template: [] };
    const devMailTpl = devMailTplBuf ? JSON.parse(devMailTplBuf.toString()) : { template: [] };
    const english = new Map(devMailTpl.template.map((t) => [t.s_internal_name, t]));
    const theirs = new Map(devMail.template.map((t) => [t.s_internal_name, t]));
    const mineMail = existsSync(`${dir}/mail.json`) ? JSON.parse(await readFile(`${dir}/mail.json`, 'utf8')) : { template: [] };
    const ours = new Map(mineMail.template.map((t) => [t.s_internal_name, t]));
    const template = mailTpl.template.map((src) => {
        const t = theirs.get(src.s_internal_name), en = english.get(src.s_internal_name);
        const translated = t && en && (t.s_title !== en.s_title || t.s_description !== en.s_description);
        const pick = translated ? t : (ours.get(src.s_internal_name) || t || src);
        return {
            fk_i_page_id: src.fk_i_page_id,
            s_internal_name: src.s_internal_name,
            s_title: pick.s_title ?? src.s_title,
            s_description: pick.s_description ?? src.s_description,
        };
    });
    await writeMail(dir, { language: locale, template });
}

console.log(`  ${pack.series}: took ${took} translation(s) from ${FROM}${added ? `, added ${added} locale(s)` : ''}`);
