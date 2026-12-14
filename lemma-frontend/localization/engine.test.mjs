import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { INTEGRATIONS } from "./integrations.mjs";
import { transformSource as transform, validateMessage, jsxText } from "./engine.mjs";

function transformSource(...args) {
    const result = transform(...args);
    return { ...result, code: result.code.replace(/\\u([\da-f]{4})/gi, (_, value) => String.fromCharCode(parseInt(value, 16))) };
}

const catalogue = (messages, contexts = {}) => ({ messages, contexts, ignored: {} });
const runtimeSource = await readFile(new URL("./runtime.ts", import.meta.url), "utf8");
const runtimeJs = ts.transpileModule(runtimeSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const runtimeExports = {};
const localeSource = await readFile(new URL("./locale.ts", import.meta.url), "utf8");
const localeJs = ts.transpileModule(localeSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const localeExports = {};
Function("exports", localeJs)(localeExports);
Function("require", "exports", runtimeJs)((name) => {
    if (name === "./locale") return localeExports;
    assert.equal(name, "react");
    return { createElement, Fragment };
}, runtimeExports);

test("only UI text is translated; identifiers, protocol values and user content stay intact", () => {
    const source = `"use client";
import x from "./Save";
const payload = {name: "Save", value: "Save", type: "Save", label: "Save"};
function View({name, state}) { return <button className="Save" title="Save" onClick={() => api("Save")}>
{state === "Save" ? "Save" : name}</button>; }`;
    const { code, missing } = transformSource(source, "src/view.tsx", catalogue({ Save: "Сохранить" }));
    assert.deepEqual(missing, []);
    assert.match(code, /name: "Save", value: "Save", type: "Save", label: "Сохранить"/);
    assert.match(code, /className="Save"/);
    assert.match(code, /title=\{"Сохранить"\}/);
    assert.match(code, /api\("Save"\)/);
    assert.match(code, /state === "Save" \? "Сохранить" : name/);
    assert.match(code, /from "\.\/Save"/);
});

test("rich messages preserve React nodes, directives and escaped values", () => {
    const source = `"use client"; export function View({name}) { return <p>Hello, {name}! Read <a href="/help">Help</a>.</p>; }`;
    const { code } = transformSource(source, "src/view.tsx", catalogue({ "Hello, {0}! Read {1}.": "Здравствуйте, {0}! Откройте {1}.", Help: "Справка" }));
    assert.ok(code.indexOf('"use client"') < code.indexOf("import {"));
    assert.match(code, /href="\/help"/);
    assert.match(code, /Справка/);
    const rendered = renderToStaticMarkup(createElement("p", null, ...runtimeExports.renderRussianMessage("Здравствуйте, {0}! Откройте {1}.", ["<script>", createElement("a", { href: "/help" }, "Справка")])));
    assert.equal(rendered, '<p>Здравствуйте, &lt;script&gt;! Откройте <a href="/help">Справка</a>.</p>');
    assert.equal(runtimeExports.formatRussianMessage("{0}: Сохранить", ["Save"]), "Save: Сохранить");
});

test("template values evaluate once in original order even when translation reorders them", () => {
    const source = 'export function errorMessage(next) { return `From ${next()} to ${next()}`; }';
    const { code } = transformSource(source, "src/message.ts", catalogue({ "From {0} to {1}": "К {1} от {0}" }));
    const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    const exports = {};
    Function("require", "exports", js)(() => runtimeExports, exports);
    let calls = 0;
    assert.equal(exports.errorMessage(() => ++calls), "К 2 от 1");
    assert.equal(calls, 2);
});

test("Russian plurals cover teens, tens, hundreds and decimal numbers", () => {
    const message = { text: "{0} {unit}", plurals: { unit: { argument: 0, one: "запись", few: "записи", many: "записей", other: "записи" } } };
    validateMessage("{0} records", message);
    for (const [number, word] of [[0, "записей"], [1, "запись"], [2, "записи"], [5, "записей"], [11, "записей"], [21, "запись"], [22, "записи"], [25, "записей"], [101, "запись"], [1.5, "записи"]]) {
        assert.equal(runtimeExports.formatRussianMessage(message, [number]), `${number} ${word}`);
    }
});

test("new upstream text and invalid placeholders fail explicitly; context can disambiguate", () => {
    assert.deepEqual(transformSource('<button>New upstream action</button>', "src/new.tsx", catalogue({})).missing, ["New upstream action"]);
    assert.throws(() => validateMessage("Hello {0}", "Здравствуйте"), /Placeholder mismatch/);
    assert.throws(() => validateMessage("Hello {0}", "Здравствуйте {1}"), /Placeholder mismatch/);
    const { code } = transformSource('<span>Open</span>', "src/status.tsx", catalogue({ Open: "Открыть" }, { "src/status.tsx": { Open: "Открыто" } }));
    assert.match(code, /Открыто/);
});

test("JSX whitespace, entities, protected code and technical dates are preserved", () => {
    assert.equal(jsxText("\n   Read &ldquo;help&rdquo;\n   now\n"), "Read “help” now");
    const { code } = transformSource('<><code>Save &amp; Open</code><span title="Say &quot;Hello&quot;">Save</span>{date.toLocaleDateString("en-CA")}{date.toLocaleDateString()}</>', "src/view.tsx", catalogue({ Save: "Сохранить", 'Say "Hello"': 'Сказать «Привет»' }));
    assert.match(code, /<code>Save &amp; Open<\/code>/);
    assert.match(code, /Сказать «Привет»/);
    assert.match(code, /toLocaleDateString\("en-CA"\)/);
    assert.match(code, /toLocaleDateString\("ru-RU"\)/);
});

test("reviewed presentation copy does not translate comparison literals or commands", () => {
    const ru = { ...catalogue({ "Needs attention": "Требует внимания" }), additional: { "src/model.ts": ["Needs attention"] } };
    const { code, reviewRequired } = transformSource('const state = {word: "Needs attention"}; if (x === "Needs attention") api("Needs attention"); const other = "New copy to review";', "src/model.ts", ru);
    assert.match(code, /word: "Требует внимания"/);
    assert.match(code, /x === "Needs attention"/);
    assert.match(code, /api\("Needs attention"\)/);
    assert.deepEqual(reviewRequired, [{ key: "New copy to review", file: "src/model.ts" }]);
});

test("review exceptions cannot translate iframe sandbox permissions or model instructions", () => {
    const ru = { ...catalogue({ "allow-scripts allow-same-origin": "НЕЛЬЗЯ", "Keep this instruction unchanged.": "НЕЛЬЗЯ" }), additional: { "src/view.tsx": ["allow-scripts allow-same-origin", "Keep this instruction unchanged."] } };
    const { code } = transformSource('function instructionsFor() { return "Keep this instruction unchanged."; } const view = <iframe sandbox="allow-scripts allow-same-origin" />;', "src/view.tsx", ru);
    assert.match(code, /sandbox="allow-scripts allow-same-origin"/);
    assert.match(code, /return "Keep this instruction unchanged\."/);
    assert.doesNotMatch(code, /НЕЛЬЗЯ/);
});

test("counted UI words use Russian forms while API path choices remain English", () => {
    const forms = { one: "файл", few: "файла", many: "файлов", other: "файла" };
    const ru = { ...catalogue({ file: "файл", files: "файлы" }), countedWords: { "file|files": forms } };
    const { code } = transformSource('export function View({n}) { const api = n === 1 ? "file" : "files"; return <span>{n} {n === 1 ? "file" : "files"}</span>; }', "src/view.tsx", ru);
    assert.match(code, /const api = n === 1 \? "file" : "files"/);
    assert.match(code, /__lemma_russianCountedWord\(n,/);
    for (const [number, word] of [[1, "файл"], [2, "файла"], [5, "файлов"], [22, "файла"]]) assert.equal(runtimeExports.russianCountedWord(number, forms), word);
});

test("label formatters receive original protocol codes", () => {
    const { code } = transformSource('const view = <span>{decisionLabel(state, question ? "question" : "approval")}</span>;', "src/view.tsx", catalogue({ question: "вопрос", approval: "подтверждение" }));
    assert.match(code, /question \? "question" : "approval"/);
});

test("a reviewed display-only union is translated consistently with its defaults and comparisons", () => {
    const source = 'type Noun = "this Mac" | "this PC"; function label(noun: Noun = "this PC") { return noun === "this Mac" ? "Mac" : "PC"; }';
    const ru = { ...catalogue({ "this Mac": "этот Mac", "this PC": "этот компьютер" }), localizedTypes: { "src/noun.ts": ["Noun"] }, displayConstants: { "src/noun.ts": ["this Mac", "this PC"] } };
    const { code } = transformSource(source, "src/noun.ts", ru);
    assert.match(code, /type Noun = "этот Mac" \| "этот компьютер"/);
    assert.match(code, /noun: Noun = "этот компьютер"/);
    assert.match(code, /noun === "этот Mac"/);
});

test("apply refuses a Git checkout even if a staging marker is present", async (t) => {
    const temporary = await mkdtemp(path.join(tmpdir(), "lemma-localization-test-"));
    t.after(() => rm(temporary, { recursive: true, force: true }));
    await mkdir(path.join(temporary, ".git"));
    await writeFile(path.join(temporary, ".lemma-localization-staging"), "");
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./cli.mjs", import.meta.url)), "apply", temporary], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Refusing to modify a Git checkout/);
});

test("the workspace and root error document both declare Russian for accessibility", () => {
    for (const file of ["src/app/layout.tsx", "src/app/global-error.tsx"]) {
        const { code } = transformSource('export default function Page() { return <html lang="en"><body>Save</body></html>; }', file, catalogue({ Save: "Сохранить" }));
        assert.match(code, /lang="ru"/);
        assert.match(code, /Сохранить/);
        assert.doesNotMatch(code, /lang="en"/);
    }
});

test("an adapter's protocol label stays live even when the same word has a UI translation", () => {
    const ru = { ...catalogue({ live: "жить", Save: "Сохранить" }), nonUi: { "src/data/live.ts": { live: "PodSource discriminator" } } };
    const { code } = transformSource('const source = { label: "live" }; export const mayWrite = source.label === "live"; export const view = {title: "Save"};', "src/data/live.ts", ru);
    assert.match(code, /label: "live"/);
    assert.match(code, /source.label === "live"/);
    assert.match(code, /Сохранить/);
    assert.doesNotMatch(code, /жить/);
    const exports = {};
    Function("exports", ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
    assert.equal(exports.mayWrite, true);
});

test("component copy props, startup words and trimmed accessible labels are localized", () => {
    const ru = catalogue({ "Accounts your Lemmas use.": "Аккаунты ваших лемм.", "Checking sign in": "Проверяем вход", "Ask {0}": "Спросить {0}" });
    const { code, missing } = transformSource('const words = "Checking sign in"; const view = <PageHead line="Accounts your Lemmas use." aria-label={`Ask ${name}`.trim()} />;', "src/view.tsx", ru);
    assert.deepEqual(missing, []);
    assert.match(code, /Проверяем вход/);
    assert.match(code, /Аккаунты ваших лемм/);
    assert.match(code, /Спросить \{0\}/);
    assert.match(code, /\.trim\(\)/);
});

test("joined UI sentences preserve numeric addition, evaluation order and protocol payloads", () => {
    const ru = catalogue({ "Total {0} for {1}.": "Для {1} всего {0}." });
    const { code } = transformSource('export function labelText(next) { return "Total " + (next() + next()) + " for " + next() + "."; } const payload = {value: "Total " + id};', "src/view.ts", ru);
    const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    const exports = {};
    Function("require", "exports", "id", js)(() => runtimeExports, exports, "unchanged");
    let calls = 0;
    assert.equal(exports.labelText(() => ++calls), "Для 3 всего 3.");
    assert.equal(calls, 3);
    assert.match(code, /value: "Total " \+ id/);
});

test("reviewed display formatter replacement refuses an upstream change", () => {
    const source = 'export function ageOf(n: number) { return n + " h"; }';
    const ru = {
        ...catalogue({}),
        functions: { "src/age.ts": { ageOf: {
            sha256: createHash("sha256").update(source).digest("hex"),
            source: 'export function ageOf(n: number) { return n + " ч"; }',
        } } },
    };
    const { code } = transformSource(source, "src/age.ts", ru);
    assert.match(code, /ч/);
    assert.throws(() => transformSource(source.replace('" h"', '" hours"'), "src/age.ts", ru), /changed upstream/);
});

test("Russian application counters and time labels keep names and numeric boundaries", async () => {
    const ru = JSON.parse(await readFile(new URL("./ru.json", import.meta.url), "utf8"));
    const functions = ru.functions["src/outcomes/apps.tsx"];
    const js = ts.transpileModule(functions.count.source + "\n" + functions.headLine.source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    const format = Function(js + "; return { count, headLine };")();
    assert.equal(format.count(1, "app"), "1 приложение");
    assert.equal(format.count(2, "app"), "2 приложения");
    assert.equal(format.count(5, "app"), "5 приложений");
    assert.equal(format.count(21, "Lemma"), "21 лемма");
    assert.match(format.headLine([{ name: "Example" }], "Example Inc", true, 2), /2 приложения в лемме Example/);
    const exports = {};
    Function("exports", ts.transpileModule(ru.functions["src/outcomes/model.ts"].ageOf.source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
    assert.equal(exports.ageOf(0, 120 * 60_000), "2 ч");
    assert.equal(exports.ageOf(0, 5 * 60_000), "5 мин");
});

test("build-copy catalogue translation changes UI fields and preserves plugin IDs and instructions", async (t) => {
    const temporary = await mkdtemp(path.join(tmpdir(), "lemma-json-copy-"));
    t.after(() => rm(temporary, { recursive: true, force: true }));
    const directory = path.join(temporary, "src/site/plugins/generated");
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(temporary, ".lemma-localization-staging"), "");
    for (const relative of new Set(["outcomes/apps.tsx", "outcomes/model.ts", "outcomes/apps-card.tsx", "channels/model.ts", "thread/turns.ts", "data/live.ts", "outcomes/person-sheet.tsx", ...Object.keys(INTEGRATIONS).map((file) => file.slice(4))])) {
        const target = path.join(temporary, "src", relative);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, await readFile(new URL("../src/" + relative, import.meta.url), "utf8"));
    }
    const file = path.join(directory, "catalog.json");
    const data = { built: [{ slug: "mail", folder: "mail", name: "Mail", job: "Your mail sorted, with the reply already written", memory: "Read mail_search; never change this instruction." }], planned: [] };
    await writeFile(file, JSON.stringify(data));
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./cli.mjs", import.meta.url)), "apply", temporary], { encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.equal(saved.built[0].name, "Mail");
    const translated = runtimeExports.localizedCatalogue(saved).built[0];
    assert.equal(translated.name, "Почта");
    assert.equal(translated.slug, "mail");
    assert.equal(translated.folder, "mail");
    assert.equal(translated.memory, data.built[0].memory);
});

test("Russian localization preserves the real view address grammar and round trips", async () => {
    const ru = JSON.parse(await readFile(new URL("./ru.json", import.meta.url), "utf8"));
    const original = await readFile(new URL("../src/outcomes/address.ts", import.meta.url), "utf8");
    const localized = transformSource(original, "src/outcomes/address.ts", ru).code;
    function load(source) {
        const exports = {};
        Function("exports", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
        return exports;
    }
    const en = load(original), translated = load(localized);
    const views = [
        ...["chat", "shared", "contact"].map((kind) => ({ name: "chats", open: { kind, podId: "example", id: "thread" } })),
        ...en.OUTCOME_TABS.map((tab) => ({ name: "outcome", podId: "example", tab })),
        { name: "app", podId: "example", app: "workspace", at: "/record/one" },
        { name: "agent", podId: "example", agent: "worker" },
        { name: "table", podId: "example", table: "items" },
        { name: "record", podId: "example", table: "items", recordId: "one" },
        { name: "file", podId: "example", path: "/notes/one.md" },
        { name: "settings", section: "people" },
    ];
    for (const view of views) {
        const address = translated.writeView(view);
        assert.equal(address, en.writeView(view));
        assert.deepEqual(translated.readView(address), en.readView(address));
    }
    assert.equal(translated.writeView(views[0]), "/l/example/chats/thread");
    assert.equal(translated.writeView(views[1]), "/l/example/groups/thread");
    assert.equal(translated.writeView(views[2]), "/l/example/contacts/thread");
});

test("shared calendar labels and member standing are Russian without changing membership codes", async () => {
    const ru = JSON.parse(await readFile(new URL("./ru.json", import.meta.url), "utf8"));
    ru.selectable = false;
    const exports = {};
    const js = ts.transpileModule(ru.functions["src/thread/turns.ts"].dayOf.source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    Function("exports", js)(exports);
    assert.equal(exports.dayOf(new Date().toISOString()), "Сегодня");
    assert.equal(exports.dayOf("invalid"), "");
    const members = {};
    const personPath = "src/outcomes/person-sheet.tsx";
    const personSource = transformSource(await readFile(new URL("../" + personPath, import.meta.url), "utf8"), personPath, ru).code;
    const personAst = ts.createSourceFile(personPath, personSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const formatters = personAst.statements.filter((node) => ts.isFunctionDeclaration(node) && ["dayOf", "statusOf"].includes(node.name?.text)).map((node) => node.getText(personAst)).join("\n");
    Function("exports", "const DAY = 86400000;\n" + ts.transpileModule(formatters, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(members);
    const standing = members.statusOf({ kind: "member", since: new Date().toISOString() });
    assert.match(standing.said, /^Присоединился /);
    assert.equal(standing.tone, "plain");
    assert.deepEqual(members.statusOf({ kind: "invited" }), { said: "Приглашён", tone: "wait" });
    assert.deepEqual(members.statusOf({ kind: "lapsed" }), { said: "Приглашение истекло", tone: "gone" });
});
