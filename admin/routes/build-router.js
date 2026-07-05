/**
 * routes/build-router.js
 * POST /admin/build → trigger static site generation
 * GET  /admin/build/status → last build result (in-memory)
 * @param {import("litenode").LiteNode} router
 */

import { build } from "../functions/build.js"
import { existsSync } from "fs"
import AdmZip from "adm-zip"
import { PATHS } from "../functions/data.js"

// Store the last build result in memory for the status endpoint
let lastBuild = null

export function registerBuildRoutes(router) {
    router.post("/build", async (req, res) => {
        try {
            console.log("[Blog-Doc] Build started...")
            const result = await build()
            lastBuild = { ...result, builtAt: new Date().toISOString() }

            console.log(`[Blog-Doc] Build complete: ${result.message}`)
            if (result.errors.length > 0) {
                console.warn("[Blog-Doc] Build errors:", result.errors)
            }

            res.status(result.success ? 200 : 500).json(lastBuild)
        } catch (err) {
            console.error("[Blog-Doc] Build exception:", err)
            res.status(500).json({ success: false, message: err.message })
        }
    })

    router.get("/build/status", async (req, res) => {
        res.json(lastBuild || { message: "No build has been run yet" })
    })

    router.get("/build/download", async (req, res) => {
        if (!existsSync(PATHS.site)) {
            return res.status(404).json({ error: "No build found. Run Build Site first." })
        }
        try {
            const zip = new AdmZip()
            zip.addLocalFolder(PATHS.site, "_site")
            const buffer = zip.toBuffer()
            const filename = `blog-doc-site-${new Date().toISOString().slice(0, 10)}.zip`
            res.setHeader("Content-Type", "application/zip")
            res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
            res.setHeader("Content-Length", buffer.length)
            res.end(buffer)
        } catch (err) {
            console.error("[Blog-Doc] Download error:", err)
            res.status(500).json({ error: "Failed to create ZIP", message: err.message })
        }
    })
}
