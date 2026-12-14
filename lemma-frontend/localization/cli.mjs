import { readFile, readdir, writeFile, copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transformSource, validateMessage } from "./engine.mjs";
import { INTEGRATIONS, integrateLanguage } from "./integrations.mjs";

const ownDirectory = path.dirname(fileURLToPath(import.meta.url));
const [command = "check", ...args] = process.argv.slice(2);
const root = path.resolve(args[0] ?? path.join(ownDirectory, ".."));
const catalogue = JSON.parse(await readFile(path.join(ownDirectory, "ru.json"), "utf8"));
const scope = JSON.parse(await readFile(path.join(ownDirectory, "scope.json"), "utf8"));
const inventory = new Map();
const missing = [];
const outputs = [];
const reviewRequired = [];

if (!["extract", "check", "apply"].includes(command)) throw new Error("Usage: node localization/cli.mjs extract|check|apply [frontend-directory]");
if (command === "apply") {
    await stat(path.join(root, ".lemma-localization-staging"));
    for (let directory = root; ; directory = path.dirname(directory)) {
        if (await stat(path.join(directory, ".git")).catch(() => null)) throw new Error("Refusing to modify a Git checkout; apply only to an isolated build copy");
        if (directory === path.dirname(directory)) break;
    }
}
for (const [key, message] of Object.entries(catalogue.messages)) validateMessage(key, message);
for (const contexts of Object.values(catalogue.contexts)) for (const [key, message] of Object.entries(contexts)) validateMessage(key, message);
for (const [key, reason] of Object.entries(catalogue.ignored)) if (typeof reason !== "string" || !reason.trim()) throw new Error(`Missing reason for untranslated text: ${key}`);

async function walk(directory) {
    for (const entry of (await readdir(path.join(root, directory), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        const relative = `${directory}/${entry.name}`;
        if (scope.exclude.some((prefix) => relative === prefix || relative.startsWith(prefix))) continue;
        if (entry.isDirectory()) await walk(relative);
        else if (/\.(?:ts|tsx)$/.test(relative) && !/\.d\.ts$/.test(relative)) {
            const source = await readFile(path.join(root, relative), "utf8");
            const result = transformSource(source, relative, catalogue, catalogue);
            reviewRequired.push(...result.reviewRequired);
            for (const item of result.messages) {
                if (!inventory.has(item.key)) inventory.set(item.key, []);
                inventory.get(item.key).push({ file: item.file, line: item.line, kind: item.kind });
            }
            missing.push(...result.missing.map((key) => ({ key, file: relative })));
            if (result.code !== source) outputs.push([relative, result.code]);
        }
    }
}
await walk("src");
for (const file of Object.keys(catalogue.functions ?? {})) {
    await stat(path.join(root, file)).catch(() => { throw new Error(`Display formatter file moved upstream: ${file}`); });
}
for (const [file, groups] of Object.entries(catalogue.jsonFields ?? {})) {
    const original = await readFile(path.join(root, file), "utf8");
    const data = JSON.parse(original);
    for (const [group, fields] of Object.entries(groups)) {
        if (!Array.isArray(data[group])) throw new Error(`Display catalogue changed upstream: ${file}:${group}`);
        for (const row of data[group]) for (const field of fields) {
            if (typeof row[field] !== "string") throw new Error(`Display field changed upstream: ${file}:${group}.${field}`);
            const key = row[field];
            if (!inventory.has(key)) inventory.set(key, []);
            inventory.get(key).push({ file, kind: "json-display", field: `${group}.${field}` });
            const translation = catalogue.messages[key];
            if (typeof translation !== "string") missing.push({ key, file });
            else if (catalogue.selectable) {
                row.__lemmaDisplay ??= {};
                row.__lemmaDisplay[field] = { en: key, ru: translation };
            } else row[field] = translation;
        }
    }
    outputs.push([file, JSON.stringify(data, null, 2) + "\n"]);
}
if (catalogue.selectable) for (const file of Object.keys(INTEGRATIONS)) {
    const original = await readFile(path.join(root, file), "utf8");
    const existing = outputs.find((entry) => entry[0] === file);
    const code = integrateLanguage(original, existing?.[1] ?? original, file);
    if (existing) existing[1] = code;
    else outputs.push([file, code]);
}
const report = {
    locale: catalogue.locale,
    version: catalogue.upstreamVersion,
    messages: Object.fromEntries([...inventory].sort(([a], [b]) => a.localeCompare(b))),
    missing,
    reviewRequired,
    stale: Object.keys(catalogue.messages).filter((key) => !inventory.has(key)),
};
if (command === "extract") process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
else {
    console.log(`${inventory.size} messages, ${missing.length} missing occurrences, ${reviewRequired.length} source literals to review, ${report.stale.length} unused catalogue entries`);
    if (missing.length || reviewRequired.length) {
        console.error(JSON.stringify([...missing, ...reviewRequired].slice(0, 30), null, 2));
        process.exitCode = 1;
    } else if (command === "apply") {
        for (const [file, code] of outputs) await writeFile(path.join(root, file), code);
        await mkdir(path.join(root, "src/localization"), { recursive: true });
        await copyFile(path.join(ownDirectory, "runtime.ts"), path.join(root, "src/localization/runtime.ts"));
        await copyFile(path.join(ownDirectory, "locale.ts"), path.join(root, "src/localization/locale.ts"));
        await copyFile(path.join(ownDirectory, "language-picker.tsx"), path.join(root, "src/localization/language-picker.tsx"));
        await copyFile(path.join(ownDirectory, "account-language.ts"), path.join(root, "src/localization/account-language.ts"));
        console.log(`Applied Russian localization to ${outputs.length} build-copy files`);
    }
}
