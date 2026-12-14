import { legacyLanguage, validLanguage, type InterfaceLanguage } from "./locale";

export interface LanguageTransport {
    request<T>(method: string, path: string, options?: { body?: unknown; signal?: AbortSignal; headers?: HeadersInit }): Promise<T>;
}

function decodedLanguage(record: unknown): InterfaceLanguage | null {
    if (!record || typeof record !== "object" || !("language" in record) || !(record.language === null || validLanguage(record.language))) throw new Error("Invalid account language response");
    return record.language;
}

export async function readAccountLanguage(client: LanguageTransport, signal?: AbortSignal): Promise<InterfaceLanguage | null> {
    // The response is private/no-store. A custom cache header makes browsers
    // preflight this read with a header the platform's CORS policy refuses.
    return decodedLanguage(await client.request("GET", "/users/me/language", { signal }));
}

export async function setAccountLanguage(client: LanguageTransport, language: InterfaceLanguage, signal?: AbortSignal, onlyIfUnset = false): Promise<InterfaceLanguage> {
    if (!validLanguage(language)) throw new Error("Invalid account language");
    signal?.throwIfAborted();
    const saved = decodedLanguage(await client.request("PUT", "/users/me/language", { body: { language, only_if_unset: onlyIfUnset }, signal }));
    if (!saved) throw new Error("The account language was not saved");
    return saved;
}

export async function synchronizeAccountLanguage(client: LanguageTransport, userId: string, signal?: AbortSignal): Promise<InterfaceLanguage | null> {
    const current = await readAccountLanguage(client, signal);
    signal?.throwIfAborted();
    if (current !== null) return current;
    const legacy = legacyLanguage(userId);
    return legacy ? setAccountLanguage(client, legacy, signal, true) : null;
}
