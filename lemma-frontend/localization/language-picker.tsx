"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { lemma } from "@/session/client";
import { useSession } from "@/session/session";
import { bindLanguage, holdLanguageChanges, interfaceLanguage, saveLanguage, type InterfaceLanguage } from "./locale";
import { localizedText } from "./runtime";
import { setAccountLanguage, synchronizeAccountLanguage } from "./account-language";

export function LanguagePreference({ userId, hasUnsavedChanges = false }: { userId: string; hasUnsavedChanges?: boolean }) {
    const [language, setLanguage] = useState<InterfaceLanguage>(interfaceLanguage);
    const [error, setError] = useState<"server" | "browser" | null>(null);
    const [saving, setSaving] = useState(false);
    const lifetime = useRef<AbortController | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        lifetime.current = controller;
        return () => controller.abort();
    }, [userId]);
    useEffect(() => hasUnsavedChanges ? holdLanguageChanges() : undefined, [hasUnsavedChanges]);
    const dirty = language !== interfaceLanguage();
    const label = localizedText("Interface language", "Язык интерфейса");
    return <section className="kset-form" aria-label={label}>
        <label className="kfield">
            <span>{label}</span>
            <select className="kinput" disabled={saving} value={language} onChange={(event) => { setLanguage(event.target.value as InterfaceLanguage); setError(null); }}>
                <option value="ru">Русский</option>
                <option value="en">English</option>
            </select>
            <span className="kset-said">{localizedText("Saved on your profile and synchronized across devices. Applying reloads the interface.", "Сохраняется в вашем профиле и синхронизируется между устройствами. При применении интерфейс перезагрузится.")}</span>
        </label>
        <div className="kset-acts">
            <button type="button" className="b b--m b--secondary" disabled={!dirty || hasUnsavedChanges || saving} onClick={async () => {
                const signal = lifetime.current?.signal;
                if (!signal || signal.aborted) return;
                setSaving(true);
                setError(null);
                try {
                    const saved = await setAccountLanguage(lemma(), language, signal);
                    if (signal.aborted) return;
                    try { saveLanguage(userId, saved); }
                    catch { setError("browser"); return; }
                    window.location.reload();
                } catch { if (!signal.aborted) setError("server"); }
                finally { if (!signal.aborted) setSaving(false); }
            }}>{saving ? localizedText("Saving…", "Сохраняем…") : localizedText("Apply language", "Применить язык")}</button>
            {dirty && hasUnsavedChanges && <span className="kset-said" role="status">{localizedText("Save or discard profile changes before changing language.", "Сначала сохраните или отмените изменения профиля.")}</span>}
            {error === "server" && <span className="kset-said kset-said--bad" role="alert">{localizedText("Could not save the language on your profile. Check your connection and try again.", "Не удалось сохранить язык в профиле. Проверьте соединение и повторите попытку.")}</span>}
            {error === "browser" && <span className="kset-said kset-said--bad" role="alert">{localizedText("The language is saved on your profile, but this browser blocked its cookie. Allow cookies to apply it here.", "Язык сохранён в профиле, но этот браузер заблокировал cookie. Разрешите cookie, чтобы применить его здесь.")}</span>}
        </div>
    </section>;
}

export function AccountLanguageSync() {
    const session = useSession();
    const userId = session.status === "in" ? session.user?.id : null;
    useEffect(() => {
        if (!userId) return;
        const controller = new AbortController();
        let disposed = false, pending = false, warned = false;
        const synchronize = async () => {
            if (pending || disposed || document.visibilityState === "hidden") return;
            pending = true;
            try {
                const language = await synchronizeAccountLanguage(lemma(), userId, controller.signal);
                if (!disposed) { bindLanguage(userId, language, true); warned = false; }
            } catch {
                if (!disposed && !warned) { console.warn("Account language synchronization is temporarily unavailable"); warned = true; }
            } finally { pending = false; }
        };
        const refresh = () => { void synchronize(); };
        refresh();
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        const timer = window.setInterval(refresh, 30_000);
        return () => {
            disposed = true;
            controller.abort();
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
            window.clearInterval(timer);
        };
    }, [userId]);
    return null;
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
