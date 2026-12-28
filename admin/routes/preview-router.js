/**
 * routes/preview-router.js
 * POST /admin/preview  → { body } Markdown in, { html } out
 *
 * The editor's preview uses the site's own renderer, so it shows what the live
 * site and the build write (heading ids, callouts). Nothing is saved.
 *
 * @param {import("litenode").LiteNode} router
 */

import { getSettings } from "../functions/data.js"
import { highlightCode } from "../functions/highlight.js"
import { renderMarkdown } from "../functions/markdown.js"

export function registerPreviewRoutes(router) {
    router.post("/preview", async (req, res) => {
        try {
            const { body } = req.body
            if (typeof body !== "string") return res.status(400).json({ error: "body must be a string" })

            const { language } = await getSettings()
            res.json({ html: highlightCode(renderMarkdown(body, language || "en")) })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })
}
