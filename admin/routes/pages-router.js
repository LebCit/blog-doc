/**
 * routes/pages-router.js
 * CRUD API for pages.
 *
 * GET    /admin/pages                              → list all pages
 * GET    /admin/pages/slug-check?slug=x&current=y → collision check
 * GET    /admin/pages/:slug                        → get a single page
 * POST   /admin/pages                              → create a page
 * PUT    /admin/pages/:slug                        → update a page
 * DELETE /admin/pages/:slug                        → delete a page
 *
 * @param {import("litenode").LiteNode} router  Shared admin router
 */

import { LiteNode } from "litenode"
import { readdir } from "fs/promises"
import { join } from "path"
import {
    PATHS,
    slugify,
    slugExists,
    readPageFile,
    writePageFile,
    deletePageFile,
    parseRawMarkdown,
} from "../functions/data.js"
import { buildMarkdownFile, pageFields } from "../functions/frontmatter.js"
import { resolvePageHierarchy } from "../functions/site-data.js"

export function registerPageRoutes(router) {
    // ── LIST ───────────────────────────────────────────────────────────────

    router.get("/pages", async (req, res) => {
        try {
            const parser = new LiteNode("__NO_STATIC_DIR__", "./")
            const allFiles = await parser.parseMarkdownFileS("app/content/pages")

            // Build a lightweight allPages array for hierarchy resolution
            const allPages = allFiles.map((file) => ({
                slug: file.fileBaseName,
                frontmatter: file.frontmatter,
            }))

            const pages = allFiles.map((file) => {
                const slug = file.fileBaseName
                const fm = file.frontmatter

                // Resolve hierarchy for URL and depth display.
                // resolvePageHierarchy already returns /${slug} for root pages
                // and the correct bare or /pages/-prefixed URL for all others.
                let pageUrl = `/${slug}/`
                let depth = 1
                try {
                    const h = resolvePageHierarchy(slug, allPages)
                    pageUrl = `${h.url}/`
                    depth = h.depth
                } catch {
                    // Broken hierarchy — show best-effort URL
                }

                return {
                    slug,
                    title: fm.title || slug,
                    description: fm.description || "",
                    order: fm.order,
                    root: fm.root || false,
                    parent: fm.parent || null,
                    depth,
                    status: fm.status,
                    featured_image: fm.featured_image || null,
                    url: pageUrl,
                }
            })

            pages.sort((a, b) => {
                // Sort by depth first so parents appear before children,
                // then by order, then alphabetically
                if (a.depth !== b.depth) return a.depth - b.depth
                if (a.order !== undefined && b.order !== undefined) return a.order - b.order
                if (a.order !== undefined) return -1
                if (b.order !== undefined) return 1
                return a.title.localeCompare(b.title)
            })

            res.json({ pages })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── SLUG CHECK — defined before /:slug to avoid param capture ──────────

    router.get("/pages/slug-check", async (req, res) => {
        try {
            const slug = req.queryParams.get("slug") || ""
            const current = req.queryParams.get("current") || null

            if (!slug) return res.status(400).json({ error: "slug is required" })

            const taken = await slugExists("pages", slug, current)
            res.json({ slug, available: !taken })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── GET SINGLE ─────────────────────────────────────────────────────────

    router.get("/pages/:slug", async (req, res) => {
        try {
            const { slug } = req.params
            const raw = await readPageFile(slug)
            const { frontmatter, body } = parseRawMarkdown(raw)
            res.json({ slug, frontmatter, body })
        } catch (err) {
            if (err.code === "ENOENT") return res.status(404).json({ error: "Page not found" })
            res.status(500).json({ error: err.message })
        }
    })

    // ── CREATE ─────────────────────────────────────────────────────────────

    router.post("/pages", async (req, res) => {
        try {
            const data = req.body
            const fields = pageFields(data)
            const body = data.body || ""

            if (!fields.title) return res.status(400).json({ error: "title is required" })
            if (!fields.slug) return res.status(400).json({ error: "slug is required" })

            const cleanSlug = slugify(fields.slug)
            if (!cleanSlug) return res.status(400).json({ error: "Invalid slug" })

            if (await slugExists("pages", cleanSlug)) {
                return res.status(409).json({ error: `Slug "${cleanSlug}" is already taken` })
            }

            // Validate parent exists if provided
            if (fields.parent) {
                const { existsSync } = await import("fs")
                if (!existsSync(join(PATHS.pages, `${fields.parent}.md`))) {
                    return res.status(400).json({ error: `Parent page "${fields.parent}" does not exist` })
                }
            }

            const fileContent = buildMarkdownFile({ ...fields, slug: cleanSlug }, body)
            await writePageFile(cleanSlug, fileContent)

            res.status(201).json({ slug: cleanSlug, message: "Page created" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── UPDATE ─────────────────────────────────────────────────────────────

    router.put("/pages/:slug", async (req, res) => {
        try {
            const currentSlug = req.params.slug
            const data = req.body
            const fields = pageFields(data)
            const body = data.body || ""

            if (!fields.title) return res.status(400).json({ error: "title is required" })
            if (!fields.slug) return res.status(400).json({ error: "slug is required" })

            const newSlug = slugify(fields.slug)
            if (!newSlug) return res.status(400).json({ error: "Invalid slug" })

            try {
                await readPageFile(currentSlug)
            } catch {
                return res.status(404).json({ error: "Page not found" })
            }

            if (newSlug !== currentSlug && (await slugExists("pages", newSlug))) {
                return res.status(409).json({ error: `Slug "${newSlug}" is already taken` })
            }

            // Validate parent exists if provided
            if (fields.parent) {
                const { existsSync } = await import("fs")
                if (!existsSync(join(PATHS.pages, `${fields.parent}.md`))) {
                    return res.status(400).json({ error: `Parent page "${fields.parent}" does not exist` })
                }
                // Prevent a page from being its own parent
                if (fields.parent === newSlug) {
                    return res.status(400).json({ error: "A page cannot be its own parent" })
                }
            }

            // If slug is changing, cascade the parent reference to any children
            if (newSlug !== currentSlug) {
                await cascadeParentRename(currentSlug, newSlug)
            }

            const fileContent = buildMarkdownFile({ ...fields, slug: newSlug }, body)
            await writePageFile(newSlug, fileContent)

            if (newSlug !== currentSlug) {
                await deletePageFile(currentSlug)
            }

            res.json({ slug: newSlug, message: "Page updated" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── BULK ───────────────────────────────────────────────────────────────
    // POST /pages/bulk  { action: "publish"|"draft"|"delete", slugs: string[] }

    router.post("/pages/bulk", async (req, res) => {
        const { action, slugs } = req.body

        if (!["publish", "draft", "delete"].includes(action)) {
            return res.status(400).json({ error: "action must be publish, draft, or delete" })
        }
        if (!Array.isArray(slugs) || slugs.length === 0) {
            return res.status(400).json({ error: "slugs must be a non-empty array" })
        }

        const results = { ok: [], skipped: [] }

        for (const slug of slugs) {
            try {
                const raw = await readPageFile(slug)
                const { frontmatter, body } = parseRawMarkdown(raw)

                if (action === "delete") {
                    const children = await findChildren(slug)
                    if (children.length > 0) {
                        results.skipped.push({ slug, reason: `has children: ${children.join(", ")}` })
                        continue
                    }
                    await deletePageFile(slug)
                } else {
                    frontmatter.status = action === "publish" ? "published" : "draft"
                    const updated = buildMarkdownFile(pageFields({ ...frontmatter, slug }), body)
                    await writePageFile(slug, updated)
                }

                results.ok.push(slug)
            } catch (err) {
                results.skipped.push({ slug, reason: err.message })
            }
        }

        res.json(results)
    })

    // ── DELETE ─────────────────────────────────────────────────────────────

    router.delete("/pages/:slug", async (req, res) => {
        try {
            const { slug } = req.params

            try {
                await readPageFile(slug)
            } catch {
                return res.status(404).json({ error: "Page not found" })
            }

            // Prevent deleting a page that is a parent of other pages
            const children = await findChildren(slug)
            if (children.length > 0) {
                return res.status(409).json({
                    error: `Cannot delete: "${slug}" is a parent of ${children.join(", ")}. Re-assign or delete children first.`,
                })
            }

            await deletePageFile(slug)
            res.json({ message: "Page deleted" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })
}

// ── INTERNAL HELPERS ───────────────────────────────────────────────────────

/**
 * Return slugs of all pages that have `parent` set to the given slug.
 * @param {string} parentSlug
 * @returns {Promise<string[]>}
 */
async function findChildren(parentSlug) {
    const entries = await readdir(PATHS.pages)
    const children = []

    for (const filename of entries.filter((f) => f.endsWith(".md"))) {
        const slug = filename.replace(".md", "")
        try {
            const raw = await readPageFile(slug)
            const { frontmatter } = parseRawMarkdown(raw)
            if (frontmatter.parent === parentSlug) children.push(slug)
        } catch {
            // Skip unreadable files
        }
    }

    return children
}

/**
 * When a page slug is renamed, update `parent` in all direct children
 * so references stay consistent.
 * @param {string} oldSlug
 * @param {string} newSlug
 */
async function cascadeParentRename(oldSlug, newSlug) {
    const children = await findChildren(oldSlug)

    for (const childSlug of children) {
        try {
            const raw = await readPageFile(childSlug)
            const { frontmatter, body } = parseRawMarkdown(raw)
            frontmatter.parent = newSlug
            const { buildMarkdownFile } = await import("../functions/frontmatter.js")
            const updated = buildMarkdownFile(frontmatter, body)
            await writePageFile(childSlug, updated)
        } catch {
            // Best-effort — log but don't block the rename
            console.warn(`[pages-router] Could not cascade parent rename to child "${childSlug}"`)
        }
    }
}
