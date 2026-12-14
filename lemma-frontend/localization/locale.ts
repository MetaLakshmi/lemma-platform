export type InterfaceLanguage = "ru" | "en";

export const LANGUAGE_COOKIE = "lemma-ui-language";
export const LANGUAGE_PREFIX = "lemma-app:ui-language:";

export function validLanguage(value: unknown): value is InterfaceLanguage {
    return value === "ru" || value === "en";
}

export function languageFromCookie(cookie: string): InterfaceLanguage {
    const value = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(LANGUAGE_COOKIE + "="))?.slice(LANGUAGE_COOKIE.length + 1);
    return validLanguage(value) ? value : "ru";
}

export function interfaceLanguage(): InterfaceLanguage {
    return loadedLanguage;
}

// Every module in a document uses one language, including constant labels.
// Cookies are shared across tabs; a changed preference starts a new document.
const loadedLanguage = typeof document === "undefined" ? "ru" : languageFromCookie(document.cookie);

export function isRussian(): boolean {
    return interfaceLanguage() === "ru";
}

export function interfaceLocale(): string {
    return isRussian() ? "ru-RU" : "en-US";
}

type Store = Pick<Storage, "getItem" | "setItem">;

export function preferredLanguage(store: Store, userId: string): InterfaceLanguage {
    const value = store.getItem(LANGUAGE_PREFIX + userId);
    return validLanguage(value) ? value : "ru";
}

export function legacyLanguage(userId: string): InterfaceLanguage | undefined {
    try {
        const value = localStorage.getItem(LANGUAGE_PREFIX + userId);
        return validLanguage(value) ? value : undefined;
    } catch { return undefined; }
}

export function profileLanguageOf(user: unknown): InterfaceLanguage | null | undefined {
    if (!user || typeof user !== "object" || !("interface_language" in user)) return undefined;
    const value = user.interface_language;
    return value === null || validLanguage(value) ? value : undefined;
}

function cacheLanguage(userId: string, language: InterfaceLanguage): void {
    try { localStorage.setItem(LANGUAGE_PREFIX + userId, language); }
    catch { /* The server profile still persists when browser storage is refused. */ }
}

function cookieFor(language: InterfaceLanguage): string {
    return `${LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

export function saveLanguage(userId: string, language: InterfaceLanguage): void {
    if (!userId || !validLanguage(language)) throw new Error("Invalid interface language");
    latestAccountChoice = { userId, language };
    cacheLanguage(userId, language);
    document.cookie = cookieFor(language);
    if (languageFromCookie(document.cookie) !== language) throw new Error("Language cookies are unavailable");
    document.documentElement.lang = language;
}

let activeUser: string | null = null;
let watching = false;
let reloading = false;
let holds = 0;
let latestAccountChoice: { userId: string; language: InterfaceLanguage } | null = null;

export function holdLanguageChanges(): () => void {
    holds++;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        holds--;
        if (!holds && activeUser) bindLanguage(activeUser, latestAccountChoice?.userId === activeUser ? latestAccountChoice.language : undefined);
    };
}

// Account-scoped preferences stay out of organization data and auth storage.
export function bindLanguage(userId: string, accountLanguage?: InterfaceLanguage | null, confirmed = false): boolean {
    if (typeof window === "undefined") return true;
    if (reloading) return false;
    activeUser = userId;
    if (!watching) {
        watching = true;
        window.addEventListener("storage", (event) => {
            if (activeUser && event.key === LANGUAGE_PREFIX + activeUser) bindLanguage(activeUser, legacyLanguage(activeUser), true);
        });
    }
    try {
        if (validLanguage(accountLanguage) && (confirmed || latestAccountChoice?.userId !== userId)) {
            latestAccountChoice = { userId, language: accountLanguage };
            cacheLanguage(userId, accountLanguage);
        }
        const preferred = latestAccountChoice?.userId === userId ? latestAccountChoice.language : legacyLanguage(userId) ?? "ru";
        if (preferred === interfaceLanguage()) return true;
        if (holds) return true;
        document.cookie = cookieFor(preferred);
        if (languageFromCookie(document.cookie) !== preferred) return true;
        reloading = true;
        window.location.reload();
        return false;
    } catch {
        // Refused storage leaves a usable interface in its current language.
        return true;
    }
}

export const LANGUAGE_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|;\\s*)lemma-ui-language=(ru|en)(?:;|$)/);document.documentElement.lang=m?m[1]:'ru'}catch(e){}})();`;
