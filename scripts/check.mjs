/**
 * What makes a locale shippable.
 *
 * A pack can be missing locale.json and still look fine in a listing -- but the
 * installer reads that file to write t_locale, so without it the locale cannot be
 * installed at all. Likewise a mail template that has lost a {PLACEHOLDER} sends a
 * mail with a dead link and says nothing. Both fail silently, so they are checked.
 *
 * Usage: npm run check                 every pack on this branch
 *        npm run check -- --root src   one pack: <root>/templates and <root>/translations
 *
 * A branch holds one pack under src/, and master also holds one per core series
 * under src/<series>/ (see scripts/publish.mjs). Each is checked against its own
 * templates and its own pack.json.
 */
import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { htmlProblems, placeholderProblems, readPo, readPack, isSeries } from './lib.mjs';

const argv = process.argv.slice(2);
const rootAt = argv.indexOf('--root');
if (rootAt < 0) {
    const roots = ['src', ...(await readdir('src', { withFileTypes: true }))
        .filter((d) => d.isDirectory() && isSeries(d.name)).map((d) => `src/${d.name}`).sort()];
    let failed = false;
    for (const root of roots) {
        if (roots.length > 1) console.log(`\n== ${root}`);
        const r = spawnSync(process.execPath, [process.argv[1], '--root', root], { stdio: 'inherit' });
        failed ||= r.status !== 0;
    }
    process.exit(failed ? 1 : 0);
}
const ROOT = argv[rootAt + 1];
const TRANS = `${ROOT}/translations`;
// The root pack's settings live at the repository root; a series pack published to
// master carries its release branch's pack.json beside its translations.
const pack = await readPack(ROOT === 'src' ? 'pack.json' : `${ROOT}/pack.json`);
const REQUIRED = ['locale.json', 'mail.json', 'core.po', 'messages.po', 'theme.po'];

const srcMail = JSON.parse(await readFile(`${ROOT}/templates/mail.json`, 'utf8'));
const plurals = JSON.parse(await readFile('scripts/plural-forms.json', 'utf8'));
const conventions = JSON.parse(await readFile('scripts/locale-conventions.json', 'utf8'));
const wanted = new Map(srcMail.template.map((t) => [t.fk_i_page_id, t]));
const tokens = (s) => new Set((String(s).match(/{[A-Z_]+}/g) || []));

// Structural problems make a locale uninstallable, so they fail the build. A lost
// placeholder is a defect too, but it is someone's translation choice to correct --
// reported, not overridden, and never silently rewritten here.
let failures = 0, warnings = 0;
const fail = (locale, msg) => { console.log(`  FAIL ${locale}: ${msg}`); failures++; };
const warn = (locale, msg) => { console.log(`  WARN ${locale}: ${msg}`); warnings++; };

const locales = (await readdir(TRANS, { withFileTypes: true }))
    .filter((d) => d.isDirectory()).map((d) => d.name).sort();

for (const locale of locales) {
    const dir = `${TRANS}/${locale}`;

    for (const f of REQUIRED) {
        if (!existsSync(`${dir}/${f}`)) fail(locale, `missing ${f}`);
    }
    if (!existsSync(`${dir}/locale.json`)) continue;

    let meta;
    try { meta = JSON.parse(await readFile(`${dir}/locale.json`, 'utf8')); }
    catch (e) { fail(locale, `locale.json is not valid JSON`); continue; }

    if (meta.locale_code !== locale) {
        fail(locale, `locale.json says locale_code "${meta.locale_code}"`);
    }
    for (const k of ['name', 'short_name', 'direction', 'date_format', 'currency_format']) {
        if (!meta[k]) fail(locale, `locale.json missing ${k}`);
    }
    if (meta.direction && !['ltr', 'rtl'].includes(meta.direction)) {
        fail(locale, `direction "${meta.direction}" is not ltr or rtl`);
    }

    // Shopclass 7.1.2 and 7.0.24 refuse a pack whose "requires" is newer than the
    // core, so a stray value here hides the language from the sites it was meant for.
    // pack.json decides it for the whole branch; build-list.mjs writes it.
    if ((meta.requires ?? null) !== (pack.requires ?? null)) {
        fail(locale, `locale.json requires "${meta.requires ?? ''}" but pack.json says "${pack.requires ?? ''}" (run npm run build-list)`);
    }
    // A series pack is numbered after its series, so 7.1's packs always sort above
    // 7.0's and above the plain 1.0.x pack that older cores read: core offers the
    // newest version that fits.
    if (isSeries(pack.series) && !String(meta.version).startsWith(`${pack.series}.`)) {
        fail(locale, `version ${meta.version} is not numbered for series ${pack.series}`);
    }

    // scripts/locale-conventions.json decides these, and apply-conventions.mjs writes
    // them back on its next run -- so a correction made here alone disappears without
    // a word. Reported while the two disagree: either the conventions file is wrong
    // and should adopt this (npm run conventions -- --adopt <locale>), or this is.
    const want = conventions[locale];
    for (const key of want ? ['short_name', 'direction', 'date_format', 'currency_format'] : []) {
        if (meta[key] !== want[key]) {
            warn(locale, `locale.json ${key} is ${JSON.stringify(meta[key])}, conventions say ${JSON.stringify(want[key])}`);
        }
    }

    // UTF-8 read as Latin-1 leaves a recognisable trail. It is worth failing on:
    // the file still parses, still merges, and only shows up as mojibake on someone
    // else's site -- which is how "fur" reached German users as "fÃ¼r" for years.
    for (const domain of ['core', 'messages', 'theme']) {
        const po = `${dir}/${domain}.po`;
        if (!existsSync(po)) continue;
        const text = await readFile(po, 'utf8');
        const hits = text.match(/[\u00c3\u00c2][\u0080-\u00bf]/g);
        if (hits) {
            fail(locale, `${domain}.po looks mis-encoded (${hits.length} sequences, e.g. "${hits[0]}")`);
        }
    }

    // A catalogue whose header asks for three forms but holds two renders the wrong
    // form for "2 объявления" and says nothing about it, so the count is checked
    // rather than trusted. The header itself is owned by scripts/plural-forms.json.
    const wantPlural = plurals[locale];
    for (const domain of ['core', 'messages', 'theme']) {
        const po = `${dir}/${domain}.po`;
        if (!existsSync(po)) continue;
        const cat = await readPo(po);
        const header = cat.headers['plural-forms'] || cat.headers['Plural-Forms'] || '';
        if (wantPlural && header !== wantPlural) {
            fail(locale, `${domain}.po plural header is "${header || 'missing'}", expected "${wantPlural}"`);
            continue;
        }
        const n = Number((/nplurals\s*=\s*(\d+)/.exec(header) || [])[1]) || 2;
        let wrong = 0, blank = 0;
        for (const group of Object.values(cat.translations)) {
            for (const [msgid, e] of Object.entries(group)) {
                if (!msgid || !e.msgid_plural) continue;
                if (e.msgstr.length !== n) wrong++;
                else if (e.msgstr.some((s) => s !== '') && e.msgstr.some((s) => s === '')) blank++;
            }
        }
        if (wrong) fail(locale, `${domain}.po has ${wrong} plural entr${wrong === 1 ? 'y' : 'ies'} without ${n} form(s)`);
        if (blank) warn(locale, `${domain}.po has ${blank} plural entr${blank === 1 ? 'y' : 'ies'} with some forms still empty`);

        // Shopclass hands these strings to sprintf. A translation asking for more
        // arguments than its source throws ArgumentCountError on PHP 8 and takes the
        // page down in that locale alone, so it blocks; one asking for fewer only
        // reads badly, so it is reported. Machine translation is what made this worth
        // checking: it rewrote "%%" as "٪٪" and as "% " -- the second of which reads
        // as %d to sprintf -- and Crowdin's own variables check saw nothing wrong.
        const over = [], under = [];
        for (const group of Object.values(cat.translations)) {
            for (const [msgid, e] of Object.entries(group)) {
                if (!msgid) continue;
                for (const [i, str] of (e.msgstr || []).entries()) {
                    if (!str) continue;
                    const sources = e.msgid_plural ? [msgid, e.msgid_plural] : [msgid];
                    for (const problem of placeholderProblems(sources, str)) {
                        (problem.severity === 'fail' ? over : under)
                            .push(`"${msgid.slice(0, 48)}" ${problem.detail}`);
                    }
                }
            }
        }
        for (const line of over.slice(0, 5)) fail(locale, `${domain}.po ${line}`);
        if (over.length > 5) fail(locale, `${domain}.po and ${over.length - 5} more like it`);
        if (under.length) warn(locale, `${domain}.po drops a placeholder in ${under.length} string(s), e.g. ${under[0]}`);
    }

    if (!existsSync(`${dir}/mail.json`)) continue;
    let mail;
    try { mail = JSON.parse(await readFile(`${dir}/mail.json`, 'utf8')); }
    catch { fail(locale, 'mail.json is not valid JSON'); continue; }

    if (mail.language !== locale) fail(locale, `mail.json language is "${mail.language}"`);
    const got = new Map((mail.template || []).map((t) => [t.fk_i_page_id, t]));

    // An entry the template has dropped is not harmless padding. crowdin.yml matches
    // these strings by their position in the array ($.template[*].s_description), so
    // a file one entry longer than the source puts every later position out of step:
    // the last template comes back holding the one before it and the real last one is
    // gone. That is how 30 locales lost email_warn_expiration, and why the count is
    // checked in both directions rather than only for what is missing.
    for (const id of got.keys()) {
        if (!wanted.has(id)) {
            fail(locale, `mail.json has template ${id} (${got.get(id).s_internal_name}), which the template dropped`);
        }
    }

    for (const [id, src] of wanted) {
        const t = got.get(id);
        if (!t) { fail(locale, `mail.json missing template ${id} (${src.s_internal_name})`); continue; }
        // A translator may reword freely but must not drop a placeholder: the mailer
        // substitutes these, and a missing one ships as literal text or a dead link.
        for (const tok of tokens(src.s_title)) {
            if (!tokens(t.s_title).has(tok)) warn(locale, `template ${id} title lost ${tok}`);
        }
        for (const tok of tokens(src.s_description)) {
            if (!tokens(t.s_description).has(tok)) warn(locale, `template ${id} body lost ${tok}`);
        }
        // Broken markup here sends a mail with half a sentence missing. It is still
        // the translator's text to repair, so it is reported and not rewritten --
        // and a fault the English source already has is not pinned on the locale.
        for (const field of ['s_title', 's_description']) {
            const inherited = new Set(htmlProblems(src[field]).map((p) => p.code));
            for (const p of htmlProblems(t[field])) {
                if (inherited.has(p.code)) continue;
                warn(locale, `template ${id} ${field === 's_title' ? 'title' : 'body'} HTML: ${p.detail}`);
            }
        }
    }
}

// The same faults in src/templates/mail.json reach every locale at once, so they
// are named once here rather than 32 times above. Fixing them is upstream work.
for (const src of wanted.values()) {
    for (const field of ['s_title', 's_description']) {
        for (const p of htmlProblems(src[field])) {
            warn(`${ROOT}/templates`, `template ${src.fk_i_page_id} ${field === 's_title' ? 'title' : 'body'} HTML: ${p.detail}`);
        }
    }
}

const summary = `${locales.length} locales checked`;
console.log(failures
    ? `\n${summary}: ${failures} blocking, ${warnings} to review`
    : `\nOK: ${summary}, ${warnings} to review`);
process.exit(failures ? 1 : 0);
