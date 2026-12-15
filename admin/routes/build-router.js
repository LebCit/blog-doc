/**
 * routes/build-router.js
 * POST /admin/build → trigger static site generation
 * GET  /admin/build/status → last build result (in-memory)
 * @param {import("litenode").LiteNode} router
 */

import { build } from "../functions/build.js"
import { existsSync } from "fs"
import { readdir, readFile, stat } from "fs/promises"
import { join } from "path"
import { ZipWriter } from "../functions/safe-zip.js"
import { PATHS } from "../functions/data.js"

// Store the last build result in memory for the status endpoint
let lastBuild = null

/**
 * Add every regular file under dir to the zip, under zipDir.
 * Symlinks are skipped: _site is written by the build and has none.
 */
async function addFolder(zip, dir, zipDir) {
    zip.addDirectory(zipDir)
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        const name = `${zipDir}/${entry.name}`
        if (entry.isDirectory()) await addFolder(zip, full, name)
        else if (entry.isFile()) zip.addFile(name, await readFile(full), { mtime: (await stat(full)).mtime })
    }
}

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
            const zip = new ZipWriter()
            await addFolder(zip, PATHS.site, "_site")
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
