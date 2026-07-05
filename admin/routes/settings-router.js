/**
 * routes/settings-router.js
 * GET /admin/settings  → get current settings
 * PUT /admin/settings  → save settings
 * @param {import("litenode").LiteNode} router
 */

import { getSettings, saveSettings } from "../functions/data.js"

const ALLOWED_KEYS = new Set([
    "title",
    "description",
    "url",
    "postsPerPage",
    "language",
    "logo",
    "icon",
    "headerCode",
    "footerCode",
])

export function registerSettingsRoutes(router) {
    router.get("/settings", async (req, res) => {
        try {
            res.json({ settings: await getSettings() })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    router.put("/settings", async (req, res) => {
        try {
            const data = req.body
            const filtered = {}

            for (const key of ALLOWED_KEYS) {
                if (data[key] !== undefined) filtered[key] = data[key]
            }

            if (Object.keys(filtered).length === 0) {
                return res.status(400).json({ error: "No valid settings fields provided" })
            }

            if (filtered.postsPerPage !== undefined) {
                const n = parseInt(filtered.postsPerPage, 10)
                if (isNaN(n) || n < 1) {
                    return res.status(400).json({ error: "postsPerPage must be a positive integer" })
                }
                filtered.postsPerPage = n
            }

            await saveSettings(filtered)
            res.json({ settings: await getSettings(), message: "Settings saved" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })
}
