"use client";

import { useState, useSyncExternalStore } from "react";
import { interfaceLanguage, saveLanguage, type InterfaceLanguage } from "./locale";
import { localizedText } from "./runtime";

export function LanguagePreference({ userId, hasUnsavedChanges = false }: { userId: string; hasUnsavedChanges?: boolean }) {
    const [language, setLanguage] = useState<InterfaceLanguage>(interfaceLanguage);
    const [error, setError] = useState(false);
    const dirty = language !== interfaceLanguage();
    const label = localizedText("Interface language", "Язык интерфейса");
    return <section className="kset-form" aria-label={label}>
        <label className="kfield">
            <span>{label}</span>
            <select className="kinput" value={language} onChange={(event) => { setLanguage(event.target.value as InterfaceLanguage); setError(false); }}>
                <option value="ru">Русский</option>
                <option value="en">English</option>
            </select>
            <span className="kset-said">{localizedText("Saved for this account in this browser. Applying reloads the interface.", "Сохраняется для этого аккаунта в браузере. При применении интерфейс перезагрузится.")}</span>
        </label>
        <div className="kset-acts">
            <button type="button" className="b b--m b--secondary" disabled={!dirty || hasUnsavedChanges} onClick={() => {
                try { saveLanguage(userId, language); window.location.reload(); }
                catch { setError(true); }
            }}>{localizedText("Apply language", "Применить язык")}</button>
            {dirty && hasUnsavedChanges && <span className="kset-said" role="status">{localizedText("Save or discard profile changes before changing language.", "Сначала сохраните или отмените изменения профиля.")}</span>}
            {error && <span className="kset-said kset-said--bad" role="alert">{localizedText("Could not save the language. Allow cookies and browser storage, then try again.", "Не удалось сохранить язык. Разрешите cookie и хранилище браузера и повторите попытку.")}</span>}
        </div>
    </section>;
}

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

// Next's browser-only hosts share a language-neutral first hydration frame.
export function LanguageLoading() {
    const hydrated = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
    const label = hydrated ? localizedText("Opening Lemma", "Открываем Lemma") : "Lemma";
    return <div className="page-loading" role="status" aria-label={label}><span>{label}…</span></div>;
}
