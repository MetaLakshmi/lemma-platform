import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSource } from "./engine.mjs";

const commonjs = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const localeJs = commonjs(await readFile(new URL("./locale.ts", import.meta.url), "utf8"));
const runtimeJs = commonjs(await readFile(new URL("./runtime.ts", import.meta.url), "utf8"));

function browser(language = "ru") {
    const store = new Map();
    let cookie = "lemma-ui-language=" + language;
    let reloads = 0;
    const listeners = new Map();
    const document = { documentElement: { lang: language }, get cookie() { return cookie; }, set cookie(value) { cookie = value.split(";")[0]; } };
    const window = { location: { reload() { reloads++; } }, addEventListener(name, callback) { listeners.set(name, callback); } };
    const localStorage = { getItem(key) { return store.get(key) ?? null; }, setItem(key, value) { store.set(key, value); } };
    const locale = {};
    Function("exports", "document", "window", "localStorage", "location", localeJs)(locale, document, window, localStorage, { protocol: "https:" });
    const runtime = {};
    Function("exports", "require", runtimeJs)(runtime, (name) => name === "./locale" ? locale : { createElement, Fragment });
    return { locale, runtime, document, store, listeners, reloads: () => reloads };
}

test("language choices are isolated by account and reload restores that person's choice", () => {
    const page = browser();
    page.locale.saveLanguage("person-a", "en");
    assert.equal(page.locale.interfaceLanguage(), "en");
    assert.equal(page.document.documentElement.lang, "en");
    assert.equal(page.locale.preferredLanguage({ getItem: (key) => page.store.get(key) }, "person-b"), "ru");
    assert.equal(page.locale.bindLanguage("person-b"), false);
    assert.equal(page.locale.interfaceLanguage(), "ru");
    assert.equal(page.reloads(), 1);
    assert.equal(page.locale.bindLanguage("person-b"), true);
    assert.equal(page.locale.bindLanguage("person-a"), false);
    assert.equal(page.locale.interfaceLanguage(), "en");
    assert.equal(page.store.size, 1);
});

test("other tabs follow only the current account and unknown languages are rejected", () => {
    const page = browser();
    page.locale.bindLanguage("person-a");
    page.store.set(page.locale.LANGUAGE_PREFIX + "person-b", "en");
    page.listeners.get("storage")({ key: page.locale.LANGUAGE_PREFIX + "person-b" });
    assert.equal(page.reloads(), 0);
    page.store.set(page.locale.LANGUAGE_PREFIX + "person-a", "en");
    page.listeners.get("storage")({ key: page.locale.LANGUAGE_PREFIX + "person-a" });
    assert.equal(page.reloads(), 1);
    assert.throws(() => page.locale.saveLanguage("person-a", "unknown"), /Invalid/);
    assert.equal(page.locale.languageFromCookie("lemma-ui-language=unknown"), "ru");
});

test("bilingual messages preserve placeholders, rich nodes, ordering, and protocol values", () => {
    const source = 'export function errorMessage(next) { const protocol = "Save"; return `From ${next()} to ${next()}`; }';
    const catalogue = { selectable: true, messages: { "From {0} to {1}": "К {1} от {0}" }, ignored: {} };
    const { code } = transformSource(source, "src/message.ts", catalogue);
    assert.match(code, /protocol = "Save"/);
    for (const [language, expected] of [["ru", "К 2 от 1"], ["en", "From 1 to 2"]]) {
        const page = browser(language);
        const exports = {};
        Function("exports", "require", commonjs(code))(exports, () => page.runtime);
        let calls = 0;
        assert.equal(exports.errorMessage(() => ++calls), expected);
        assert.equal(calls, 2);
        const rendered = renderToStaticMarkup(createElement("p", null, ...page.runtime.renderLocalizedMessage("Read {0}", "Откройте {0}", [createElement("a", { href: "/help" }, "<user>")])));
        assert.match(rendered, /href="\/help"/);
        assert.match(rendered, /&lt;user&gt;/);
    }
});

test("reviewed display formatters and plural words preserve the original English behavior", async () => {
    const ru = JSON.parse(await readFile(new URL("./ru.json", import.meta.url), "utf8"));
    const file = "src/outcomes/apps.tsx";
    const original = await readFile(new URL("../" + file, import.meta.url), "utf8");
    const { code } = transformSource(original, file, { ...ru, selectable: true });
    const ast = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const count = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name.text === "count").getText(ast);
    for (const language of ["ru", "en"]) {
        const page = browser(language);
        const format = Function("__lemma_isRussian", commonjs(count) + "; return count;")(page.locale.isRussian);
        assert.equal(format(2, "app"), language === "ru" ? "2 приложения" : "2 apps");
        assert.equal(page.runtime.localizedCountedWord(21, "file", "files", { one: "файл", few: "файла", many: "файлов", other: "файла" }), language === "ru" ? "файл" : "files");
    }
});
