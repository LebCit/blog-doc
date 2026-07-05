/**
 * routes/posts-router.js
 * CRUD API for posts.
 *
 * GET    /admin/posts                              → list all posts
 * GET    /admin/posts/slug-check?slug=x&current=y → collision check
 * GET    /admin/posts/:slug                        → get a single post
 * POST   /admin/posts                              → create a post
 * PUT    /admin/posts/:slug                        → update a post
 * DELETE /admin/posts/:slug                        → delete a post
 *
 * @param {import("litenode").LiteNode} router  Shared admin router
 */

import { LiteNode } from "litenode"
import {
    slugify,
    slugExists,
    readPostFile,
    writePostFile,
    deletePostFile,
    parseRawMarkdown,
} from "../functions/data.js"
import { buildMarkdownFile, postFields } from "../functions/frontmatter.js"

export function registerPostRoutes(router) {
    // ── LIST ───────────────────────────────────────────────────────────────

    router.get("/posts", async (req, res) => {
        try {
            const parser = new LiteNode("__NO_STATIC_DIR__", "./")
            const allFiles = await parser.parseMarkdownFileS("app/content/posts")

            const posts = allFiles.map((file) => ({
                slug: file.fileBaseName,
                title: file.frontmatter.title || file.fileBaseName,
                subtitle: file.frontmatter.subtitle || "",
                description: file.frontmatter.description || "",
                date: file.frontmatter.date || "",
                category: file.frontmatter.category || null,
                tags: file.frontmatter.tags || [],
                status: file.frontmatter.status,
                featured_image: file.frontmatter.featured_image || null,
                related_posts: file.frontmatter.related_posts || null,
                author: file.frontmatter.author || "",
            }))

            posts.sort((a, b) => {
                if (!a.date && !b.date) return a.title.localeCompare(b.title)
                if (!a.date) return 1
                if (!b.date) return -1
                return new Date(b.date) - new Date(a.date)
            })

            res.json({ posts })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── SLUG CHECK — defined before /:slug ─────────────────────────────────

    router.get("/posts/slug-check", async (req, res) => {
        try {
            const slug = req.queryParams.get("slug") || ""
            const current = req.queryParams.get("current") || null

            if (!slug) return res.status(400).json({ error: "slug is required" })

            const taken = await slugExists("posts", slug, current)
            res.json({ slug, available: !taken })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── GET SINGLE ─────────────────────────────────────────────────────────

    router.get("/posts/:slug", async (req, res) => {
        try {
            const { slug } = req.params
            const raw = await readPostFile(slug)
            const { frontmatter, body } = parseRawMarkdown(raw)
            res.json({ slug, frontmatter, body })
        } catch (err) {
            if (err.code === "ENOENT") return res.status(404).json({ error: "Post not found" })
            res.status(500).json({ error: err.message })
        }
    })

    // ── CREATE ─────────────────────────────────────────────────────────────

    router.post("/posts", async (req, res) => {
        try {
            const data = req.body
            const fields = postFields(data)
            const body = data.body || ""

            if (!fields.title) return res.status(400).json({ error: "title is required" })
            if (!fields.slug) return res.status(400).json({ error: "slug is required" })

            const cleanSlug = slugify(fields.slug)
            if (!cleanSlug) return res.status(400).json({ error: "Invalid slug" })

            if (await slugExists("posts", cleanSlug)) {
                return res.status(409).json({ error: `Slug "${cleanSlug}" is already taken` })
            }

            const fileContent = buildMarkdownFile({ ...fields, slug: cleanSlug }, body)
            await writePostFile(cleanSlug, fileContent)

            res.status(201).json({ slug: cleanSlug, message: "Post created" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── UPDATE ─────────────────────────────────────────────────────────────

    router.put("/posts/:slug", async (req, res) => {
        try {
            const currentSlug = req.params.slug
            const data = req.body
            const fields = postFields(data)
            const body = data.body || ""

            if (!fields.title) return res.status(400).json({ error: "title is required" })
            if (!fields.slug) return res.status(400).json({ error: "slug is required" })

            const newSlug = slugify(fields.slug)
            if (!newSlug) return res.status(400).json({ error: "Invalid slug" })

            try {
                await readPostFile(currentSlug)
            } catch {
                return res.status(404).json({ error: "Post not found" })
            }

            if (newSlug !== currentSlug && (await slugExists("posts", newSlug))) {
                return res.status(409).json({ error: `Slug "${newSlug}" is already taken` })
            }

            const fileContent = buildMarkdownFile({ ...fields, slug: newSlug }, body)
            await writePostFile(newSlug, fileContent)

            if (newSlug !== currentSlug) {
                await deletePostFile(currentSlug)
            }

            res.json({ slug: newSlug, message: "Post updated" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    // ── BULK ───────────────────────────────────────────────────────────────
    // POST /posts/bulk  { action: "publish"|"draft"|"delete", slugs: string[] }

    router.post("/posts/bulk", async (req, res) => {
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
                const raw = await readPostFile(slug)
                const { frontmatter, body } = parseRawMarkdown(raw)

                if (action === "delete") {
                    await deletePostFile(slug)
                } else {
                    frontmatter.status = action === "publish" ? "published" : "draft"
                    const updated = buildMarkdownFile(postFields({ ...frontmatter, slug }), body)
                    await writePostFile(slug, updated)
                }

                results.ok.push(slug)
            } catch (err) {
                results.skipped.push({ slug, reason: err.message })
            }
        }

        res.json(results)
    })

    // ── DELETE ─────────────────────────────────────────────────────────────

    router.delete("/posts/:slug", async (req, res) => {
        try {
            const { slug } = req.params

            try {
                await readPostFile(slug)
            } catch {
                return res.status(404).json({ error: "Post not found" })
            }

            await deletePostFile(slug)
            res.json({ message: "Post deleted" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })
}
