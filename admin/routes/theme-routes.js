/**
 * theme-routes.js
 * Live theme routes — renders the active theme's templates on every request.
 * Registered on the main app AFTER all /admin/* routes.
 *
 * Route map:
 *   GET /                           → home.html       (required)
 *   GET /blog                       → blog.html       (optional — theme must declare "blog" feature)
 *   GET /blog/page/:num             → blog.html       (optional — same condition)
 *   GET /blog/:slug                 → post.html       (optional — same condition)
 *   GET /categories/:category       → taxonomy.html   (optional — theme must declare "blog" feature)
 *   GET /categories/:category/page/:num → taxonomy.html
 *   GET /tags/:tag                  → taxonomy.html   (optional — same condition)
 *   GET /tags/:tag/page/:num        → taxonomy.html
 *   GET /pages/:slug                → page.html       (required)
 *   GET /:pagename                  → page.html       (root:true pages — catch-all, registered last)
 *
 * Any missing template or missing content → 404.html.
 *
 * Note: content.html is a convinence template file that can be used to render pages and posts.
 */

import { existsSync } from "fs"
import { join } from "path"
import { PATHS } from "../functions/data.js"
import {
    assembleSiteData,
    loadPublishedPages,
    loadPublishedPosts,
    resolveTemplate,
    templateExists,
    pageData,
    postData,
    blogListData,
    homeData,
    notFoundData,
    taxonomyListData,
    resolvePageHierarchy,
} from "../functions/site-data.js"

// ── HELPERS ────────────────────────────────────────────────────────────────

/**
 * Render the theme's 404 template with a graceful fallback to plain text.
 */
async function render404(res, siteData, themePath) {
    const tpl = resolveTemplate(themePath, "404.html")
    if (existsSync(tpl)) {
        return res.status(404).render(tpl, notFoundData(siteData))
    }
    // Absolute fallback — theme is missing 404.html (shouldn't happen)
    res.status(404).end("404 — Page Not Found")
}

// ── REGISTRATION ───────────────────────────────────────────────────────────

export function registerThemeRoutes(app) {
    // ── TRAILING SLASH REDIRECT ────────────────────────────────────────────
    // Per-route middleware: redirect /foo/ → /foo before every handler.
    // Returning without sending a response passes control to the route handler.
    // Sending a response (redirect) stops the chain immediately.
    const noTrailingSlash = async (req, res) => {
        if (req.url !== "/" && req.url.endsWith("/")) {
            const stripped = req.url.replace(/\/+$/, "")
            return res.redirect(stripped || "/", 301)
        }
    }

    // ── HOME ───────────────────────────────────────────────────────────────
    app.get("/", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const settings = sd._settings

            // Strip internal keys before passing to template
            const siteData = publicSiteData(sd)

            const [pages, posts] = await Promise.all([loadPublishedPages(), loadPublishedPosts()])

            const tpl = resolveTemplate(themePath, "home.html")
            if (!existsSync(tpl)) return render404(res, siteData, themePath)

            res.render(tpl, homeData(siteData, posts, pages, settings.postsPerPage || 5))
        } catch (err) {
            console.error("[theme] GET /", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── BLOG INDEX ─────────────────────────────────────────────────────────
    app.get("/blog", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const settings = sd._settings
            const siteData = publicSiteData(sd)

            if (!themeHasBlog(sd)) return render404(res, siteData, themePath)

            const posts = await loadPublishedPosts()
            const tpl = resolveTemplate(themePath, "blog.html")

            res.render(tpl, blogListData(siteData, posts, 1, settings.postsPerPage || 5))
        } catch (err) {
            console.error("[theme] GET /blog", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── BLOG PAGINATION ────────────────────────────────────────────────────
    app.get("/blog/page/:num", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const settings = sd._settings
            const siteData = publicSiteData(sd)

            if (!themeHasBlog(sd)) return render404(res, siteData, themePath)

            const pageNum = parseInt(req.params.num, 10)
            if (isNaN(pageNum) || pageNum < 1) return render404(res, siteData, themePath)

            const posts = await loadPublishedPosts()
            const perPage = settings.postsPerPage || 5
            const totalPages = Math.ceil(posts.length / perPage) || 1

            if (pageNum > totalPages) return render404(res, siteData, themePath)

            const tpl = resolveTemplate(themePath, "blog.html")
            res.render(tpl, blogListData(siteData, posts, pageNum, perPage))
        } catch (err) {
            console.error("[theme] GET /blog/page/:num", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── SINGLE POST ────────────────────────────────────────────────────────
    app.get("/blog/:slug", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const siteData = publicSiteData(sd)

            if (!themeHasBlog(sd)) return render404(res, siteData, themePath)

            const posts = await loadPublishedPosts()
            const post = posts.find((p) => p.slug === req.params.slug)
            if (!post) return render404(res, siteData, themePath)

            const tpl = resolveTemplate(themePath, ["post.html", "content.html"])

            if (!existsSync(tpl)) return render404(res, siteData, themePath)

            res.render(tpl, postData(siteData, post, posts))
        } catch (err) {
            console.error("[theme] GET /blog/:slug", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── CATEGORY INDEX ─────────────────────────────────────────────────────
    app.get("/categories/:category", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const settings = sd._settings
            const siteData = publicSiteData(sd)

            if (!themeHasTaxonomy(sd)) return render404(res, siteData, themePath)

            const { category } = req.params
            const allPosts = await loadPublishedPosts()
            const posts = allPosts.filter((p) => p.frontmatter.category && slugify(p.frontmatter.category) === category)

            if (posts.length === 0) return render404(res, siteData, themePath)

            const categoryName = posts[0].frontmatter.category
            const tpl = resolveTemplate(themePath, "taxonomy.html")
            res.render(tpl, taxonomyListData(siteData, posts, "category", categoryName, 1, settings.postsPerPage || 5))
        } catch (err) {
            console.error("[theme] GET /categories/:category", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── CATEGORY PAGINATION ────────────────────────────────────────────────
    app.get("/categories/:category/page/:num", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const settings = sd._settings
            const siteData = publicSiteData(sd)

            if (!themeHasTaxonomy(sd)) return render404(res, siteData, themePath)

            const { category } = req.params
            const pageNum = parseInt(req.params.num, 10)
            if (isNaN(pageNum) || pageNum < 1) return render404(res, siteData, themePath)

            const allPosts = await loadPublishedPosts()
            const posts = allPosts.filter((p) => p.frontmatter.category && slugify(p.frontmatter.category) === category)
            if (posts.length === 0) return render404(res, siteData, themePath)

            const perPage = settings.postsPerPage || 5
            const totalPages = Math.ceil(posts.length / perPage) || 1
            if (pageNum > totalPages) return render404(res, siteData, themePath)

            const categoryName = posts[0].frontmatter.category
            const tpl = resolveTemplate(themePath, "taxonomy.html")
            res.render(tpl, taxonomyListData(siteData, posts, "category", categoryName, pageNum, perPage))
        } catch (err) {
            console.error("[theme] GET /categories/:category/page/:num", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── TAG INDEX ──────────────────────────────────────────────────────────
    app.get("/tags/:tag", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const settings = sd._settings
            const siteData = publicSiteData(sd)

            if (!themeHasTaxonomy(sd)) return render404(res, siteData, themePath)

            const { tag } = req.params
            const allPosts = await loadPublishedPosts()
            const posts = allPosts.filter((p) => (p.frontmatter.tags || []).map(slugify).includes(tag))

            if (posts.length === 0) return render404(res, siteData, themePath)

            const tagName = posts[0].frontmatter.tags.find((t) => slugify(t) === tag) || tag
            const tpl = resolveTemplate(themePath, "taxonomy.html")
            res.render(tpl, taxonomyListData(siteData, posts, "tag", tagName, 1, settings.postsPerPage || 5))
        } catch (err) {
            console.error("[theme] GET /tags/:tag", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── TAG PAGINATION ─────────────────────────────────────────────────────
    app.get("/tags/:tag/page/:num", noTrailingSlash, async (req, res) => {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const settings = sd._settings
            const siteData = publicSiteData(sd)

            if (!themeHasTaxonomy(sd)) return render404(res, siteData, themePath)

            const { tag } = req.params
            const pageNum = parseInt(req.params.num, 10)
            if (isNaN(pageNum) || pageNum < 1) return render404(res, siteData, themePath)

            const allPosts = await loadPublishedPosts()
            const posts = allPosts.filter((p) => (p.frontmatter.tags || []).map(slugify).includes(tag))

            if (posts.length === 0) return render404(res, siteData, themePath)

            const perPage = settings.postsPerPage || 5
            const totalPages = Math.ceil(posts.length / perPage) || 1
            if (pageNum > totalPages) return render404(res, siteData, themePath)

            const tagName = posts[0].frontmatter.tags.find((t) => slugify(t) === tag) || tag
            const tpl = resolveTemplate(themePath, "taxonomy.html")
            res.render(tpl, taxonomyListData(siteData, posts, "tag", tagName, pageNum, perPage))
        } catch (err) {
            console.error("[theme] GET /tags/:tag/page/:num", err.message)
            res.status(500).end("Server error")
        }
    })

    // ── PAGE ROUTES ────────────────────────────────────────────────────────
    //
    // URL strategy:
    //
    //   /pages/:slug          → depth-1 non-root pages (no parent, no root flag)
    //   /pages/:l2/:l3(/:l4)  → their children and grandchildren
    //   /:l1/:l2              → depth-2 pages whose root ancestor is root:true
    //   /:l1/:l2/:l3          → depth-3 pages whose root ancestor is root:true
    //
    // The existing /:pagename catch-all (registered last) handles root:true pages.
    // Multi-segment bare routes are registered here, before the catch-all.
    //
    // handlePageByPath is the shared resolver: it walks every published page's
    // hierarchy and matches by computed URL, so the path is always authoritative.

    async function handlePageByPath(req, res, segments) {
        try {
            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const siteData = publicSiteData(sd)

            const pages = await loadPublishedPages()

            // Find the page whose resolved URL matches the request path
            const requestPath = "/" + segments.join("/")
            let matchedPage = null
            for (const page of pages) {
                try {
                    const hierarchy = resolvePageHierarchy(page.slug, pages)
                    if (hierarchy.url === requestPath) {
                        matchedPage = page
                        break
                    }
                } catch {
                    // Skip pages with broken hierarchy (missing parent, cycle)
                }
            }

            if (!matchedPage) return render404(res, siteData, themePath)

            const tpl = resolveTemplate(themePath, ["page.html", "content.html"])
            if (!existsSync(tpl)) return render404(res, siteData, themePath)

            res.render(tpl, pageData(siteData, matchedPage, pages))
        } catch (err) {
            console.error(`[theme] GET /${segments.join("/")}`, err.message)
            res.status(500).end("Server error")
        }
    }

    // Depth-1 non-root pages: /pages/:slug (no parent, no root flag)
    // Depth-2 bare: /:l1/:l2  (root ancestor must be root:true)
    // Depth-3 bare: /:l1/:l2/:l3  (root ancestor must be root:true)
    //
    // Segments derived from req.url (trailing slash already stripped by middleware).
    const pagesByPath = (req, res) => {
        const segments = req.url.split("?")[0].split("/").filter(Boolean)
        handlePageByPath(req, res, segments)
    }

    app.get("/pages/:slug", noTrailingSlash, pagesByPath)
    // Registered explicitly: LiteNode does not fall back from the static "pages"
    // segment to /:l1/:l2/:l3, and a grandchild here has four segments.
    app.get("/pages/:l2/:l3", noTrailingSlash, pagesByPath)
    app.get("/pages/:l2/:l3/:l4", noTrailingSlash, pagesByPath)
    app.get("/:l1/:l2", noTrailingSlash, pagesByPath)
    app.get("/:l1/:l2/:l3", noTrailingSlash, pagesByPath)

    // ── DATA FILES ─────────────────────────────────────────────────────────────
    // Serves app/data/*.json at /data/:file for live theme development
    app.get("/data/:file", noTrailingSlash, (req, res) => {
        const { file } = req.params
        if (!file.endsWith(".json")) return res.status(404).end("Not found")
        const filePath = join(PATHS.data, file)
        if (!existsSync(filePath)) return res.status(404).end("Not found")
        res.sendFile(filePath)
    })

    // ── ROOT PAGE CATCH-ALL (/:pagename) ───────────────────────────────────
    // Handles root:true pages served at /:slug (e.g. /about, /documentation).
    // Trailing slash already stripped by middleware above, so req.url is clean.
    // Must be registered last.
    const rootPageHandler = async (req, res) => {
        try {
            // Derive the slug from req.url rather than req.params — reliable
            // regardless of how LiteNode resolves the named param internally.
            const requestPath = req.url.split("?")[0].replace(/\/+$/, "") || "/"
            const pagename = requestPath.slice(1) // strip leading /

            if (!pagename) return res.status(404).end("Not found")

            const sd = await assembleSiteData()
            const themePath = sd._themePath
            const siteData = publicSiteData(sd)

            const pages = await loadPublishedPages()

            // Match by resolved hierarchy URL — root:true pages resolve to /:slug
            const page = pages.find((p) => {
                try {
                    const h = resolvePageHierarchy(p.slug, pages)
                    return h.url === requestPath
                } catch {
                    return false
                }
            })

            if (!page) return render404(res, siteData, themePath)

            const tpl = resolveTemplate(themePath, ["page.html", "content.html"])
            if (!existsSync(tpl)) return render404(res, siteData, themePath)

            res.render(tpl, pageData(siteData, page, pages))
        } catch (err) {
            console.error("[theme] GET /:pagename", err.message)
            res.status(500).end("Server error")
        }
    }

    app.get("/:pagename", noTrailingSlash, rootPageHandler)
}

// ── INTERNAL HELPERS ───────────────────────────────────────────────────────

/**
 * Strip internal keys (_themeId, _themePath, _settings) before
 * passing siteData to templates.
 */
function publicSiteData(sd) {
    const { _themeId, _themePath, _settings, ...pub } = sd
    return pub
}

/**
 * A theme supports blog if its manifest declares "blog" in features
 * AND both blog.html and (post.html or content.html) exist on disk.
 */
function themeHasBlog(sd) {
    const features = sd.theme?.features || []
    const themePath = sd._themePath
    return (
        features.includes("blog") &&
        templateExists(themePath, "blog.html") &&
        templateExists(themePath, ["post.html", "content.html"])
    )
}

/**
 * A theme supports taxonomy routes if it declares "blog" in features
 * AND taxonomy.html exists on disk.
 */
function themeHasTaxonomy(sd) {
    const features = sd.theme?.features || []
    const themePath = sd._themePath
    return features.includes("blog") && templateExists(themePath, "taxonomy.html")
}

/**
 * Convert a string to a URL-safe slug for taxonomy matching.
 * e.g. "Web Dev" → "web-dev"
 */
function slugify(str) {
    return str
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, "")
        .replace(/[\s_]+/g, "-")
}
