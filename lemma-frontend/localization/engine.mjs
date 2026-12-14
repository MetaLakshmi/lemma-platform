import ts from "typescript";
import { createHash } from "node:crypto";

const uiNames = /^(?:title|label|description|placeholder|alt|message|text|hint|tooltip|summary|emptyText|emptyMessage|buttonLabel|confirmLabel|cancelLabel|aria-label|aria-description|aria-placeholder)$/;
const uiAttributeNames = /^(?:line|words|word|tip|slow|note|body|headline|blurb|tag|tagline|lead|detail|caption|subtitle|heading|empty|sub)$/;
const isUiAttribute = (name) => uiNames.test(name) || uiAttributeNames.test(name);
const textNames = /(?:Label|Title|Description|Message|Text|Words|Line|Blurb|Lead|Detail|Summary|Placeholder|Tooltip|Hint|Error|Notice|Caption|Subtitle|Heading)$/i;
const uiCalls = /^(?:alert|confirm|prompt|toast|showToast|notify|setError|setMessage|setNotice|setStatusMessage|setSuccess|setFeedback|setCopyStatus|setSaveError|setLoadError|setDeleteError)$/;
const codeTags = new Set(["code", "pre", "kbd", "script", "style", "samp", "textarea"]);
const entities = { amp: "&", apos: "'", gt: ">", ldquo: "“", lt: "<", nbsp: "\u00a0", quot: '"', rarr: "→", rdquo: "”", rsquo: "’" };

export function decodeEntities(text) {
    return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
        if (entity.startsWith("#x")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
        if (entity.startsWith("#")) return String.fromCodePoint(Number(entity.slice(1)));
        if (!(entity in entities)) throw new Error(`Unknown JSX entity: ${whole}`);
        return entities[entity];
    });
}

export function jsxText(text) {
    const lines = text.replace(/\r/g, "").split("\n");
    const last = lines.findLastIndex((line) => /[^ \t]/.test(line));
    return decodeEntities(lines.map((line, index) => {
        let value = line.replace(/\t/g, " ");
        if (index !== 0) value = value.replace(/^ +/, "");
        if (index !== lines.length - 1) value = value.replace(/ +$/, "");
        return value && index !== last ? `${value} ` : value;
    }).join(""));
}

export function slots(text) {
    return [...text.matchAll(/\{(\d+)\}/g)].map((match) => Number(match[1])).sort((a, b) => a - b);
}

export function validateMessage(source, message) {
    const text = typeof message === "string" ? message : message?.text;
    if (typeof text !== "string" || !text.trim()) throw new Error(`Empty translation: ${source}`);
    const expected = slots(source);
    const actual = slots(text);
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error(`Placeholder mismatch: ${source} -> ${text}`);
    if (typeof message !== "string") {
        for (const [name, word] of Object.entries(message.plurals ?? {})) {
            if (!expected.includes(word.argument) || !["one", "few", "many", "other"].every((form) => typeof word[form] === "string")) {
                throw new Error(`Invalid plural ${name}: ${source}`);
            }
        }
        for (const match of text.matchAll(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g)) {
            if (!message.plurals?.[match[1]]) throw new Error(`Unknown plural placeholder: ${match[1]}`);
        }
    }
}

function nameOf(node) {
    return node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : "";
}

function insideCode(node) {
    for (let cursor = node.parent; cursor; cursor = cursor.parent) {
        if (ts.isJsxElement(cursor) && codeTags.has(cursor.openingElement.tagName.getText())) return true;
    }
    return false;
}

// Only the result branches of a display expression are text. Conditions, API
// arguments, object keys, route strings and enum comparisons are never messages.
function isDisplayValue(node, displayFunctions = []) {
    let value = node;
    for (let parent = value.parent; parent; value = parent, parent = parent.parent) {
        if (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isNonNullExpression(parent)) continue;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === value && /^trim(?:Start|End)?$/.test(parent.name.text) && ts.isCallExpression(parent.parent) && parent.parent.arguments.length === 0) {
            parent = parent.parent;
            continue;
        }
        if (ts.isConditionalExpression(parent)) {
            if (value === parent.condition) return false;
            continue;
        }
        if (ts.isBinaryExpression(parent)) {
            if ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(parent.operatorToken.kind) && value === parent.right) continue;
            return false;
        }
        if (ts.isJsxExpression(parent)) {
            const container = parent.parent;
            return !ts.isJsxAttribute(container) || isUiAttribute(nameOf(container.name));
        }
        if (ts.isJsxAttribute(parent)) return isUiAttribute(nameOf(parent.name));
        if (ts.isPropertyAssignment(parent)) return parent.initializer === value && uiNames.test(nameOf(parent.name));
        if (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isPropertyDeclaration(parent)) return textNames.test(nameOf(parent.name));
        if (ts.isBindingElement(parent)) return parent.initializer === value && textNames.test(nameOf(parent.name));
        if (ts.isArrayLiteralExpression(parent)) continue;
        if (ts.isCallExpression(parent)) {
            if (parent.expression === value) return false;
            const callee = parent.expression;
            if (ts.isIdentifier(callee)) return uiCalls.test(callee.text) || /^set.*(?:Error|Notice|Message)$/.test(callee.text);
            return ts.isPropertyAccessExpression(callee) && /^(?:toast|notification|message)$/.test(callee.expression.getText());
        }
        if (ts.isNewExpression(parent)) return parent.expression.getText() === "Error";
        if (ts.isReturnStatement(parent) || ts.isArrowFunction(parent)) {
            let cursor = parent;
            while (cursor && !ts.isFunctionDeclaration(cursor) && !ts.isFunctionExpression(cursor) && !ts.isArrowFunction(cursor) && !ts.isMethodDeclaration(cursor)) cursor = cursor.parent;
            const functionName = nameOf(cursor?.name) || (ts.isVariableDeclaration(cursor?.parent) ? nameOf(cursor.parent.name) : "");
            return textNames.test(functionName) || /^(?:format|describe|humanize)/.test(functionName) || displayFunctions.includes(functionName);
        }
        return false;
    }
    return false;
}

function humanText(text) {
    if (/^[a-z\d]+[.:/][a-z\d:./_-]+$/.test(text)) return false;
    return /[A-Za-z]{2}/.test(text) && !/^(?:https?:\/\/|\/|--|[\w.+-]+@[\w.-]+\.[a-z]+$)/i.test(text) && !/^\$?[a-z]+(?:[_-][a-z\d]+)+$/.test(text);
}

// Reviewable escape hatch for presentation dictionaries and copy helpers that
// do not have a conventional label/title name. Never use it in code positions.
function safeExtraValue(node) {
    let value = node;
    for (let parent = value.parent; parent; value = parent, parent = parent.parent) {
        if (ts.isLiteralTypeNode(parent) || ts.isImportDeclaration(parent) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isCaseClause(parent)) return false;
        if (ts.isJsxAttribute(parent)) return isUiAttribute(nameOf(parent.name)) || textNames.test(nameOf(parent.name));
        if (ts.isPropertyAssignment(parent)) return parent.name !== value && !/^(?:className|style|fontFamily|font|display|position|overflow|grid|color|background|content|path|url|href|src|id|type|name|value|prompt|instructions|system)$/.test(nameOf(parent.name));
        if (ts.isBinaryExpression(parent) && parent.operatorToken.kind !== ts.SyntaxKind.PlusToken && ![ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(parent.operatorToken.kind)) return false;
        if (ts.isConditionalExpression(parent) && parent.condition === value) return false;
        if (ts.isCallExpression(parent)) {
            const call = parent.expression.getText();
            if (/^(?:api|fetch|request)$|^(?:lemma|client|backend|sdk|console|logger)\./.test(call)) return false;
            if (/(?:includes|startsWith|endsWith|replace|replaceAll|match|split|join|test|querySelector|createElement|setAttribute|setItem|fetch|request|post|put|patch|send|exec|spawn|log|warn|error|debug|cx|cn|classNames)$/.test(call) && !/^(?:toast|notification)\./.test(call)) return false;
            return true;
        }
        if (ts.isVariableDeclaration(parent) || ts.isReturnStatement(parent) || ts.isArrowFunction(parent) || ts.isNewExpression(parent)) return true;
        if (ts.isExpressionStatement(parent)) return false;
    }
    return false;
}

function plausibleProse(text) {
    return text.length < 1600 && /[A-Za-z]{2}\s+[A-Za-z]{2}/.test(text)
        && !/^(?:use (?:client|server|strict)|\s*[<{$/]|npm |npx |cd |git |curl |node |python |docker |uv |wsl |ssh |lemma |application\/|text\/)/.test(text)
        && !/__|--|var\(|\\[snrd]|[a-z][a-z-]+[=:]/.test(text);
}

function templateKey(node) {
    return node.head.text + node.templateSpans.map((span, index) => `{${index}}${span.literal.text}`).join("");
}

function knownString(node) {
    if (ts.isParenthesizedExpression(node)) return knownString(node.expression);
    return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)
        || (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && (knownString(node.left) || knownString(node.right)));
}

function literalObject(factory, value) {
    if (typeof value === "string") return factory.createStringLiteral(value);
    if (typeof value === "number") return factory.createNumericLiteral(value);
    return factory.createObjectLiteralExpression(Object.entries(value).map(([key, child]) => factory.createPropertyAssignment(factory.createStringLiteral(key), literalObject(factory, child))));
}

export function transformSource(source, file, catalogue = null, review = catalogue ?? {}) {
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    if (sourceFile.parseDiagnostics.length) throw new Error(`Cannot parse ${file}`);
    const messages = [];
    const missing = [];
    const helpers = new Set();
    const functionOutputs = [];
    const replacedFunctions = new Set();
    const additional = new Set(review.additional?.[file] ?? []);
    const displayValue = (node) => isDisplayValue(node, review.displayFunctions?.[file] ?? []);
    const reviewRequired = [];
    const f = ts.factory;
    const selectable = Boolean(catalogue?.selectable);
    function lookup(text, node, kind) {
        const key = text.trim();
        if (review.nonUi?.[file]?.[key]) return null;
        if (!humanText(key)) return null;
        const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        messages.push({ key, file, line: position.line + 1, kind });
        if (!catalogue) return null;
        const message = catalogue.contexts?.[file]?.[key] ?? catalogue.messages[key];
        if (message === undefined) {
            if (!catalogue.ignored?.[key]) missing.push(key);
            return null;
        }
        validateMessage(key, message);
        const leading = text.slice(0, text.length - text.trimStart().length);
        const trailing = text.slice(text.trimEnd().length);
        return typeof message === "string" ? `${leading}${message}${trailing}` : { ...message, text: `${leading}${message.text}${trailing}` };
    }
    function translatedExpression(message, values, rich = false, english = "") {
        if (selectable) {
            const helper = !values.length && typeof message === "string" ? "localizedText" : rich ? "renderLocalizedMessage" : "formatLocalizedMessage";
            helpers.add(helper);
            const args = [f.createStringLiteral(english), literalObject(f, message)];
            if (helper !== "localizedText") args.push(f.createArrayLiteralExpression(values));
            return f.createCallExpression(f.createIdentifier(`__lemma_${helper}`), undefined, args);
        }
        if (!values.length && typeof message === "string") return f.createStringLiteral(message);
        const helper = rich ? "renderRussianMessage" : "formatRussianMessage";
        helpers.add(helper);
        return f.createCallExpression(f.createIdentifier(`__lemma_${helper}`), undefined, [literalObject(f, message), f.createArrayLiteralExpression(values)]);
    }
    const result = ts.transform(sourceFile, [(context) => {
        function visit(node) {
            const replacement = ts.isFunctionDeclaration(node) ? review.functions?.[file]?.[nameOf(node.name)] : null;
            if (catalogue && replacement) {
                const sha = createHash("sha256").update(node.getText(sourceFile)).digest("hex");
                if (sha !== replacement.sha256) throw new Error(`Display formatter changed upstream; review ${file}:${nameOf(node.name)}`);
                const parsed = ts.createSourceFile(file, replacement.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
                if (parsed.parseDiagnostics.length || parsed.statements.length !== 1 || !ts.isFunctionDeclaration(parsed.statements[0]) || nameOf(parsed.statements[0].name) !== nameOf(node.name)) throw new Error("Invalid localized display formatter");
                let translated = replacement.source;
                if (selectable) {
                    helpers.add("isRussian");
                    let body = node.body.getText(sourceFile).slice(1, -1);
                    const automaticDate = /(\.toLocale(?:DateString|TimeString|String)\()\[\]/g;
                    if (automaticDate.test(body)) {
                        helpers.add("interfaceLocale");
                        body = body.replace(automaticDate, "$1__lemma_interfaceLocale()");
                    }
                    const start = parsed.statements[0].body.getStart(parsed) + 1;
                    translated = translated.slice(0, start) + `\nif (!__lemma_isRussian()) {${body}}\n` + translated.slice(start);
                }
                functionOutputs.push([ts.createPrinter().printNode(ts.EmitHint.Unspecified, node, sourceFile), translated]);
                replacedFunctions.add(nameOf(node.name));
                return node;
            }
            if (ts.isFunctionDeclaration(node) && /^(?:instructionsFor|resourceInstructions|[a-z]\w*(?:Prompt|Instructions))$/.test(nameOf(node.name))) return node;
            if (ts.isLiteralTypeNode(node)) {
                let alias = node.parent;
                while (alias && !ts.isTypeAliasDeclaration(alias)) alias = alias.parent;
                if (alias && review.localizedTypes?.[file]?.includes(nameOf(alias.name)) && ts.isStringLiteral(node.literal)) {
                    const message = lookup(node.literal.text, node.literal, "display-type");
                    if (message !== null) {
                        if (typeof message !== "string") throw new Error("A display literal type needs a plain string");
                        return selectable ? f.createUnionTypeNode([node, f.createLiteralTypeNode(f.createStringLiteral(message))]) : f.updateLiteralTypeNode(node, f.createStringLiteral(message));
                    }
                }
                return node;
            }
            // Protected code examples and reserved messages are outside translation.
            if ((ts.isJsxElement(node) && codeTags.has(node.openingElement.tagName.getText())) || insideCode(node)) return node;
            if (catalogue && ts.isConditionalExpression(node) && ts.isBinaryExpression(node.condition) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.condition.operatorToken.kind) && ts.isStringLiteral(node.whenTrue) && ts.isStringLiteral(node.whenFalse)) {
                const { left, right } = node.condition;
                const count = ts.isNumericLiteral(right) && right.text === "1" ? left : ts.isNumericLiteral(left) && left.text === "1" ? right : null;
                const singular = node.whenTrue.text.match(/^(\s*)([A-Za-z]+)([^A-Za-z]*)$/);
                const plural = node.whenFalse.text.match(/^(\s*)([A-Za-z]+)([^A-Za-z]*)$/);
                const forms = singular && plural ? catalogue.countedWords?.[`${singular[2]}|${plural[2]}`] : null;
                let display = displayValue(node);
                if (ts.isTemplateSpan(node.parent) && ts.isTemplateExpression(node.parent.parent)) {
                    const template = node.parent.parent;
                    display ||= displayValue(template) || additional.has(templateKey(template).trim());
                }
                if (count && forms && display && singular[1] === plural[1] && singular[3] === plural[3]) {
                    if (selectable) {
                        helpers.add("localizedCountedWord");
                        return f.createCallExpression(f.createIdentifier("__lemma_localizedCountedWord"), undefined, [count, node.whenTrue, node.whenFalse, literalObject(f, Object.fromEntries(Object.entries(forms).map(([key, value]) => [key, `${singular[1]}${value}${singular[3]}`])))]);
                    }
                    helpers.add("russianCountedWord");
                    return f.createCallExpression(f.createIdentifier("__lemma_russianCountedWord"), undefined, [count, literalObject(f, Object.fromEntries(Object.entries(forms).map(([key, value]) => [key, `${singular[1]}${value}${singular[3]}`])))]);
                }
            }
            if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
                const original = node;
                const updated = ts.visitEachChild(node, visit, context);
                const children = original.children;
                let text = "";
                const values = [];
                let containsText = false;
                children.forEach((child, index) => {
                    if (ts.isJsxText(child)) {
                        const part = jsxText(child.text);
                        text += part;
                        containsText ||= /[A-Za-z]{2}/.test(part);
                    } else if (ts.isJsxExpression(child) && !child.expression) {
                        // Comments have no rendered value.
                    } else if (ts.isJsxExpression(child) && (ts.isStringLiteral(child.expression) || ts.isNoSubstitutionTemplateLiteral(child.expression))) {
                        text += child.expression.text;
                        containsText ||= /[A-Za-z]{2}/.test(child.expression.text);
                    } else {
                        const translated = updated.children[index];
                        text += `{${values.length}}`;
                        values.push(ts.isJsxExpression(translated) ? translated.expression : translated);
                    }
                });
                const message = containsText ? lookup(text, original, "jsx") : null;
                if (message === null) return updated;
                const localized = [f.createJsxExpression(undefined, translatedExpression(message, values, true, text))];
                return ts.isJsxElement(updated)
                    ? f.updateJsxElement(updated, updated.openingElement, localized, updated.closingElement)
                    : f.updateJsxFragment(updated, updated.openingFragment, localized, updated.closingFragment);
            }
            // Single quoted JSX attributes must be printed as expressions: TS's
            // JS string escaping is not JSX attribute escaping.
            if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer) && isUiAttribute(nameOf(node.name))) {
                const message = lookup(decodeEntities(node.initializer.text), node, "attribute");
                if (message !== null) return f.updateJsxAttribute(node, node.name, f.createJsxExpression(undefined, translatedExpression(message, [], false, decodeEntities(node.initializer.text))));
                return node;
            }
            if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && knownString(node)) {
                let text = "";
                const values = [];
                function append(part) {
                    if (ts.isStringLiteral(part) || ts.isNoSubstitutionTemplateLiteral(part)) text += part.text;
                    else if (ts.isParenthesizedExpression(part) && knownString(part.expression)) append(part.expression);
                    else if (ts.isBinaryExpression(part) && part.operatorToken.kind === ts.SyntaxKind.PlusToken && knownString(part)) {
                        if (knownString(part.left)) append(part.left);
                        else { text += `{${values.length}}`; values.push(part.left); }
                        append(part.right);
                    } else { text += `{${values.length}}`; values.push(part); }
                }
                append(node);
                if (review.nonUi?.[file]?.[text.trim()]) return node;
                if (displayValue(node) || (additional.has(text.trim()) && safeExtraValue(node))) {
                    const message = lookup(text, node, "concatenation");
                    if (message !== null) return translatedExpression(message, values.map((value) => ts.visitNode(value, visit)), false, text);
                }
            }
            if (ts.isTemplateExpression(node)) {
                let text = node.head.text;
                const values = [];
                for (const span of node.templateSpans) {
                    text += `{${values.length}}${span.literal.text}`;
                    values.push(ts.visitNode(span.expression, visit));
                }
                const eligible = displayValue(node) || (additional.has(text.trim()) && safeExtraValue(node));
                if (!eligible && safeExtraValue(node) && plausibleProse(text) && !review.nonUi?.[file]?.[text.trim()]) reviewRequired.push({ key: text.trim(), file });
                const message = eligible ? lookup(text, node, "template") : null;
                if (message !== null) return translatedExpression(message, values, false, text);
            }
            if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
                // Parent JSX grouping handles its own literal children once.
                if (ts.isJsxExpression(node.parent) && (ts.isJsxElement(node.parent.parent) || ts.isJsxFragment(node.parent.parent)) && node.parent.parent.children.some((child) => ts.isJsxText(child) && /[A-Za-z]{2}/.test(child.text))) return node;
                const eligible = displayValue(node) || review.displayConstants?.[file]?.includes(node.text) || (additional.has(node.text.trim()) && safeExtraValue(node));
                if (!eligible && safeExtraValue(node) && plausibleProse(node.text) && !review.nonUi?.[file]?.[node.text.trim()]) reviewRequired.push({ key: node.text.trim(), file });
                const message = eligible ? lookup(node.text, node, "literal") : null;
                if (message !== null) {
                    const expression = translatedExpression(message, [], false, node.text);
                    // A plain string parameter default widens to string; a
                    // generic bilingual call would otherwise narrow callers.
                    if (selectable && ts.isParameter(node.parent) && !node.parent.type) return f.createAsExpression(expression, f.createKeywordTypeNode(ts.SyntaxKind.StringKeyword));
                    return selectable && ts.isJsxAttribute(node.parent) ? f.createJsxExpression(undefined, expression) : expression;
                }
            }
            // Display locales only: preserve en-CA/sv date-input/ISO formatting.
            if (catalogue && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /^(?:toLocaleString|toLocaleDateString|toLocaleTimeString)$/.test(node.expression.name.text)) {
                const [locale, ...rest] = node.arguments;
                if (!locale || locale.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isArrayLiteralExpression(locale) && locale.elements.length === 0) || (ts.isIdentifier(locale) && locale.text === "undefined") || (ts.isStringLiteral(locale) && /^(?:en|en-US)$/.test(locale.text))) {
                    if (selectable) helpers.add("interfaceLocale");
                    const chosen = selectable ? f.createCallExpression(f.createIdentifier("__lemma_interfaceLocale"), undefined, []) : f.createStringLiteral("ru-RU");
                    return f.updateCallExpression(node, ts.visitNode(node.expression, visit), node.typeArguments, [chosen, ...rest.map((arg) => ts.visitNode(arg, visit))]);
                }
            }
            if (catalogue && ts.isNewExpression(node) && /^Intl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|ListFormat)$/.test(node.expression.getText())) {
                const [locale, ...rest] = node.arguments ?? [];
                if (!locale || (ts.isIdentifier(locale) && locale.text === "undefined") || (ts.isStringLiteral(locale) && /^(?:en|en-US)$/.test(locale.text))) {
                    if (selectable) helpers.add("interfaceLocale");
                    return f.updateNewExpression(node, node.expression, node.typeArguments, [selectable ? f.createCallExpression(f.createIdentifier("__lemma_interfaceLocale"), undefined, []) : f.createStringLiteral("ru-RU"), ...rest]);
                }
            }
            return ts.visitEachChild(node, visit, context);
        }
        return (root) => ts.visitNode(root, visit);
    }]);
    let output = result.transformed[0];
    for (const name of Object.keys(review.functions?.[file] ?? {})) {
        if (catalogue && !replacedFunctions.has(name)) throw new Error(`Display formatter moved upstream: ${file}:${name}`);
    }
    if (helpers.size) {
        if (source.includes("__lemma_formatRussianMessage") || source.includes("__lemma_renderRussianMessage")) throw new Error(`Localization helper collision: ${file}`);
        const declaration = f.createImportDeclaration(undefined, f.createImportClause(false, undefined, f.createNamedImports([...helpers].map((helper) => f.createImportSpecifier(false, f.createIdentifier(helper), f.createIdentifier(`__lemma_${helper}`))))), f.createStringLiteral("@/localization/runtime"));
        const statements = [...output.statements];
        let index = 0;
        while (index < statements.length && ts.isExpressionStatement(statements[index]) && ts.isStringLiteral(statements[index].expression)) index++;
        statements.splice(index, 0, declaration);
        output = f.updateSourceFile(output, statements);
    }
    let code = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(output);
    for (const [original, replacement] of functionOutputs) {
        if (!code.includes(original)) throw new Error("Cannot locate reviewed display formatter");
        code = code.replace(original, replacement);
    }
    if (catalogue && ["src/app/layout.tsx", "src/app/global-error.tsx"].includes(file)) {
        if (!/lang="en"/.test(code)) throw new Error("Root language changed upstream; review localization patch");
        code = code.replace('lang="en"', 'lang="ru"').replace(/(const inter = Inter\(\{\s*subsets: \[)"latin"\]/, '$1"latin", "cyrillic"]');
    }
    result.dispose();
    return { code, messages, missing: [...new Set(missing)], reviewRequired };
}
