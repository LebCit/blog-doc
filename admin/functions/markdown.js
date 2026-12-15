/**
 * admin/functions/markdown.js
 * The one Markdown renderer for pages and posts, used by the live site
 * (site-data.js) and the build (build.js), so both write the same HTML.
 *
 * Headings get an id (## Getting started → id="getting-started"), so links such
 * as /docs/#getting-started and search results can point at a section without
 * any theme JavaScript. Duplicates get -1, -2… as on GitHub.
 */

import { Marked } from "marked"

/** Plain text of inline tokens (`code`, *em*, [links]…). */
function inlineText(tokens = []) {
    return tokens.map((t) => (t.tokens ? inlineText(t.tokens) : (t.text ?? ""))).join("")
}

/**
 * "Getting started with `npm`!" → "getting-started-with-npm".
 * Letters and digits of any script are kept (Café → café).
 * @param {string} text
 */
export function slugifyHeading(text) {
    return (
        text
            .toLowerCase()
            .replace(/&[a-z]+;|&#\d+;/g, "") // entities left by the lexer
            .replace(/[^\p{L}\p{N}\s-]/gu, "")
            .trim()
            .replace(/\s+/g, "-") || "section"
    )
}

/** Returns a function that hands out unique ids for one document. */
function idAllocator() {
    const used = new Map()
    return (text) => {
        const base = slugifyHeading(text)
        const n = used.get(base) ?? 0
        used.set(base, n + 1)
        return n === 0 ? base : `${base}-${n}`
    }
}

let nextId = idAllocator()

const markdown = new Marked({
    hooks: {
        preprocess(md) {
            nextId = idAllocator() // ids are unique per document
            return md
        },
    },
    renderer: {
        heading({ tokens, depth }) {
            return `<h${depth} id="${nextId(inlineText(tokens))}">${this.parser.parseInline(tokens)}</h${depth}>\n`
        },
    },
})

/**
 * Markdown → HTML, with heading ids.
 * @param {string} md
 * @returns {string}
 */
export function renderMarkdown(md) {
    return markdown.parse(md)
}

/**
 * Every heading of a document with the id renderMarkdown() gives it.
 * Headings inside code blocks are not headings and are skipped.
 * @param {string} md
 * @returns {{ level: number, text: string, id: string }[]}
 */
export function extractHeadings(md) {
    const allocate = idAllocator()
    const out = []
    const walk = (tokens) => {
        for (const t of tokens) {
            if (t.type === "heading") {
                const text = inlineText(t.tokens).trim()
                out.push({ level: t.depth, text, id: allocate(text) })
            } else if (t.type !== "code" && (t.tokens || t.items)) walk(t.tokens || t.items) // blockquotes, lists
        }
    }
    walk(markdown.lexer(md))
    return out
}
