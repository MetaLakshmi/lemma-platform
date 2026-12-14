import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertCatalogueVersion, assertRussianFrontend, localizationFingerprint } from "./release-guard.mjs";

const sha = "a".repeat(40);
const fingerprint = "b".repeat(64);
function fixture() {
    return {
        services: { api: { environment: { LEMMA_RELEASE_SHA: sha } }, frontend: { image: `lemma-frontend-ru:${sha}`, pull_policy: "never" } },
        image: { id: `sha256:${"c".repeat(64)}`, labels: { "work.lemma.locale": "ru", "org.opencontainers.image.revision": sha, "work.lemma.localization.sha256": fingerprint } },
    };
}

test("the matching reviewed Russian build passes without exposing resolved environment values", () => {
    const { services, image } = fixture();
    services.api.environment.PRIVATE_SETTING = "must-stay-private";
    const report = assertRussianFrontend(services, image, fingerprint);
    assert.equal(report.locale, "ru");
    assert.equal(report.image, `lemma-frontend-ru:${sha}`);
    assert.ok(!JSON.stringify(report).includes("must-stay-private"));
});

test("English, stale release, moving tags, registry pulls and stale catalogue builds are rejected", () => {
    for (const mutate of [
        ({ services }) => { services.frontend.image = "ghcr.io/lemma-work/lemma-frontend:latest"; },
        ({ services }) => { services.api.environment.LEMMA_RELEASE_SHA = "d".repeat(40); },
        ({ services }) => { services.api.environment.LEMMA_RELEASE_SHA = "latest"; },
        ({ services }) => { services.frontend.pull_policy = "always"; },
        ({ image }) => { image.labels["work.lemma.locale"] = "en"; },
        ({ image }) => { image.labels["org.opencontainers.image.revision"] = "d".repeat(40); },
        ({ image }) => { image.labels["work.lemma.localization.sha256"] = "d".repeat(64); },
        ({ image }) => { delete image.labels["work.lemma.localization.sha256"]; },
        ({ image }) => { image.id = "latest"; },
    ]) {
        const data = fixture();
        mutate(data);
        assert.throws(() => assertRussianFrontend(data.services, data.image, fingerprint));
    }
});

test("the image fingerprint changes when any translation input changes", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "lemma-ru-fingerprint-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const names = ["cli.mjs", "engine.mjs", "ru.json", "runtime.ts", "scope.json"];
    for (const name of names) await writeFile(path.join(directory, name), "original");
    const original = await localizationFingerprint(directory);
    assert.equal(await localizationFingerprint(directory), original);
    for (const name of names) {
        await writeFile(path.join(directory, name), "changed");
        assert.notEqual(await localizationFingerprint(directory), original, name);
        await writeFile(path.join(directory, name), "original");
    }
});

test("a new upstream version requires an explicit catalogue review", () => {
    assertCatalogueVersion("0.11.0", "0.11.0");
    assert.throws(() => assertCatalogueVersion("0.11.0", "0.12.0"), /catalogue/);
});
