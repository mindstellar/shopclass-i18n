/**
 * locale_list.json is what core fetches to offer a language at install time and in
 * Settings -> Languages, so it has to describe every locale actually present here.
 *
 * It also writes pack.json's "requires" into every locale.json under src/translations,
 * so the pack and its list entry can never disagree about which cores may install it.
 *
 * On master, each core series published under src/<series>/translations becomes a
 * "versions" item on the locale's entry. Shopclass 7.1.2 and 7.0.24 pick the newest
 * item whose "requires" fits; older cores ignore "versions" and "requires" and read
 * the plain entry, which is why the plain pack under src/translations stays one that
 * every core can use.
 *
 * Usage: node scripts/build-list.mjs
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { readPack, isSeries } from './lib.mjs';

const TRANS = 'src/translations';
const pack = await readPack();
const dirs = async (p) => (await readdir(p, { withFileTypes: true }))
    .filter((d) => d.isDirectory()).map((d) => d.name).sort();

/** The same keys in the same order, with requires placed after version or removed. */
function withRequires(meta, requires) {
    const out = {};
    for (const [k, v] of Object.entries(meta)) {
        if (k === 'requires') continue;
        out[k] = v;
        if (k === 'version' && requires) out.requires = requires;
    }
    if (requires && !('requires' in out)) out.requires = requires;
    return out;
}

// An array of locale objects, the shape core has always parsed: it reads each
// entry's locale_code rather than the key it is filed under.
const out = [];
for (const d of await dirs(TRANS)) {
    const path = `${TRANS}/${d}/locale.json`;
    const text = await readFile(path, 'utf8');
    const meta = withRequires(JSON.parse(text), pack.requires);
    const next = JSON.stringify(meta, null, 4) + '\n';
    if (next !== text) await writeFile(path, next);
    out.push(meta);
}

let items = 0;
const series = existsSync('src')
    ? (await dirs('src')).filter(isSeries).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    : [];
for (const s of series) {
    const root = `src/${s}/translations`;
    if (!existsSync(root)) continue;
    for (const d of await dirs(root)) {
        const meta = JSON.parse(await readFile(`${root}/${d}/locale.json`, 'utf8'));
        const entry = out.find((e) => e.locale_code === meta.locale_code);
        // Items inherit everything else from the plain entry, so there has to be one.
        if (!entry) { console.log(`  ${s}/${d}: no plain entry to attach to, skipped`); continue; }
        (entry.versions ??= []).push({
            version: meta.version,
            ...(meta.requires ? { requires: meta.requires } : {}),
            path: `${root}/${d}/`,
        });
        items++;
    }
}

await writeFile('locale_list.json', JSON.stringify(out, null, 4) + '\n');
console.log(`  locale_list.json: ${out.length} locales${items ? `, ${items} series versions` : ''}`);
