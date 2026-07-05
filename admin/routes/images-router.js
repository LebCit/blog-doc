/**
 * routes/images-router.js
 * Upload, list and delete images.
 *
 * GET    /admin/images       → list all images
 * POST   /admin/images       → upload images (multipart)
 * DELETE /admin/images/:name → delete an image
 *
 * @param {import("litenode").LiteNode} router
 */

import { writeFile, unlink } from "fs/promises"
import { existsSync } from "fs"
import { join, extname } from "path"
import { PATHS, listImages } from "../functions/data.js"

const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".avif"])

function sanitizeFilename(original) {
    const ext = extname(original).toLowerCase()
    const base = original.slice(0, original.length - ext.length)
    const clean = base
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, "")
        .replace(/[\s_]+/g, "-")
        .replace(/^-+|-+$/g, "")
    return clean + ext
}

function uniqueFilename(filename) {
    if (!existsSync(join(PATHS.images, filename))) return filename
    const ext = extname(filename)
    const base = filename.slice(0, filename.length - ext.length)
    let i = 1
    while (existsSync(join(PATHS.images, `${base}-${i}${ext}`))) i++
    return `${base}-${i}${ext}`
}

export function registerImageRoutes(router) {
    router.get("/images", async (req, res) => {
        try {
            const images = await listImages()
            res.json({ images })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    router.post(
        "/images",
        async (req, res, data) => {
            try {
                // LiteNode multipart: data is keyed by field name, each value is an array
                const fileList = data.images
                if (!fileList || !fileList.length) {
                    return res.status(400).json({ error: "No files uploaded" })
                }

                const uploaded = []
                const errors = []

                for (const file of fileList) {
                    // Skip text fields (no filename)
                    if (!file.filename) continue

                    const ext = extname(file.filename).toLowerCase()

                    if (!ALLOWED_EXT.has(ext)) {
                        errors.push({ file: file.filename, error: `Extension "${ext}" not allowed` })
                        continue
                    }

                    const sanitized = sanitizeFilename(file.filename)
                    const finalName = uniqueFilename(sanitized)
                    // file.body is a Buffer — write directly
                    await writeFile(join(PATHS.images, finalName), file.body)

                    uploaded.push({
                        name: finalName,
                        url: `/app/content/images/${finalName}`,
                        size: file.body.length,
                    })
                }

                if (uploaded.length === 0) {
                    return res.status(400).json({ error: "No valid images uploaded", errors })
                }

                res.status(201).json({ uploaded, errors })
            } catch (err) {
                res.status(500).json({ error: err.message })
            }
        },
        10,
    ) // 10 MB limit

    // ── BULK DELETE ────────────────────────────────────────────────────────
    // POST /images/bulk-delete  { names: string[] }

    router.post("/images/bulk-delete", async (req, res) => {
        const { names } = req.body

        if (!Array.isArray(names) || names.length === 0) {
            return res.status(400).json({ error: "names must be a non-empty array" })
        }

        const results = { ok: [], skipped: [] }

        for (const name of names) {
            if (name.includes("..") || name.includes("/") || name.includes("\\")) {
                results.skipped.push({ name, reason: "invalid filename" })
                continue
            }
            const filePath = join(PATHS.images, name)
            if (!existsSync(filePath)) {
                results.skipped.push({ name, reason: "not found" })
                continue
            }
            try {
                await unlink(filePath)
                results.ok.push(name)
            } catch (err) {
                results.skipped.push({ name, reason: err.message })
            }
        }

        res.json(results)
    })

    router.delete("/images/:name", async (req, res) => {
        try {
            const { name } = req.params

            if (name.includes("..") || name.includes("/") || name.includes("\\")) {
                return res.status(400).json({ error: "Invalid filename" })
            }

            const filePath = join(PATHS.images, name)
            if (!existsSync(filePath)) {
                return res.status(404).json({ error: "Image not found" })
            }

            await unlink(filePath)
            res.json({ message: "Image deleted" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })
}
