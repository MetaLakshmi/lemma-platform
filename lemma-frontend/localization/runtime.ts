import { createElement, Fragment, type ReactNode } from "react";
import { isRussian } from "./locale";
export { isRussian, interfaceLocale } from "./locale";

export type PluralWord = {
    argument: number;
    one: string;
    few: string;
    many: string;
    other: string;
};

export type RussianMessage = string | {
    text: string;
    plurals?: Record<string, PluralWord>;
};

const pluralRules = new Intl.PluralRules("ru");
type Part = string | { argument: number };

export function russianCountedWord(value: number, forms: Omit<PluralWord, "argument">): string {
    const category = pluralRules.select(value);
    return category === "one" || category === "few" || category === "many" ? forms[category] : forms.other;
}

function parts(message: RussianMessage, values: readonly unknown[]): Part[] {
    const text = typeof message === "string" ? message : message.text;
    const words = typeof message === "string" ? {} : message.plurals ?? {};
    const result: Part[] = [];
    let start = 0;
    const pattern = /\{(\d+|[a-zA-Z][a-zA-Z0-9_]*)\}/g;
    for (const match of text.matchAll(pattern)) {
        const index = match.index;
        result.push(text.slice(start, index));
        const key = match[1];
        if (/^\d+$/.test(key)) {
            result.push({ argument: Number(key) });
        } else if (words[key]) {
            const word = words[key];
            const category = pluralRules.select(Number(values[word.argument]));
            result.push(category in word ? word[category as keyof Omit<PluralWord, "argument">] : word.other);
        } else {
            result.push(match[0]);
        }
        start = index + match[0].length;
    }
    result.push(text.slice(start));
    return result;
}

// Values are never looked up in the catalogue: a person's words stay theirs.
export function formatRussianMessage(message: RussianMessage, values: readonly unknown[]): string {
    return parts(message, values).map((part) =>
        typeof part === "string" ? part : String(values[part.argument]),
    ).join("");
}

export function renderRussianMessage(message: RussianMessage, values: readonly ReactNode[]): ReactNode[] {
    return parts(message, values).map((part, index) =>
        typeof part === "string" ? part : createElement(Fragment, { key: index }, values[part.argument]),
    );
}

export function localizedText<E extends string, R extends string>(english: E, russian: R): E | R {
    return isRussian() ? russian : english;
}

export function formatLocalizedMessage(english: string, russian: RussianMessage, values: readonly unknown[]): string {
    return formatRussianMessage(isRussian() ? russian : english, values);
}

export function renderLocalizedMessage(english: string, russian: RussianMessage, values: readonly ReactNode[]): ReactNode[] {
    return renderRussianMessage(isRussian() ? russian : english, values);
}

export function localizedCountedWord(value: number, one: string, many: string, forms: Omit<PluralWord, "argument">): string {
    return isRussian() ? russianCountedWord(value, forms) : value === 1 ? one : many;
}

type DisplayRow = { __lemmaDisplay?: Record<string, { en: string; ru: string }> } & Record<string, unknown>;

export function localizedCatalogue<T>(catalogue: T): T {
    const data = catalogue as Record<string, unknown>;
    const result = { ...data };
    for (const [group, rows] of Object.entries(data)) {
        if (!Array.isArray(rows)) continue;
        result[group] = rows.map((row: DisplayRow) => {
            if (!row.__lemmaDisplay) return row;
            const { __lemmaDisplay: display, ...copy } = row;
            for (const [field, words] of Object.entries(display)) copy[field] = isRussian() ? words.ru : words.en;
            return copy;
        });
    }
    return result as T;
}
