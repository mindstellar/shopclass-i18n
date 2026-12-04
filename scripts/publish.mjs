/**
 * Build master from the release branches.
 *
 * master is what stable sites read, and it has to serve every core series at once:
 *
 *   src/<series>/            each release/<series> branch's pack, as it stands there:
 *                            templates, translations and pack.json. Shopclass 7.1.2 and
 *                            7.0.24 read these through the "versions" items in
 *                            locale_list.json, newest that fits.
 *   src/templates/           the plain pack, for cores that ignore "versions" (7.0.23
 *   src/translations/        and older, 7.1.1 and older). Its templates hold every
 *                            series' strings, so each such core finds its own; each
 *                            string takes the newest series' translation. A mail
 *                            template goes in only if every series sends it: cores
 *                            before 7.0.19 match mail by id, and an id one series uses
 *                            for mail can be a site's own page on another.
 *
 * The plain pack keeps its 1.0.x numbering and is bumped when its content changes; the
 * series packs keep the numbers their branches gave them (7.0.x, 7.1.x), so they sort
 * above it.
 *
 * Run it in a checkout of master, with develop and every release branch fetched:
 *
 *   node scripts/publish.mjs [--remote origin]
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import gettextParser from 'gettext-parser';
import { DOMAINS, merge, readPo, writeCatalogue, writeMail } from './lib.mjs';

const argv = process.argv.slice(2);
const remoteAt = argv.indexOf('--remote');
const REMOTE = remoteAt > -1 ? argv[remoteAt + 1] : 'origin';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const devPack = JSON.parse(git('show', `${REMOTE}/develop:pack.json`));
// Newest first: where two series translate the same string, the newer one wins.
const series = [...(devPack.releases || [])].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
if (!series.length) { console.error('develop pack.json lists no releases'); process.exit(1); }

// The tooling follows develop, so master validates and builds with the same rules.
// .github is left alone: a token-driven push may not change workflows, and master's
// workflows are changed by pull request.
const tools = await mkdtemp(join(tmpdir(), 'publish-'));
execFileSync('sh', ['-c', `git archive ${REMOTE}/develop scripts package.json package-lock.json README.md | tar -x -C "${tools}"`]);
await rm('scripts', { recursive: true, force: true });
for (const f of ['scripts', 'package.json', 'package-lock.json', 'README.md']) {
    await cp(join(tools, f), f, { recursive: true });
}
await writeFile('pack.json', JSON.stringify({ series: 'master', releases: devPack.releases }, null, 4) + '\n');

// Each series pack, exactly as its branch has it.
for (const s of series) {
    const ref = `${REMOTE}/release/${s}`;
    const tmp = await mkdtemp(join(tmpdir(), `release-${s}-`));
    execFileSync('sh', ['-c', `git archive ${ref} src/templates src/translations pack.json | tar -x -C "${tmp}"`]);
    await rm(`src/${s}`, { recursive: true, force: true });
    await mkdir(`src/${s}`, { recursive: true });
    await cp(join(tmp, 'src/templates'), `src/${s}/templates`, { recursive: true });
    await cp(join(tmp, 'src/translations'), `src/${s}/translations`, { recursive: true });
    await cp(join(tmp, 'pack.json'), `src/${s}/pack.json`);
}
// A series dropped from develop's list is no longer published.
for (const d of await readdir('src', { withFileTypes: true })) {
    if (d.isDirectory() && /^\d+\.\d+$/.test(d.name) && !series.includes(d.name)) {
        await rm(`src/${d.name}`, { recursive: true, force: true });
    }
}

// The plain templates: the newest series' file as it stands, then every string only an
// older series has, appended, so the newest file's layout is untouched.
const key = (ctx, id) => `${ctx}\u0004${id}`;
for (const d of DOMAINS) {
    let text = await readFile(`src/${series[0]}/templates/${d}.pot`, 'utf8');
    const seen = new Set();
    for (const [ctx, e] of Object.entries((await readPo(`src/${series[0]}/templates/${d}.pot`)).translations)) {
        for (const id of Object.keys(e)) seen.add(key(ctx, id));
    }
    for (const s of series.slice(1)) {
        const older = await readPo(`src/${s}/templates/${d}.pot`);
        const extra = { charset: 'utf-8', headers: {}, translations: { '': { '': { msgid: '', msgstr: [''] } } } };
        let n = 0;
        for (const [ctx, entries] of Object.entries(older.translations)) {
            for (const [id, e] of Object.entries(entries)) {
                if (!id || seen.has(key(ctx, id))) continue;
                (extra.translations[ctx] ??= {})[id] = e;
                seen.add(key(ctx, id));
                n++;
            }
        }
        if (!n) continue;
        const body = gettextParser.po.compile(extra, { foldLength: 0 }).toString().replace(/^[\s\S]*?\n\n/, '');
        text = (text.endsWith('\n') ? text : text + '\n') + '\n' + body + (body.endsWith('\n') ? '' : '\n');
    }
    await mkdir('src/templates', { recursive: true });
    await writeFile(`src/templates/${d}.pot`, text);
}

const mails = {};
for (const s of series) mails[s] = JSON.parse(await readFile(`src/${s}/templates/mail.json`, 'utf8'));
const everywhere = (name) => series.every((s) => mails[s].template.some((t) => t.s_internal_name === name));
const mailTpl = { ...mails[series[0]], template: mails[series[0]].template.filter((t) => everywhere(t.s_internal_name)) };
await writeFile('src/templates/mail.json', JSON.stringify(mailTpl, null, 4).replaceAll('/', '\\/'));
await cp(`src/${series[0]}/templates/locale.json`, 'src/templates/locale.json').catch(() => {});

// The plain translations.
const plurals = JSON.parse(await readFile('scripts/plural-forms.json', 'utf8'));
const templates = {};
for (const d of DOMAINS) templates[d] = await readPo(`src/templates/${d}.pot`);
const locales = new Set();
for (const s of series) {
    for (const d of await readdir(`src/${s}/translations`, { withFileTypes: true })) if (d.isDirectory()) locales.add(d.name);
}
if (existsSync('src/translations')) {
    for (const d of await readdir('src/translations', { withFileTypes: true })) {
        if (d.isDirectory() && !locales.has(d.name)) await rm(`src/translations/${d.name}`, { recursive: true });
    }
}

for (const locale of [...locales].sort()) {
    const dir = `src/translations/${locale}`;
    const have = series.filter((s) => existsSync(`src/${s}/translations/${locale}/locale.json`));
    await mkdir(dir, { recursive: true });

    // Metadata from the newest series, with this pack's own number and no requires:
    // the cores reading the plain entry predate it, and newer ones must not be refused.
    const meta = JSON.parse(await readFile(`src/${have[0]}/translations/${locale}/locale.json`, 'utf8'));
    let version = '1.0.0';
    try { version = JSON.parse(await readFile(`${dir}/locale.json`, 'utf8')).version || version; } catch {}
    if (/^\d+\.\d+\.\d+$/.test(version) && !version.startsWith('1.')) version = '1.0.0';
    delete meta.requires;
    meta.version = version;
    await writeFile(`${dir}/locale.json`, JSON.stringify(meta, null, 4) + '\n');

    for (const d of DOMAINS) {
        const cats = [];
        for (const s of have) cats.push(await readPo(`src/${s}/translations/${locale}/${d}.po`));
        const { catalogue } = merge(templates[d], cats[0], { pluralForms: plurals[locale] });
        for (const [ctx, entries] of Object.entries(catalogue.translations)) {
            for (const [id, e] of Object.entries(entries)) {
                if (!id || (e.msgstr || []).some((x) => x)) continue;
                for (const c of cats.slice(1)) {
                    const o = c.translations?.[ctx]?.[id];
                    if ((o?.msgstr || []).some((x) => x) && o.msgstr.length === e.msgstr.length) { e.msgstr = [...o.msgstr]; break; }
                }
            }
        }
        await writeCatalogue(dir, d, catalogue);
    }

    const byName = new Map();
    for (const s of [...have].reverse()) {
        const m = JSON.parse(await readFile(`src/${s}/translations/${locale}/mail.json`, 'utf8'));
        for (const t of m.template) byName.set(t.s_internal_name, t);
    }
    await writeMail(dir, {
        language: locale,
        template: mailTpl.template.map((src) => {
            const t = byName.get(src.s_internal_name) || src;
            return { fk_i_page_id: src.fk_i_page_id, s_internal_name: src.s_internal_name, s_title: t.s_title, s_description: t.s_description };
        }),
    });
}

console.log(`  published ${series.join(', ')}; plain pack: ${locales.size} locales`);
console.log('  next: node scripts/bump.mjs --since HEAD, npm run build-list, npm run check');
