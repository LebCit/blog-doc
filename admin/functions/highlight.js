/**
 * admin/functions/highlight.js
 * Colours the code samples of a finished page, so visitors don't need a script.
 *
 * It works on the HTML of the whole page, not on the Markdown: a ```js block, a
 * <pre><code class="language-js"> typed by hand in a page or post, and one in a
 * theme's template are all treated the same. Used by the live site (a middleware),
 * the build, and the editor's preview.
 *
 *   <pre><code class="language-js">…
 *   → <pre><code class="language-js hljs" data-highlighted="yes">…<span class="hljs-keyword">…
 *
 * The colours come from the theme: any highlight.js stylesheet. Templates get
 * `codeHighlighted`, to not load a highlighter in the browser. The script of a
 * theme that still loads highlight.js skips what is marked data-highlighted.
 */

import { decodeEntities } from "./entities.js"
import hljs from "../vendors/highlight/highlight.min.js"

/*
 * highlight.min.js is highlight.js 11.13.0 with 41 of its languages in one file.
 * To update it, or to change the languages, build it again:
 *
 *   git clone --depth 1 -b 11.13.0 https://github.com/highlightjs/highlight.js
 *   cd highlight.js
 *   npm ci
 *   node tools/build.js -t cdn <the languages below, on one line>
 *
 * and copy build/es/highlight.min.js to admin/vendors/highlight/.
 *
 * Languages:
 *   bash c cpp csharp css diff dockerfile go graphql handlebars http ini java
 *   javascript json kotlin less lua makefile markdown nginx objectivec perl php
 *   php-template plaintext powershell python python-repl r ruby rust scss shell
 *   sql swift typescript vbnet wasm xml yaml
 */

// Code samples; before them, what can hold the same text without being one
const SAMPLES =
    /<!--[\s\S]*?-->|<(script|style|textarea)\b[\s\S]*?<\/\1>|(<pre\b([^>]*)>\s*)<code\b([^>]*)>([\s\S]*?)<\/code>/gi
const CLASS = /(^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const LANGUAGE = /(?:^|\s)lang(?:uage)?-(\S+)/i
const KNOWN_ENTITIES = /&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[a-f\d]+);/gi

const classOf = (attributes) => {
    const match = attributes.match(CLASS)
    return match?.[2] ?? match?.[3] ?? match?.[4] ?? ""
}

/** The attributes with one more class. */
function addClass(attributes, name) {
    if (classOf(attributes).split(/\s+/).includes(name)) return attributes
    const classes = `class="${`${classOf(attributes)} ${name}`.trim()}"`
    return CLASS.test(attributes) ? attributes.replace(CLASS, (_, space) => space + classes) : `${attributes} ${classes}`
}

// The live site renders a page at each visit: the same samples come back
const cache = new Map()
const CACHE_SIZE = 2000

function colour(code, language) {
    const key = `${language}\n${code}`
    if (!cache.has(key)) {
        if (cache.size >= CACHE_SIZE) cache.clear()
        cache.set(key, hljs.highlight(code, { language, ignoreIllegals: true }).value)
    }
    return cache.get(key)
}

/**
 * Every sample gets the class "hljs", which stylesheets use for the box. Its
 * colours need a language: without one, nothing is guessed.
 *
 * @param {string} html
 * @returns {string}
 */
export function highlightCode(html) {
    return html.replace(SAMPLES, (sample, _, pre, preAttributes, attributes, content) => {
        if (pre === undefined) return sample
        const classes = `${classOf(attributes)} ${classOf(preAttributes)}`
        // Already coloured, or not wanted: the same words as highlight.js
        if (/\sdata-highlighted\b/i.test(attributes) || /(^|\s)no-?highlight(\s|$)/i.test(classes)) return sample

        const language = classes.match(LANGUAGE)?.[1]
        const open = `${pre}<code${addClass(attributes, "hljs")}`
        if (!language) return `${open} data-highlighted="yes">${content}</code>`

        // Left to the theme's own script, if it has one: a language that is not known here,
        // and a sample with tags or rare entities in it, which colours would lose
        const isPlainText = !/<[a-z/!]/i.test(content) && !/&\w+;/.test(content.replace(KNOWN_ENTITIES, ""))
        if (!hljs.getLanguage(language) || !isPlainText) return `${open}>${content}</code>`

        return `${open} data-highlighted="yes">${colour(decodeEntities(content), language)}</code>`
    })
}

/** LiteNode middleware: colours the code samples of every page of the live site. */
export function highlightMiddleware(req, res) {
    if (req.url.startsWith("/admin")) return

    const originalEnd = res.end.bind(res)
    res.end = function (chunk, ...rest) {
        const isPage = typeof chunk === "string" && String(res.getHeader("Content-Type")).includes("text/html")
        return originalEnd(isPage ? highlightCode(chunk) : chunk, ...rest)
    }
}
