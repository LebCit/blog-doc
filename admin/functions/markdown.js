/**
 * admin/functions/markdown.js
 * The one Markdown renderer for pages and posts, used by the live site
 * (site-data.js) and the build (build.js), so both write the same HTML.
 *
 * Headings get an id, so links such as /docs/#getting-started and search
 * results can point at a section without any theme JavaScript:
 *
 *   ## Getting started            → id="getting-started"   (automatic)
 *   ## Getting started {#install} → id="install"           (LiteNode syntax)
 *
 * Both follow LiteNode's heading-id rule (SMP normalizeString), so the same
 * Markdown gets the same ids in LiteNode and in Blog-Doc. Automatic ids that
 * repeat get -1, -2…; a custom id is used as written.
 *
 * Callouts use GitHub's syntax, types and class names, plus an optional title:
 *
 *   > [!NOTE]            → <div class="markdown-alert markdown-alert-note" role="note">
 *   > [!TIP] My title      <p class="markdown-alert-title"><strong>…</strong></p>
 *   > Text                 …</div>
 *
 * The CSS comes from the theme. The class names are a contract with theme authors.
 */

import { Marked, Tokenizer } from "marked"

/** Plain text of inline tokens (`code`, *em*, [links]…). */
function inlineText(tokens = []) {
    return tokens.map((t) => (t.tokens ? inlineText(t.tokens) : (t.text ?? ""))).join("")
}

/**
 * LiteNode's heading-id rule: accents removed, lowercase, only letters, digits,
 * "-" and "_" kept, runs of spaces, "_" and "-" become one "-".
 * Unlike LiteNode it keeps letters of every script (Arabic, Greek…), which
 * LiteNode drops: there they would leave an empty id.
 *
 * "Getting started with `npm`!" → "getting-started-with-npm", "Café crème" → "cafe-creme"
 * @param {string} text
 * @returns {string} the id, or "section" when nothing is left
 */
export function slugifyHeading(text) {
    return (
        text
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "") // accents: é → e
            .normalize("NFC")
            .toLowerCase()
            .replace(/&[a-z]+;|&#\d+;/g, "") // entities left by the lexer
            .replace(/[^\p{L}\p{N}\s_-]/gu, "")
            .replace(/[_\s-]+/g, "-")
            .replace(/^-+|-+$/g, "") || "section"
    )
}

// "Install {#setup}" — LiteNode's custom heading id, at the end of the heading
const CUSTOM_ID = /\s*\{\s*#([^{}]+?)\s*\}\s*$/

/**
 * Reads a trailing {#id} off a heading's inline tokens.
 * @returns {{ tokens: object[], customId: string|null }} the tokens without it
 */
function splitCustomId(tokens = []) {
    const last = tokens[tokens.length - 1]
    const match = last?.type === "text" ? last.text.match(CUSTOM_ID) : null
    if (!match) return { tokens, customId: null }
    const text = last.text.slice(0, match.index)
    const rest = tokens.slice(0, -1)
    if (text.trim()) rest.push({ ...last, raw: text, text, tokens: undefined })
    return { tokens: rest, customId: slugifyHeading(match[1]) }
}

/** Returns a function that hands out ids for one document. */
function idAllocator() {
    const used = new Set()
    return (text, customId) => {
        if (customId) {
            used.add(customId)
            return customId
        }
        const base = slugifyHeading(text)
        let id = base
        for (let n = 1; used.has(id); n++) id = `${base}-${n}`
        used.add(id)
        return id
    }
}

let nextId = idAllocator()

// ── CALLOUTS ───────────────────────────────────────────────────────────────

/** The title of a callout without its own, by site language (Settings → General). */
const CALLOUT_TITLES = {
    ar: { note: "ملاحظة", tip: "نصيحة", important: "مهم", warning: "تحذير", caution: "خطر" },
    de: { note: "Hinweis", tip: "Tipp", important: "Wichtig", warning: "Warnung", caution: "Gefahr" },
    en: { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" },
    es: { note: "Nota", tip: "Consejo", important: "Importante", warning: "Advertencia", caution: "Peligro" },
    fr: { note: "Remarque", tip: "Astuce", important: "Important", warning: "Attention", caution: "Danger" },
    it: { note: "Nota", tip: "Suggerimento", important: "Importante", warning: "Attenzione", caution: "Pericolo" },
    pt: { note: "Nota", tip: "Dica", important: "Importante", warning: "Atenção", caution: "Perigo" },
}

/** "fr", "fr-CA" and "FR" → French; a language that is not in the table → English. */
function calloutTitles(language = "") {
    return CALLOUT_TITLES[language.toLowerCase().split(/[-_]/)[0]] ?? CALLOUT_TITLES.en
}

let titles = CALLOUT_TITLES.en

const TYPES = Object.keys(CALLOUT_TITLES.en).join("|")
// The first line of a blockquote, without its ">": [!NOTE] or [!NOTE] My title
const CALLOUT = new RegExp(`^ {0,3}\\[!(${TYPES})\\][ \\t]*([^\\n]*)(?:\\n|$)`, "i")
// The same marker in raw Markdown, also inside lists and other blockquotes
const CALLOUT_MARKER = new RegExp(`^((?:[ \\t]*(?:[>*+-]|\\d+[.)]))*[ \\t]*>[ \\t]*)\\[!(?:${TYPES})\\][ \\t]*`, "gim")

/**
 * Markdown without the [!NOTE] markers, for plain text (excerpts, search index).
 * A custom title stays, as text.
 * @param {string} md
 * @returns {string}
 */
export function stripCalloutMarkers(md) {
    return md.replace(CALLOUT_MARKER, "$1")
}

const callout = {
    name: "callout",
    renderer({ kind, title, tokens }) {
        const html = title.length ? this.parser.parseInline(title) : titles[kind]
        return (
            `<div class="markdown-alert markdown-alert-${kind}" role="note">\n` +
            `<p class="markdown-alert-title"><strong>${html}</strong></p>\n` +
            `${this.parser.parse(tokens)}</div>\n`
        )
    },
}

/** marked's own blockquote, turned into a callout when it starts with a marker. */
function blockquote(src) {
    const quote = Tokenizer.prototype.blockquote.call(this, src)
    const match = quote?.text.match(CALLOUT)
    if (!match) return quote

    const { state } = this.lexer
    const { top } = state
    state.top = true // as marked does for the content of a blockquote
    const tokens = this.lexer.blockTokens(quote.text.slice(match[0].length), [])
    state.top = top
    return {
        type: "callout",
        raw: quote.raw,
        kind: match[1].toLowerCase(),
        title: this.lexer.inline(match[2].trim(), []),
        tokens,
    }
}

// ── RENDERER ───────────────────────────────────────────────────────────────

const markdown = new Marked({
    extensions: [callout],
    tokenizer: { blockquote },
    hooks: {
        preprocess(md) {
            nextId = idAllocator() // ids are unique per document
            return md
        },
    },
    renderer: {
        heading({ tokens: all, depth }) {
            const { tokens, customId } = splitCustomId(all)
            const id = nextId(inlineText(tokens).trim(), customId)
            return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`
        },
    },
})

/**
 * Markdown → HTML, with heading ids and callouts.
 * @param {string} md
 * @param {string} [language] the site's language, for the titles of callouts
 * @returns {string}
 */
export function renderMarkdown(md, language) {
    titles = calloutTitles(language)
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
                const { tokens, customId } = splitCustomId(t.tokens)
                const text = inlineText(tokens).trim()
                out.push({ level: t.depth, text, id: allocate(text, customId) })
            } else if (t.type !== "code" && (t.tokens || t.items)) walk(t.tokens || t.items) // blockquotes, lists
        }
    }
    walk(markdown.lexer(md))
    return out
}
