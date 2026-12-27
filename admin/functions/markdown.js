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
 * Footnotes use GitHub's syntax. The notes are listed at the end of the document,
 * in the order in which the text refers to them:
 *
 *   Text[^1].            → Text<sup class="footnote-ref"><a href="#fn:1" id="fnref:1">1</a></sup>.
 *   [^1]: The note.        <section class="footnotes">…<li id="fn:1">The note. ↩</li>…</section>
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

/** The words of a table in the site's language: "fr", "fr-CA" and "FR" → French; not in the table → English. */
function inLanguage(table, language = "") {
    return table[language.toLowerCase().split(/[-_]/)[0]] ?? table.en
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

// ── FOOTNOTES ──────────────────────────────────────────────────────────────

/** Read by screen readers only: the name of the list of notes, and of the links back to the text. */
const FOOTNOTE_LABELS = {
    ar: { notes: "الحواشي", back: "العودة إلى المرجع" },
    de: { notes: "Fußnoten", back: "Zurück zum Verweis" },
    en: { notes: "Footnotes", back: "Back to reference" },
    es: { notes: "Notas al pie", back: "Volver a la referencia" },
    fr: { notes: "Notes de bas de page", back: "Retour à la référence" },
    it: { notes: "Note a piè di pagina", back: "Torna al riferimento" },
    pt: { notes: "Notas de rodapé", back: "Voltar à referência" },
}

let labels = FOOTNOTE_LABELS.en
let notes = new Map() // label → tokens of the note, for one document
let references = new Map() // label → { number, count }, in the order of the text

const NOTE = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*/
const REFERENCE = /^\[\^([^\]\s]+)\]/
// What ends a note without an empty line before it: a heading, quote, list, code block, rule, table or note
const NEW_BLOCK = /^ {0,3}(?:#{1,6}(?:\s|$)|>|[-*+]\s|\d+[.)]\s|```|~~~|\||<|(?:[-*_][ \t]*){3,}$|\[\^[^\]\s]+\]:)/
const INDENT = /^(?: {4}| {0,3}\t)/

/**
 * The length of a note at the start of src: its first paragraph, then the
 * paragraphs indented by four spaces or a tab, with the empty lines between them.
 */
function noteLength(src) {
    let end = 0
    let afterEmptyLine = false
    for (let start = 0; start < src.length; ) {
        const lineEnd = src.indexOf("\n", start) + 1 || src.length
        const line = src.slice(start, lineEnd)
        const isEmpty = !line.trim()
        if (start > 0 && !isEmpty && !INDENT.test(line) && (afterEmptyLine || NEW_BLOCK.test(line))) break
        if (!isEmpty) end = lineEnd
        afterEmptyLine = isEmpty
        start = lineEnd
    }
    return end
}

const footnote = {
    name: "footnote",
    level: "block",
    start: (src) => src.match(/^ {0,3}\[\^[^\]\s]+\]:/m)?.index,
    tokenizer(src) {
        const match = src.match(NOTE)
        if (!match) return
        const raw = src.slice(0, noteLength(src))
        const text = raw
            .slice(match[0].length)
            .split("\n")
            .map((line) => line.replace(INDENT, ""))
            .join("\n")

        const { state } = this.lexer
        const { top } = state
        state.top = true
        const tokens = this.lexer.blockTokens(text, [])
        state.top = top

        const label = match[1].toLowerCase()
        if (!notes.has(label)) notes.set(label, tokens)
        return { type: "footnote", raw }
    },
    renderer: () => "", // at the end, by renderNotes()
}

const footnoteReference = {
    name: "footnoteReference",
    level: "inline",
    start: (src) => src.match(/\[\^/)?.index,
    tokenizer(src) {
        const match = src.match(REFERENCE)
        const label = match?.[1].toLowerCase()
        // Without a note, it is text. In a link, it would be a link in a link.
        if (!notes.has(label) || this.lexer.state.inLink) return
        return { type: "footnoteReference", raw: match[0], label }
    },
    renderer({ label }) {
        if (!references.has(label)) references.set(label, { number: references.size + 1, count: 0 })
        const reference = references.get(label)
        const { number } = reference
        reference.count++
        return `<sup class="footnote-ref"><a href="#fn:${number}" id="${referenceId(number, reference.count)}" role="doc-noteref">${number}</a></sup>`
    },
}

/** fnref:1, then fnref:1:2 when the text refers to the same note again. Heading ids never contain ":". */
const referenceId = (number, count) => `fnref:${number}${count > 1 ? `:${count}` : ""}`

/** The notes the text refers to, with links back to it. */
function renderNotes() {
    if (!references.size) return ""

    // A note can refer to another one, which is added to the Map while this loop runs
    const contents = []
    for (const label of references.keys()) contents.push(markdown.parser(notes.get(label)).trimEnd())

    const items = [...references.values()].map(({ number, count }, i) => {
        const links = Array.from({ length: count }, (_, n) => {
            const again = n ? `<sup>${n + 1}</sup>` : ""
            const label = `${labels.back} ${number}${n ? `-${n + 1}` : ""}`
            // U+FE0E: an arrow, not an emoji
            return `<a href="#${referenceId(number, n + 1)}" class="footnote-backref" role="doc-backlink" aria-label="${label}">↩\uFE0E${again}</a>`
        }).join(" ")
        const content = contents[i]
        const html = content.endsWith("</p>") ? `${content.slice(0, -4)} ${links}</p>` : `${content}\n<p>${links}</p>`
        return `<li id="fn:${number}">\n${html}\n</li>\n`
    })
    return `<section class="footnotes" role="doc-endnotes" aria-label="${labels.notes}">\n<hr>\n<ol>\n${items.join("")}</ol>\n</section>\n`
}

/**
 * Markdown without the [^1] markers, for the search index: the text of the notes stays.
 * Like the renderer, it leaves a marker without a note, such as [^a-z].
 * @param {string} md
 * @returns {string}
 */
export function stripFootnoteMarkers(md) {
    const labels = new Set()
    return md
        .replace(/^([ \t>]*)\[\^([^\]\s]+)\]:[ \t]*/gm, (_, before, label) => {
            labels.add(label.toLowerCase())
            return before
        })
        .replace(/\[\^([^\]\s]+)\]/g, (marker, label) => (labels.has(label.toLowerCase()) ? "" : marker))
}

// ── RENDERER ───────────────────────────────────────────────────────────────

const markdown = new Marked({
    extensions: [callout, footnote, footnoteReference],
    tokenizer: { blockquote },
    renderer: {
        heading({ tokens: all, depth }) {
            const { tokens, customId } = splitCustomId(all)
            const id = nextId(inlineText(tokens).trim(), customId)
            return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`
        },
    },
})

/** The tokens of one document. marked reads the text of the paragraphs last, when every note is known. */
function readDocument(md) {
    notes = new Map()
    return markdown.lexer(md)
}

/**
 * Markdown → HTML, with heading ids, callouts and footnotes.
 * @param {string} md
 * @param {string} [language] the site's language, for the titles of callouts and the labels of footnotes
 * @returns {string}
 */
export function renderMarkdown(md, language) {
    titles = inLanguage(CALLOUT_TITLES, language)
    labels = inLanguage(FOOTNOTE_LABELS, language)
    nextId = idAllocator() // ids are unique per document
    references = new Map()
    return markdown.parser(readDocument(md)) + renderNotes()
}

/**
 * Every heading of a document with the id renderMarkdown() gives it.
 * Headings inside code blocks are not headings and are skipped, as are those of footnotes.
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
    walk(readDocument(md))
    return out
}
