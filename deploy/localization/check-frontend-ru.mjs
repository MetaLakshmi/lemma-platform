#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertRussianFrontend, localizationFingerprint } from "./release-guard.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const exec = promisify(execFile);
async function docker(args) {
    try {
        return (await exec("docker", args, { cwd: path.join(repository, "deploy/compose"), maxBuffer: 8 * 1024 * 1024, timeout: 60000 })).stdout;
    } catch {
        // Compose resolves private environment values; never include its output in errors.
        throw new Error(`Russian frontend preflight failed: docker ${args[0]} ${args[1]}`);
    }
}

const resolved = JSON.parse(await docker(["compose", "config", "--format", "json"]));
const reference = resolved.services.frontend.image;
if (!/^lemma-frontend-ru:[a-f0-9]{40}$/.test(reference)) throw new Error("The Russian frontend override is missing; refusing the official English image");
const metadata = JSON.parse(await docker(["image", "inspect", reference, "--format", '{"id":{{json .Id}},"labels":{{json .Config.Labels}}}']));
const fingerprint = await localizationFingerprint(path.join(repository, "lemma-frontend/localization"));
console.log(JSON.stringify(assertRussianFrontend(resolved.services, metadata, fingerprint)));
