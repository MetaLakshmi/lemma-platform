import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const LOCALIZATION_FILES = ["cli.mjs", "engine.mjs", "ru.json", "runtime.ts", "locale.ts", "scope.json", "language-picker.tsx", "account-language.ts", "integrations.mjs"];

export async function localizationFingerprint(directory) {
    const hash = createHash("sha256");
    for (const name of LOCALIZATION_FILES) {
        hash.update(name).update("\0").update(await readFile(path.join(directory, name))).update("\0");
    }
    return hash.digest("hex");
}

export function assertCatalogueVersion(catalogueVersion, releaseVersion) {
    if (catalogueVersion !== releaseVersion) throw new Error("Review and version the Russian catalogue for the target release first");
}

export function assertRussianFrontend(services, image, fingerprint) {
    if (!/^sha256:[a-f0-9]{64}$/.test(image.id ?? "")) throw new Error("A concrete frontend image ID is required");
    const sha = services.api?.environment?.LEMMA_RELEASE_SHA;
    if (!/^[a-f0-9]{40}$/.test(sha ?? "")) throw new Error("A pinned release source SHA is required");
    const frontend = services.frontend;
    if (frontend?.image !== `lemma-frontend-ru:${sha}` || frontend.pull_policy !== "never") {
        throw new Error("Compose must pin the locally built Russian frontend to the same release, with pull_policy: never");
    }
    if (image.labels?.["work.lemma.locale"] !== "ru" || image.labels?.["org.opencontainers.image.revision"] !== sha) {
        throw new Error("The frontend image is not the Russian build of the configured release");
    }
    if (image.labels?.["work.lemma.localization.sha256"] !== fingerprint) {
        throw new Error("The frontend image does not contain the current reviewed localization; rebuild it first");
    }
    return { source_sha: sha, image: frontend.image, image_id: image.id, localization_sha256: fingerprint, locale: "ru" };
}
