/**
 * admin/functions/excerpt.js
 * The excerpt of a post in the listings (blog, home, categories, tags), used by
 * the live site (site-data.js) and the build (build.js), so both write the same.
 */

import { decodeEntities } from "./entities.js"
import { renderMarkdown, stripCalloutMarkers } from "./markdown.js"

// An emoji with what follows it: variation selector, skin tone, joined emojis (👩‍💻),
// flag tags. Not \p{Emoji}, which also matches 0-9, # and *.
const EMOJI =
    /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}(?=\uFE0F|\p{Emoji_Modifier}))(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic}|[\u{E0020}-\u{E007F}])*|\uFE0F?\u20E3/gu

// The markers of footnotes, and the notes, which are always at the end
const FOOTNOTES = /<sup class="footnote-ref">.*?<\/sup>|<section class="footnotes"[\s\S]*$/g

/**
 * The start of a Markdown body as plain text, without emojis and footnotes.
 *
 * Templates print it as it is ({{ excerpt }}), so &, < and > are escaped: a post
 * that talks about `<script>` shows the word, not a script.
 *
 * @param {string} body     Raw Markdown
 * @param {number} [length] Maximum number of characters shown
 * @returns {string}
 */
export function plainTextExcerpt(body, length = 200) {
    const text = decodeEntities(
        renderMarkdown(stripCalloutMarkers(body))
            .replace(FOOTNOTES, "")
            .replace(/<[^>]+>/g, " "),
    )
        .replace(EMOJI, "")
        .replace(/\s+/g, " ")
        .trim()
    const excerpt = text.length > length ? text.slice(0, length).trimEnd() + "…" : text
    return excerpt.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}
