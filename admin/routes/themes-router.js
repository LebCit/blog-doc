/**
 * routes/themes-router.js
 * GET    /admin/themes                  → list all themes + active
 * POST   /admin/themes/activate/:id     → activate a theme
 * POST   /admin/themes/install          → install from zip upload
 * POST   /admin/themes/install-remote   → install from remote zip URL
 * GET    /admin/themes/marketplace      → fetch + cache remote manifest
 * DELETE /admin/themes/:id              → delete a theme
 * @param {import("litenode").LiteNode} router
 */

import { existsSync } from "fs"
import { rm } from "fs/promises"
import { join } from "path"
import { SafeZip, ZipError } from "../functions/safe-zip.js"
import { PATHS, listThemes, getTheme, getActiveTheme, setActiveTheme } from "../functions/data.js"

// ── Marketplace manifest cache ────────────────────────────────────────────────
// Codeberg raw manifest URL. The manifest is a JSON array of theme objects.
const MANIFEST_URL = "https://codeberg.org/lebcit/blog-doc-themes/raw/branch/main/themes-manifest.json"
const CACHE_TTL_MS = 30 * 60 * 1000 // 30 minutes

let manifestCache = null // { fetchedAt: Date, themes: [], updates: [] }

// ── Shared ZIP extraction helper ──────────────────────────────────────────────
// A theme is small: these limits stop a hostile zip long before memory runs out.
const MiB = 1024 * 1024
const THEME_ZIP_LIMITS = { maxArchiveSize: 50 * MiB, maxEntrySize: 50 * MiB, maxTotalSize: 200 * MiB, maxEntries: 5000 }

const badTheme = (message) => Object.assign(new Error(message), { status: 400 })

async function extractAndInstallZip(buffer) {
    // SafeZip validates the whole archive here: unsafe paths (zip slip), sizes,
    // structure. Any problem is the theme's fault, so it is a 400.
    let zip
    try {
        zip = new SafeZip(buffer, { limits: THEME_ZIP_LIMITS })
    } catch (err) {
        if (err instanceof ZipError) throw badTheme(`Invalid theme zip: ${err.message}`)
        throw err
    }
    const entries = zip.entries

    const manifestEntry = entries.find((e) => !e.isDirectory && (e.name === "theme.json" || e.name.endsWith("/theme.json")))
    if (!manifestEntry) throw badTheme("Invalid theme: missing theme.json")

    let manifest
    try {
        manifest = JSON.parse(zip.readAsText(manifestEntry))
    } catch (err) {
        if (err instanceof ZipError) throw badTheme(`Invalid theme zip: ${err.message}`)
        throw badTheme("Invalid theme: theme.json is not valid JSON")
    }

    for (const field of ["name", "id", "version"]) {
        if (!manifest[field]) throw badTheme(`Invalid theme: missing "${field}" in theme.json`)
    }

    const themeId = String(manifest.id)
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
    const themePath = join(PATHS.themes, themeId)
    // "my-theme-main/theme.json" → "my-theme-main/"; "theme.json" → ""
    const prefix = manifestEntry.name.slice(0, -"theme.json".length)

    // Validate required templates exist inside the ZIP before touching disk
    const REQUIRED_TEMPLATES = ["templates/home.html", "templates/404.html"]
    for (const tpl of REQUIRED_TEMPLATES) {
        if (!entries.some((e) => e.name === `${prefix}${tpl}`)) {
            throw badTheme(`Invalid theme: missing required template "${tpl}"`)
        }
    }

    // Every file is decompressed and verified before the first one is written.
    try {
        zip.extractAllTo(themePath, { overwrite: true, stripPrefix: prefix })
    } catch (err) {
        if (err instanceof ZipError) throw badTheme(`Invalid theme zip: ${err.message}`)
        throw err
    }

    return { themeId, name: manifest.name }
}

export function registerThemeRoutes(router) {
    router.get("/themes", async (req, res) => {
        try {
            const [themes, activeTheme] = await Promise.all([listThemes(), getActiveTheme()])
            res.json({ themes, activeTheme })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // Marketplace manifest (cached, 30 min)
    router.get("/themes/marketplace", async (req, res) => {
        try {
            const now = Date.now()
            const stale = !manifestCache || now - manifestCache.fetchedAt > CACHE_TTL_MS

            if (stale) {
                const response = await fetch(MANIFEST_URL)
                if (!response.ok) throw new Error(`Manifest fetch failed: ${response.status}`)
                const remote = await response.json()

                // Diff against installed themes for update detection
                const installed = await listThemes()
                const updates = remote
                    .filter((rt) => {
                        const local = installed.find((it) => it.id === rt.id)
                        return local && local.version !== rt.version
                    })
                    .map((rt) => rt.id)

                manifestCache = { fetchedAt: now, themes: remote, updates }
            }

            res.json(manifestCache)
        } catch (err) {
            res.status(502).json({ error: err.message })
        }
    })

    // Activate — defined before /:id to avoid param capture
    router.post("/themes/activate/:id", async (req, res) => {
        try {
            const { id } = req.params
            const theme = await getTheme(id)
            if (!theme) return res.status(404).json({ error: `Theme "${id}" not found` })

            // Enforce required templates before activating
            const REQUIRED_TEMPLATES = ["templates/home.html", "templates/404.html"]
            const themePath = join(PATHS.themes, id)
            for (const tpl of REQUIRED_TEMPLATES) {
                if (!existsSync(join(themePath, tpl))) {
                    return res
                        .status(400)
                        .json({ error: `Theme "${theme.name}" is missing required template "${tpl}"` })
                }
            }

            await setActiveTheme(id)
            res.json({ activeTheme: id, message: `Theme "${theme.name}" activated` })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // Install from zip upload
    router.post(
        "/themes/install",
        async (req, res, data) => {
            try {
                const fileList = data.theme
                const file = fileList?.[0]
                if (!file || !file.filename) return res.status(400).json({ error: "No file uploaded" })
                if (!file.filename.endsWith(".zip")) {
                    return res.status(400).json({ error: "Only .zip files are accepted" })
                }

                const { themeId, name } = await extractAndInstallZip(file.body)
                res.status(201).json({ themeId, name, message: `Theme "${name}" installed` })
            } catch (err) {
                res.status(err.status || 500).json({ error: err.message })
            }
        },
        THEME_ZIP_LIMITS.maxArchiveSize / MiB, // in MB
    )

    // Install from remote URL
    router.post("/themes/install-remote", async (req, res) => {
        try {
            const { url } = req.body || {}
            if (!url || typeof url !== "string") return res.status(400).json({ error: "Missing download URL" })

            const response = await fetch(url)
            if (!response.ok) throw new Error(`Download failed: ${response.status}`)

            const arrayBuffer = await response.arrayBuffer()
            const buffer = Buffer.from(arrayBuffer)

            const { themeId, name } = await extractAndInstallZip(buffer)

            // Invalidate cache so update badges refresh
            manifestCache = null

            res.status(201).json({ themeId, name, message: `Theme "${name}" installed` })
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message })
        }
    })

    router.delete("/themes/:id", async (req, res) => {
        try {
            const { id } = req.params
            const theme = await getTheme(id)
            if (!theme) return res.status(404).json({ error: `Theme "${id}" not found` })

            const active = await getActiveTheme()
            if (id === active) return res.status(400).json({ error: "Cannot delete the active theme" })
            if (id === "default") return res.status(400).json({ error: "Cannot delete the default theme" })

            await rm(join(PATHS.themes, id), { recursive: true, force: true })
            res.json({ message: `Theme "${theme.name}" deleted` })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })
}
