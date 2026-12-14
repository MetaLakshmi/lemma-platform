import { createHash } from "node:crypto";

export const INTEGRATIONS = {
    "src/session/profile-panel.tsx": "aba0352aabd53183658af1aab96c7a335f9b0fe962193df62e50e1994567e135",
    "src/session/session.tsx": "d83ca1d0a199c53915a3b1c147c2e480a5026c14bca5dda14e369c88c63bf971",
    "src/outcomes/app.tsx": "b5e2b2a853bd46c22851e2de6c361ca4a48ecf81081307f9de72b48205fad85b",
    "src/site/plugins/catalog.ts": "7efc0df2f27bf1053afbabbe051146ec2670b07e1fff39671417785730917d2d",
    "src/app/layout.tsx": "44061cbd66fdbb8e7e9bb71e725a5ed71a2c7cc8e1ac9fb4462a7cf053048cbd",
    "src/app/global-error.tsx": "4f6c7f6af710cbcdd1b8a9b486ac1e01b3dc3ce6db8ae54ab37202196ba9258b",
    "src/app/(lemma)/outcomes.tsx": "4baf6b12707113cd5433e66c527a6f0889fd47e9af275c77615286f7949da030",
    "src/app/auth/portal-host.tsx": "f0e756e99fb38c130075b78d233ac92ee02d81e9509a3ae8960ff2663400127e",
    "src/app/connect/page.tsx": "5d3c955ea8f7ec72f58b8a6144a89234abe11941b3326b7e4a20312c5e75788c",
    "src/app/sign-in-to-site/sign-in-host.tsx": "168304debb6a133bbee4a8cb76a551ca0ea4bc4679f2d685c0561fee09449dfb",
    "src/app/slack/connect/page.tsx": "453c652809662b16f5908ba89c90398139bb73762b7440370d2a0eb258401d98",
    "src/app/slack/install/page.tsx": "3cb879e62c37dd49abcc81a1c04763c51c5e318430269be7dac3bae5dc6b8bf6",
};

function addImport(source, declaration) {
    const directive = source.match(/^["']use client["'];\s*/);
    const at = directive?.[0].length ?? 0;
    return source.slice(0, at) + declaration + "\n" + source.slice(at);
}

function replaceOnce(source, pattern, replacement, file) {
    const matches = [...source.matchAll(new RegExp(pattern.source, "g"))];
    if (matches.length !== 1) throw new Error(`Language integration changed upstream: ${file}`);
    return source.replace(pattern, replacement);
}

export function integrateLanguage(original, source, file) {
    const hash = createHash("sha256").update(original.replace(/\r\n/g, "\n")).digest("hex");
    if (hash !== INTEGRATIONS[file]) throw new Error(`Review language integration for changed upstream file: ${file}`);
    if (file === "src/session/profile-panel.tsx") {
        source = addImport(source, 'import { LanguagePreference } from "@/localization/language-picker";');
        source = replaceOnce(source, /return \(\s*<form/, 'return (<><LanguagePreference userId={user.id} hasUnsavedChanges={dirty} /><form', file);
        return replaceOnce(source, /<\/form>\s*\);/, '</form></>);', file);
    }
    if (file === "src/session/session.tsx") {
        source = addImport(source, 'import { bindLanguage as __lemma_bindLanguage, profileLanguageOf as __lemma_profileLanguageOf } from "@/localization/locale";');
        return replaceOnce(source, /if \(next\.status === "authenticated" && next\.user\)\s*cache\.setQueryData\(\["current-user"\], next\.user\);/, 'if (next.status === "authenticated" && next.user) { if (!__lemma_bindLanguage(next.user.id, __lemma_profileLanguageOf(next.user))) return; cache.setQueryData(["current-user"], next.user); }', file);
    }
    if (file === "src/outcomes/app.tsx") {
        source = addImport(source, 'import { AccountLanguageSync } from "@/localization/language-picker";');
        return replaceOnce(source, /\{restored \?/, '<AccountLanguageSync />{restored ?', file);
    }
    if (file === "src/site/plugins/catalog.ts") {
        source = addImport(source, 'import { localizedCatalogue as __lemma_localizedCatalogue } from "@/localization/runtime";');
        return replaceOnce(source, /const DATA: Catalog = catalog;/, 'const DATA: Catalog = __lemma_localizedCatalogue(catalog);', file);
    }
    if (file === "src/app/layout.tsx") {
        source = addImport(source, 'import { LANGUAGE_SCRIPT as __lemma_LANGUAGE_SCRIPT } from "@/localization/locale";');
        return replaceOnce(source, /<script\s+dangerouslySetInnerHTML=\{\{\s*__html:\s*themeScript\s*\}\}\s*\/>/, '$&<script dangerouslySetInnerHTML={{ __html: __lemma_LANGUAGE_SCRIPT }} />', file);
    }
    if (file === "src/app/global-error.tsx") {
        source = addImport(source, 'import { interfaceLanguage as __lemma_interfaceLanguage } from "@/localization/locale";');
        return replaceOnce(source, /lang="ru"/, 'lang={__lemma_interfaceLanguage()}', file);
    }
    source = addImport(source, 'import { LanguageLoading } from "@/localization/language-picker";');
    source = replaceOnce(source, /loading:\s*\(\)\s*=>\s*<(?:StartScreen|PageLoading)\b[^>]*\/>/, 'loading: () => <LanguageLoading />', file);
    source = source.replace(/import \{ (?:StartScreen|PageLoading) \} from ["'][^"']+["'];\s*/g, "");
    return source.replace(/import \{([^}]+)\} from "@\/localization\/runtime";\s*/g, (statement, names) => {
        const kept = names.split(",").filter((entry) => {
            const alias = entry.trim().split(/\s+as\s+/).at(-1);
            return (source.match(new RegExp(`\\b${alias}\\b`, "g")) ?? []).length > 1;
        });
        return kept.length ? `import {${kept.join(",")}} from "@/localization/runtime";\n` : "";
    });
}
