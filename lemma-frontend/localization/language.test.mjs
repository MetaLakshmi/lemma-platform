import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { createElement, Fragment } from "react";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSource } from "./engine.mjs";
import { INTEGRATIONS, integrateLanguage } from "./integrations.mjs";

const commonjs = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const localeJs = commonjs(await readFile(new URL("./locale.ts", import.meta.url), "utf8"));
const runtimeJs = commonjs(await readFile(new URL("./runtime.ts", import.meta.url), "utf8"));
const pickerJs = commonjs(await readFile(new URL("./language-picker.tsx", import.meta.url), "utf8"));
const accountJs = commonjs(await readFile(new URL("./account-language.ts", import.meta.url), "utf8"));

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
    const account = {};
    Function("exports", "require", accountJs)(account, () => locale);
    return { locale, runtime, account, document, localStorage, store, listeners, reloads: () => reloads };
}

test("language choices are isolated by account and reload restores that person's choice", () => {
    const page = browser();
    page.locale.saveLanguage("person-a", "en");
    assert.equal(page.locale.interfaceLanguage(), "ru");
    assert.equal(page.document.documentElement.lang, "en");
    assert.equal(page.locale.preferredLanguage({ getItem: (key) => page.store.get(key) }, "person-b"), "ru");
    const restored = browser("en");
    for (const [key, value] of page.store) restored.store.set(key, value);
    assert.equal(restored.locale.bindLanguage("person-b"), false);
    assert.equal(restored.reloads(), 1);
    assert.equal(restored.locale.bindLanguage("person-b"), false);
    assert.equal(restored.reloads(), 1);
    const other = browser("ru");
    for (const [key, value] of page.store) other.store.set(key, value);
    assert.equal(other.locale.bindLanguage("person-b"), true);
    assert.equal(other.locale.bindLanguage("person-a"), false);
    assert.equal(page.store.size, 1);
});

test("other tabs follow only the current account and unknown languages are rejected", () => {
    const page = browser();
    page.locale.bindLanguage("person-a");
    page.store.set(page.locale.LANGUAGE_PREFIX + "person-b", "en");
    page.listeners.get("storage")({ key: page.locale.LANGUAGE_PREFIX + "person-b" });
    assert.equal(page.reloads(), 0);
    page.store.set(page.locale.LANGUAGE_PREFIX + "person-a", "en");
    page.document.cookie = "lemma-ui-language=en";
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

test("server language still applies without local storage; refused cookies do not cause a reload loop", () => {
    const page = browser();
    page.localStorage.setItem = () => { throw new Error("refused"); };
    assert.doesNotThrow(() => page.locale.saveLanguage("person-a", "en"));
    page.localStorage.getItem = () => { throw new Error("refused"); };
    assert.equal(page.locale.bindLanguage("person-a", "en", true), false);
    assert.equal(page.reloads(), 1);
    const cookies = browser();
    Object.defineProperty(cookies.document, "cookie", { get: () => "", set: () => {} });
    assert.throws(() => cookies.locale.saveLanguage("person-a", "en"), /cookies/);
    assert.equal(cookies.locale.bindLanguage("person-a"), true);
    assert.equal(cookies.reloads(), 0);
});

test("profile and startup integrations are checked against upstream and keep parseable JSX", async () => {
    const ru = JSON.parse(await readFile(new URL("./ru.json", import.meta.url), "utf8"));
    for (const file of Object.keys(INTEGRATIONS)) {
        const source = await readFile(new URL("../" + file, import.meta.url), "utf8");
        const transformed = file.includes("site/plugins") ? source : transformSource(source, file, ru).code;
        const integrated = integrateLanguage(source, transformed, file);
        assert.equal(ts.createSourceFile(file, integrated, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX).parseDiagnostics.length, 0, file);
        assert.throws(() => integrateLanguage(source + "\n// Changed upstream", transformed, file), /changed upstream/);
        if (file.endsWith("profile-panel.tsx")) {
            assert.match(integrated, /<LanguagePreference userId=\{user.id\} hasUnsavedChanges=\{dirty\}/);
            assert.match(integrated, /<\/form><\/>/);
        }
        if (file.endsWith("session.tsx")) assert.match(integrated, /__lemma_bindLanguage\(next.user.id, __lemma_profileLanguageOf\(next.user\)\)/);
        if (file.endsWith("outcomes.tsx")) {
            assert.match(integrated, /loading: \(\) => <LanguageLoading/);
            assert.doesNotMatch(integrated, /import \{ StartScreen \}/);
        }
    }
});

test("a profile choice reaches a clean device and defeats a stale browser cache", async () => {
    let language = null, writes = 0;
    const client = { async request(method, path, options) {
        assert.equal(path, "/users/me/language");
        if (method === "PUT") { writes++; language = options.body.language; }
        return { language };
    } };
    const first = browser(), second = browser();
    assert.equal(await first.account.setAccountLanguage(client, "en"), "en");
    const saved = await second.account.synchronizeAccountLanguage(client, "person-a");
    assert.equal(saved, "en");
    assert.equal(second.store.size, 0);
    assert.equal(second.locale.bindLanguage("person-a", saved, true), false);
    assert.equal(second.reloads(), 1);
    const stale = browser();
    stale.store.set(stale.locale.LANGUAGE_PREFIX + "person-a", "ru");
    assert.equal(await stale.account.synchronizeAccountLanguage(client, "person-a"), "en");
    assert.equal(writes, 1);
});

test("legacy migration is conditional and cannot overwrite a concurrent profile choice", async () => {
    const page = browser();
    page.store.set(page.locale.LANGUAGE_PREFIX + "person-a", "ru");
    const client = { async request(method, path, options) {
        if (method === "GET") return { language: null };
        assert.equal(options.body.only_if_unset, true);
        return { language: "en" };
    } };
    assert.equal(await page.account.synchronizeAccountLanguage(client, "person-a"), "en");
});

test("failed or cancelled synchronization never writes a browser choice to the profile", async () => {
    const page = browser();
    page.store.set(page.locale.LANGUAGE_PREFIX + "person-a", "en");
    let calls = 0;
    await assert.rejects(page.account.synchronizeAccountLanguage({ async request() { calls++; throw new Error("offline"); } }, "person-a"), /offline/);
    assert.equal(calls, 1);
    const controller = new AbortController();
    calls = 0;
    await assert.rejects(page.account.synchronizeAccountLanguage({ async request() { calls++; controller.abort(); return { language: null }; } }, "person-a", controller.signal), { name: "AbortError" });
    assert.equal(calls, 1);
    assert.equal(page.locale.interfaceLanguage(), "ru");
    await assert.rejects(page.account.setAccountLanguage({ async request() { return { language: "unknown" }; } }, "en"), /Invalid/);
});

test("unsaved profile fields defer a fresh server choice, and stale auth snapshots cannot undo it", () => {
    const page = browser();
    page.locale.bindLanguage("person-a", "ru");
    const release = page.locale.holdLanguageChanges();
    assert.equal(page.locale.bindLanguage("person-a", "en", true), true);
    assert.equal(page.reloads(), 0);
    page.locale.bindLanguage("person-a", "ru");
    assert.equal(page.store.get(page.locale.LANGUAGE_PREFIX + "person-a"), "en");
    release();
    assert.equal(page.reloads(), 1);
    release();
    assert.equal(page.reloads(), 1);
});

test("built-in catalogue can switch labels while IDs, instructions and English source remain intact", () => {
    const data = { built: [{ slug: "mail", name: "Mail", instructions: "Never translate", __lemmaDisplay: { name: { en: "Mail", ru: "Почта" } } }] };
    for (const language of ["ru", "en"]) {
        const translated = browser(language).runtime.localizedCatalogue(data);
        assert.equal(translated.built[0].name, language === "ru" ? "Почта" : "Mail");
        assert.equal(translated.built[0].slug, "mail");
        assert.equal(translated.built[0].instructions, "Never translate");
        assert.equal(data.built[0].name, "Mail");
    }
});

test("the account picker has named English and Russian choices and a hydration-safe startup", () => {
    for (const language of ["ru", "en"]) {
        const page = browser(language);
        const components = {};
        Function("exports", "require", pickerJs)(components, (name) => ({ "./locale": page.locale, "./runtime": page.runtime, react: React, "react/jsx-runtime": jsxRuntime })[name]);
        const html = renderToStaticMarkup(createElement(components.LanguagePreference, { userId: "person-a" }));
        assert.match(html, /value="ru"/);
        assert.match(html, /value="en"/);
        assert.match(html, language === "ru" ? /Язык интерфейса/ : /Interface language/);
        assert.match(html, /<button[^>]+disabled/);
        assert.equal(renderToStaticMarkup(createElement(components.LanguageLoading)), '<div class="page-loading" role="status" aria-label="Lemma"><span>Lemma…</span></div>');
    }
});

test("reviewed component copy attributes stay valid JSX when they become runtime calls", () => {
    const file = "src/view.tsx";
    const result = transformSource('<View actionLabel="Save changes" />', file, { selectable: true, messages: { "Save changes": "Сохранить" }, ignored: {}, additional: { [file]: ["Save changes"] } });
    assert.equal(ts.createSourceFile(file, result.code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX).parseDiagnostics.length, 0);
    assert.match(result.code, /actionLabel=\{/);
});
