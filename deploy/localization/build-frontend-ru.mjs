#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { assertCatalogueVersion, localizationFingerprint } from "./release-guard.mjs";

const exec = promisify(execFile);
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const localization = path.join(repository, "lemma-frontend/localization");
const compose = path.join(repository, "deploy/compose");
const args = process.argv.slice(2);
if (args.includes("--help")) {
    console.log("node deploy/localization/build-frontend-ru.mjs [--version X.Y.Z] [--manifest path] [--check-only]");
    process.exit(0);
}
let version = JSON.parse(await readFile(path.join(localization, "ru.json"), "utf8")).upstreamVersion;
let manifestFile;
let checkOnly = false;
for (let index = 0; index < args.length; index++) {
    if (args[index] === "--version") version = args[++index];
    else if (args[index] === "--manifest") manifestFile = args[++index];
    else if (args[index] === "--check-only") checkOnly = true;
    else throw new Error(`Unknown argument: ${args[index]}`);
}
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("An explicit stable version X.Y.Z is required");

async function capture(command, commandArgs, cwd = repository) {
    try {
        return (await exec(command, commandArgs, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
    } catch {
        // In particular, never dump captured Compose configuration or secrets.
        throw new Error(`${command} ${commandArgs.slice(0, 2).join(" ")} failed`);
    }
}
async function run(command, commandArgs, cwd = repository) {
    await new Promise((resolve, reject) => {
        const child = spawn(command, commandArgs, { cwd, stdio: "inherit" });
        child.on("error", reject);
        child.on("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} failed (${signal ?? code})`)));
    });
}

const url = `https://github.com/lemma-work/lemma-platform/releases/download/v${version}/lemma-local.json`;
const response = manifestFile ? null : await fetch(url, { signal: AbortSignal.timeout(60000) });
if (response && !response.ok) throw new Error(`Release manifest: HTTP ${response.status}`);
const manifest = JSON.parse(manifestFile ? await readFile(path.resolve(manifestFile), "utf8") : await response.text());
const sourceSha = manifest.source_sha;
if (manifest.version !== version || !/^[a-f0-9]{40}$/.test(sourceSha)) throw new Error("Invalid release version/source SHA");
assertCatalogueVersion(JSON.parse(await readFile(path.join(localization, "ru.json"), "utf8")).upstreamVersion, version);
try {
    await capture("git", ["cat-file", "-e", `${sourceSha}^{commit}`]);
} catch {
    await run("git", ["fetch", "--no-tags", "origin", `refs/tags/v${version}`]);
    if (await capture("git", ["rev-parse", "FETCH_HEAD^{commit}"]) !== sourceSha) throw new Error("Release tag does not match manifest SHA");
}
const reportDirectory = path.join(os.homedir(), ".local/state/lemma/localization", sourceSha);
await mkdir(reportDirectory, { recursive: true });
await writeFile(path.join(reportDirectory, "release.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const temporary = await mkdtemp(path.join(os.tmpdir(), "lemma-ru-build-"));
try {
    const archive = path.join(temporary, "source.tar");
    await capture("git", ["archive", "--format=tar", "--output", archive, sourceSha]);
    const context = path.join(temporary, "source");
    await mkdir(context);
    await capture("tar", ["-xf", archive, "-C", context]);
    const frontend = path.join(context, "lemma-frontend");
    await cp(localization, path.join(frontend, "localization"), { recursive: true });
    const cli = path.join(localization, "cli.mjs");
    const inventory = await capture(process.execPath, [cli, "extract", frontend]);
    await writeFile(path.join(reportDirectory, "source-messages.json"), `${inventory}\n`);
    console.log(`Checking Russian catalogue against Lemma ${version} (${sourceSha})`);
    console.log(`Translation review report: ${reportDirectory}/source-messages.json`);
    await run(process.execPath, [cli, "check", frontend]);
    if (checkOnly) process.exitCode = 0;
    else {
        const dockerfilePath = path.join(frontend, "Dockerfile");
        let dockerfile = await readFile(dockerfilePath, "utf8");
        if ((dockerfile.match(/^RUN npm run build\s*$/gm) ?? []).length !== 1) throw new Error("Upstream Docker build changed; review the localization injection");
        dockerfile = dockerfile.replace(/^RUN npm run build\s*$/m, 'ENV NODE_OPTIONS="--max-old-space-size=3072"\nRUN touch .lemma-localization-staging && node localization/cli.mjs apply . && npm run build -- --webpack');
        await writeFile(dockerfilePath, dockerfile);
        const configPath = path.join(frontend, "next.config.ts");
        let nextConfig = await readFile(configPath, "utf8");
        const defaultExport = /^export default ([a-zA-Z_$][\w$]*);\s*$/m;
        if (!defaultExport.test(nextConfig)) throw new Error("Upstream Next config changed; review the build-worker configuration");
        nextConfig = nextConfig.replace(defaultExport, (_, name) => `${name}.experimental = { ...${name}.experimental, cpus: 1, webpackMemoryOptimizations: true, webpackBuildWorker: true };\nexport default ${name};\n`);
        await writeFile(configPath, nextConfig);
        // Only public frontend settings become image build arguments.
        const resolved = JSON.parse(await capture("docker", ["compose", "config", "--format", "json"], compose));
        const environment = resolved.services.frontend.environment;
        const publicSettings = ["NEXT_PUBLIC_API_URL", "NEXT_PUBLIC_AUTH_URL", "NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_APPS_DOMAIN_SUFFIX", "NEXT_PUBLIC_ANALYTICS_INGEST_HOST", "NEXT_PUBLIC_ANALYTICS_ASSETS_HOST"];
        const image = `lemma-frontend-ru:${sourceSha}`;
        const dockerArgs = ["build", "--progress=plain", "--file", dockerfilePath, "--tag", image,
            "--label", `org.opencontainers.image.revision=${sourceSha}`, "--label", "work.lemma.locale=ru",
            "--label", `work.lemma.localization.revision=${await capture("git", ["rev-parse", "HEAD"])}`,
            "--label", `work.lemma.localization.sha256=${await localizationFingerprint(localization)}`,
            "--build-arg", "NEXT_PUBLIC_DATA=live"];
        for (const setting of publicSettings) if (environment[setting] !== undefined) dockerArgs.push("--build-arg", `${setting}=${environment[setting]}`);
        dockerArgs.push(context);
        await run("docker", dockerArgs);
        console.log(`Built ${image}. Deploy only with the matching LEMMA_RELEASE_SHA.`);
    }
} finally {
    await rm(temporary, { recursive: true, force: true });
}
