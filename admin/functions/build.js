/**
 * build.js
 * The Blog-Doc static site generator.
 *
 * Reads all content + active theme, renders every page and post
 * to _site/ using LiteNode's renderToFile, then generates
 * sitemap.xml, rss.xml, and robots.txt.
 *
 * Prettier is an optional dependency. If installed, generated HTML and
 * supported text assets are automatically formatted during the build.
 * Without Prettier, files are emitted unchanged and a one-time warning
 * is logged. No configuration or feature flag is required.
 *
 * This is a pure function: wipe _site/, rebuild from scratch.
 * Safe to run any number of times.
 */

import { LiteNode } from "litenode"
import { renderMarkdown } from "./markdown.js"
import { rm, copyFile, readdir, readFile, writeFile } from "fs/promises"
import { existsSync } from "fs"
import { join } from "path"

import { PATHS, ensureDir, parseRawMarkdown, readPageFile, readPostFile } from "./data.js"
import { buildSearchIndex } from "./search.js"
import { assembleSiteData, resolvePageHierarchy } from "./site-data.js"

/**
 * Cached Prettier module.
 *
 * - `null`  → not attempted yet
 * - `false` → Prettier is not installed
 * - object  → Loaded Prettier module
 *
 * @type {import("prettier") | false | null}
 */
let prettier = null

/**
 * Lazily loads Prettier if it is available.
 *
 * This allows Prettier to remain an optional dependency. The first call
 * attempts to import it and caches the result so subsequent calls never
 * perform another import.
 *
 * @returns {Promise<import("prettier") | null>}
 *   The loaded Prettier module, or `null` if Prettier is not installed.
 * @throws {Error}
 *   Rethrows any import error other than the module not being found.
 */
async function getPrettier() {
    // Return the cached result (either the module or `false`).
    if (prettier !== null) return prettier || null

    try {
        prettier = await import("prettier")
        return prettier
    } catch (err) {
        // Treat a missing optional dependency as a valid outcome.
        if (err.code === "ERR_MODULE_NOT_FOUND") {
            prettier = false
            return null
        }

        // Propagate unexpected import failures.
        throw err
    }
}

/**
 * Tracks whether the missing-Prettier warning has already been emitted.
 *
 * This prevents the same warning from being logged repeatedly during a build,
 * even if multiple formatting operations are attempted.
 *
 * @type {boolean}
 */
let hasWarnedAboutMissingPrettier = false

/**
 * Emit a one-time warning when Prettier is unavailable.
 *
 * Formatting is an optional enhancement, so the build continues normally.
 * This warning simply informs the developer that generated HTML and assets
 * will not be automatically formatted.
 *
 * @returns {void}
 */
function warnPrettierMissingOnce() {
    // Only warn once per process.
    if (hasWarnedAboutMissingPrettier) return

    hasWarnedAboutMissingPrettier = true

    console.warn(
        "Prettier not found — generated HTML and assets will be emitted unformatted. " +
            "Run `npm install --save-dev prettier` to enable automatic formatting.",
    )
}

// ── MAIN BUILD FUNCTION ────────────────────────────────────────────────────

/**
 * Generate the full static site into _site/.
 * @returns {Promise<{ success: boolean, stats: object, errors: string[] }>}
 */
export async function build() {
    const errors = []
    const stats = { pages: 0, posts: 0, assets: 0, taxonomyPages: 0, formatted: false }
    const startTime = Date.now()

    try {
        // ── 1. Load all config ─────────────────────────────────────────────
        const sd = await assembleSiteData()
        const settings = sd._settings
        const activeThemeId = sd._themeId
        const themePath = sd._themePath
        const siteData = { site: sd.site, menus: sd.menus, theme: sd.theme }

        // ── 2. Verify required templates before touching _site/ ───────────
        const REQUIRED_TEMPLATES = ["templates/home.html", "templates/404.html"]
        for (const tpl of REQUIRED_TEMPLATES) {
            if (!existsSync(join(themePath, tpl))) {
                throw new Error(`Active theme "${activeThemeId}" is missing required template "${tpl}"`)
            }
        }

        // ── 3. Set up LiteNode for renderToFile ────────────────────────────
        const renderer = new LiteNode("./", "./")

        // ── 4. Wipe and recreate _site/ ────────────────────────────────────
        if (existsSync(PATHS.site)) {
            await rm(PATHS.site, { recursive: true, force: true })
        }
        await ensureDir(PATHS.site)

        // ── 5. Parse all published content ────────────────────────────────
        const [pages, posts] = await Promise.all([loadContent("pages"), loadContent("posts")])

        const publishedPages = pages.filter((p) => p.frontmatter.status === "published")
        const publishedPosts = posts.filter((p) => p.frontmatter.status === "published")

        // Sort posts newest first
        publishedPosts.sort((a, b) => new Date(b.frontmatter.date || 0) - new Date(a.frontmatter.date || 0))

        // isGenerateStatic opts object — passed to all data builders
        const buildOpts = { isGenerateStatic: true }

        // ── 6. Render pages ────────────────────────────────────────────────
        for (const page of publishedPages) {
            try {
                await renderPage(renderer, page, publishedPages, siteData, themePath, activeThemeId, buildOpts)
                stats.pages++
            } catch (err) {
                errors.push(`Page "${page.slug}": ${err.message}`)
            }
        }

        // ── 7. Render posts ────────────────────────────────────────────────
        for (const post of publishedPosts) {
            try {
                await renderPost(renderer, post, publishedPosts, siteData, themePath, activeThemeId, buildOpts)
                stats.posts++
            } catch (err) {
                errors.push(`Post "${post.slug}": ${err.message}`)
            }
        }

        // ── 8. Render blog index (paginated) ──────────────────────────────
        try {
            await renderBlogIndex(renderer, publishedPosts, settings, siteData, themePath, activeThemeId, buildOpts)
        } catch (err) {
            errors.push(`Blog index: ${err.message}`)
        }

        // ── 9. Render 404 page ─────────────────────────────────────────────
        try {
            await renderNotFound(renderer, siteData, themePath, buildOpts)
        } catch (err) {
            errors.push(`404 page: ${err.message}`)
        }

        // ── 10. Render taxonomy indexes (categories + tags) ────────────────
        try {
            const count = await renderTaxonomyIndexes(
                renderer,
                publishedPosts,
                settings,
                siteData,
                themePath,
                activeThemeId,
                buildOpts,
            )
            stats.taxonomyPages += count
        } catch (err) {
            errors.push(`Taxonomy indexes: ${err.message}`)
        }

        // ── 11. Render site home ───────────────────────────────────────────
        // The home page is a special case: use theme's home template if it exists,
        // otherwise fall back to blog index
        try {
            await renderHome(
                renderer,
                publishedPosts,
                publishedPages,
                settings,
                siteData,
                themePath,
                activeThemeId,
                buildOpts,
            )
        } catch (err) {
            errors.push(`Home: ${err.message}`)
        }

        // ── 12. Rewrite live paths in all rendered HTML ────────────────────
        stats.formatted = await finalizeHtmlOutput(PATHS.site, activeThemeId)

        // ── 13. Copy theme assets → _site/assets/ ─────────────────────────
        const themeAssetsPath = join(themePath, "assets")
        if (existsSync(themeAssetsPath)) {
            const assetCount = await copyDir(themeAssetsPath, join(PATHS.site, "assets"))
            stats.assets += assetCount
        }

        // ── 14. Copy uploaded images → _site/images/ ──────────────────────
        if (existsSync(PATHS.images)) {
            await copyDir(PATHS.images, join(PATHS.site, "images"))
        }

        // ── 15. Generate sitemap.xml ───────────────────────────────────────
        await generateSitemap(publishedPages, publishedPosts, settings)

        // ── 16. Generate rss.xml ───────────────────────────────────────────
        await generateRSS(publishedPosts, settings)

        // ── 17. Generate robots.txt ────────────────────────────────────────
        await generateRobots(settings)

        // ── 18. Generate search index ───────────────────────────────────────
        await buildSearchIndex()
        await ensureDir(join(PATHS.site, "data"))
        await copyFile(join(PATHS.data, "search.json"), join(PATHS.site, "data", "search.json"))

        const duration = ((Date.now() - startTime) / 1000).toFixed(2)

        return {
            success: errors.length === 0,
            stats,
            errors,
            duration: `${duration}s`,
            message:
                errors.length === 0
                    ? `Site built in ${duration}s — ${stats.pages} pages, ${stats.posts} posts${
                          stats.formatted ? "" : " (Prettier not found — output not formatted)"
                      }`
                    : `Build completed with ${errors.length} error(s)`,
        }
    } catch (err) {
        return {
            success: false,
            stats,
            errors: [err.message, ...errors],
            message: `Build failed: ${err.message}`,
        }
    }
}

// ── CONTENT LOADER ─────────────────────────────────────────────────────────

/**
 * Load and parse all Markdown files from a content directory.
 * Returns raw Markdown body (not LiteNode-processed) + frontmatter.
 * @param {"pages"|"posts"} type
 */
async function loadContent(type) {
    const dir = PATHS[type]
    if (!existsSync(dir)) return []

    const entries = await readdir(dir)
    const mdFiles = entries.filter((f) => f.endsWith(".md"))

    const results = []
    for (const filename of mdFiles) {
        const slug = filename.replace(".md", "")
        const raw = type === "pages" ? await readPageFile(slug) : await readPostFile(slug)

        const { frontmatter, body } = parseRawMarkdown(raw)
        results.push({ slug, frontmatter, body, raw })
    }

    return results
}

// ── PAGE RENDERER ──────────────────────────────────────────────────────────

async function renderPage(renderer, page, allPages, siteData, themePath, themeId, buildOpts) {
    const html_content = renderMarkdown(page.body)
    const template = resolveTemplate(themePath, ["page.html", "content.html"])

    if (page.frontmatter.root === true) {
        // Root pages: _site/:slug/index.html
        const dirPath = join(PATHS.site, page.slug)
        const outPath = join(dirPath, "index.html")
        await ensureDir(dirPath)
        await renderer.renderToFile(
            template,
            {
                ...siteData,
                page: {
                    ...page.frontmatter,
                    slug: page.slug,
                    path: [page.slug],
                    url: `/${page.slug}`,
                    depth: 1,
                    child: false,
                    grandchild: false,
                    ancestors: [],
                },
                html_content,
                pageRoute: true,
                contentRoute: true,
                fileType: "page",
                ...buildOpts,
            },
            outPath,
        )
    } else {
        // Hierarchical pages: resolve full path segments.
        // Root ancestor is root:true → _site/:l1/:l2/...
        // Depth-1 non-root (no parent) → _site/pages/:slug/
        const hierarchy = resolvePageHierarchy(page.slug, allPages)
        const usesPrefix = hierarchy.url.startsWith("/pages/")
        const pathSegments = usesPrefix ? ["pages", ...hierarchy.path] : hierarchy.path
        const dirPath = join(PATHS.site, ...pathSegments)
        const outPath = join(dirPath, "index.html")
        await ensureDir(dirPath)
        await renderer.renderToFile(
            template,
            {
                ...siteData,
                page: {
                    ...page.frontmatter,
                    slug: page.slug,
                    path: hierarchy.path,
                    url: hierarchy.url,
                    depth: hierarchy.depth,
                    child: hierarchy.depth === 2,
                    grandchild: hierarchy.depth === 3,
                    ancestors: hierarchy.ancestors,
                },
                html_content,
                pageRoute: true,
                contentRoute: true,
                fileType: "page",
                ...buildOpts,
            },
            outPath,
        )
    }
}

// ── POST RENDERER ──────────────────────────────────────────────────────────

async function renderPost(renderer, post, allPosts, siteData, themePath, themeId, buildOpts) {
    const template = resolveTemplate(themePath, ["post.html", "content.html"])
    if (!existsSync(template)) return

    const html_content = renderMarkdown(post.body)
    const outPath = join(PATHS.site, "blog", post.slug, "index.html")

    await ensureDir(join(PATHS.site, "blog", post.slug))

    const idx = allPosts.findIndex((p) => p.slug === post.slug)
    const prevRaw = idx !== -1 ? (allPosts[idx + 1] ?? null) : null // older post
    const nextRaw = idx !== -1 ? (allPosts[idx - 1] ?? null) : null // newer post

    const relatedSlugs = Array.isArray(post.frontmatter.related_posts) ? post.frontmatter.related_posts : []
    const postsBySlug = new Map(allPosts.map((p) => [p.slug, p]))
    const relatedPosts = relatedSlugs
        .filter((s) => s !== post.slug && postsBySlug.has(s))
        .map((s) => {
            const p = postsBySlug.get(s)
            return {
                slug: p.slug,
                title: p.frontmatter.title,
                description: p.frontmatter.description ?? "",
                date: p.frontmatter.date ?? "",
                category: p.frontmatter.category ?? null,
                featured_image: p.frontmatter.featured_image ?? null,
            }
        })

    await renderer.renderToFile(
        template,
        {
            ...siteData,
            post: normalizePost(post.frontmatter, post.slug),
            prevPost: prevRaw
                ? {
                      slug: prevRaw.slug,
                      title: prevRaw.frontmatter.title,
                      featured_image: prevRaw.frontmatter.featured_image ?? null,
                  }
                : null,
            nextPost: nextRaw
                ? {
                      slug: nextRaw.slug,
                      title: nextRaw.frontmatter.title,
                      featured_image: nextRaw.frontmatter.featured_image ?? null,
                  }
                : null,
            html_content,
            relatedPosts: relatedPosts.length ? relatedPosts : null,
            postRoute: true,
            contentRoute: true,
            fileType: "post",
            ...buildOpts,
        },
        outPath,
    )
}

// ── BLOG INDEX RENDERER ────────────────────────────────────────────────────

async function renderBlogIndex(renderer, posts, settings, siteData, themePath, themeId, buildOpts) {
    const template = resolveTemplate(themePath, "blog.html")
    if (!existsSync(template)) return

    const perPage = settings.postsPerPage || 5
    const totalPages = Math.ceil(posts.length / perPage) || 1

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        const slice = posts.slice((pageNum - 1) * perPage, pageNum * perPage)

        // Add excerpt (first 200 chars of body) to each post in the listing
        const postsWithExcerpt = slice.map((post) =>
            normalizePost(post.frontmatter, post.slug, plainTextExcerpt(post.body)),
        )

        const outPath =
            pageNum === 1
                ? join(PATHS.site, "blog", "index.html")
                : join(PATHS.site, "blog", "page", String(pageNum), "index.html")

        await ensureDir(join(PATHS.site, pageNum === 1 ? "blog" : join("blog", "page", String(pageNum))))

        await renderer.renderToFile(
            template,
            {
                ...siteData,
                posts: postsWithExcerpt,
                pagination: createPagination(pageNum, totalPages, "/blog"),
                blogRoute: true,
                ...buildOpts,
            },
            outPath,
        )
    }
}

// ── 404 RENDERER ───────────────────────────────────────────────────────────

/**
 * Render the theme's 404 template to _site/404.html.
 * The notFoundRoute flag is always included in the template data.
 */
async function renderNotFound(renderer, siteData, themePath, buildOpts) {
    const template = resolveTemplate(themePath, "404.html")

    if (!existsSync(template)) {
        throw new Error(`Theme is missing required template: 404.html`)
    }

    await renderer.renderToFile(
        template,
        {
            ...siteData,
            title: "Page Not Found",
            description: "The page you requested could not be found.",
            notFoundRoute: true,
            ...buildOpts,
        },
        join(PATHS.site, "404.html"),
    )
}

// ── TAXONOMY INDEX RENDERER ────────────────────────────────────────────────

/**
 * Render paginated category and tag index pages.
 * Only runs if taxonomy.html exists in the theme's templates.
 * URL structure:
 *   /categories/:slug/index.html
 *   /categories/:slug/page/:n/index.html
 *   /tags/:slug/index.html
 *   /tags/:slug/page/:n/index.html
 *
 * @returns {Promise<number>} Total number of taxonomy pages rendered
 */
async function renderTaxonomyIndexes(renderer, posts, settings, siteData, themePath, themeId, buildOpts) {
    const template = resolveTemplate(themePath, "taxonomy.html")
    if (!existsSync(template)) return 0

    const perPage = settings.postsPerPage || 5
    let count = 0

    // Collect unique categories and tags across all posts
    const categories = new Map() // slug → display name
    const tags = new Map() // slug → display name

    for (const post of posts) {
        const cat = post.frontmatter.category
        if (cat) {
            const slug = slugify(cat)
            if (!categories.has(slug)) categories.set(slug, cat)
        }
        for (const tag of post.frontmatter.tags || []) {
            const slug = slugify(tag)
            if (!tags.has(slug)) tags.set(slug, tag)
        }
    }

    // Render category pages
    for (const [catSlug, catName] of categories) {
        const filtered = posts.filter((p) => p.frontmatter.category && slugify(p.frontmatter.category) === catSlug)
        count += await renderTaxonomyPages(
            renderer,
            filtered,
            "category",
            catName,
            catSlug,
            perPage,
            siteData,
            template,
            buildOpts,
        )
    }

    // Render tag pages
    for (const [tagSlug, tagName] of tags) {
        const filtered = posts.filter((p) => (p.frontmatter.tags || []).map(slugify).includes(tagSlug))
        count += await renderTaxonomyPages(
            renderer,
            filtered,
            "tag",
            tagName,
            tagSlug,
            perPage,
            siteData,
            template,
            buildOpts,
        )
    }

    return count
}

/**
 * Render all paginated pages for one taxonomy term.
 * @returns {Promise<number>} Number of pages rendered
 */
async function renderTaxonomyPages(
    renderer,
    posts,
    taxonomyType,
    taxonomyValue,
    taxonomySlug,
    perPage,
    siteData,
    template,
    buildOpts,
) {
    const totalPages = Math.ceil(posts.length / perPage) || 1
    const baseDir = taxonomyType === "category" ? "categories" : "tags"
    const firstPageHref = `/${baseDir}/${taxonomySlug}`
    let count = 0

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        const slice = posts.slice((pageNum - 1) * perPage, pageNum * perPage)

        const postsWithExcerpt = slice.map((post) =>
            normalizePost(post.frontmatter, post.slug, plainTextExcerpt(post.body)),
        )

        const outPath =
            pageNum === 1
                ? join(PATHS.site, baseDir, taxonomySlug, "index.html")
                : join(PATHS.site, baseDir, taxonomySlug, "page", String(pageNum), "index.html")

        await ensureDir(
            pageNum === 1
                ? join(PATHS.site, baseDir, taxonomySlug)
                : join(PATHS.site, baseDir, taxonomySlug, "page", String(pageNum)),
        )

        await renderer.renderToFile(
            template,
            {
                ...siteData,
                posts: postsWithExcerpt,
                pagination: createPagination(pageNum, totalPages, firstPageHref),
                taxonomyRoute: true,
                taxonomyType,
                categoryName: taxonomyType === "category" ? taxonomyValue : null,
                category: taxonomyType === "category" ? slugify(taxonomyValue) : null,
                tagName: taxonomyType === "tag" ? taxonomyValue : null,
                tag: taxonomyType === "tag" ? slugify(taxonomyValue) : null,
                ...buildOpts,
            },
            outPath,
        )

        count++
    }

    return count
}

// ── HOME RENDERER ──────────────────────────────────────────────────────────

async function renderHome(renderer, posts, pages, settings, siteData, themePath, themeId, buildOpts) {
    const homeTemplatePath = join(themePath, "templates", "home.html")
    const template = existsSync(homeTemplatePath)
        ? resolveTemplate(themePath, "home.html")
        : resolveTemplate(themePath, "blog.html") // fall back to blog index

    const perPage = settings.postsPerPage || 5
    const totalPages = Math.ceil(posts.length / perPage) || 1
    const recentPosts = posts
        .slice(0, perPage)
        .map((post) => normalizePost(post.frontmatter, post.slug, plainTextExcerpt(post.body)))

    await renderer.renderToFile(
        template,
        {
            ...siteData,
            posts: recentPosts,
            pages: pages.map((p) => ({ ...p.frontmatter, slug: p.slug })),
            homeRoute: true,
            pagination: createPagination(1, totalPages, "/blog"),
            ...buildOpts,
        },
        join(PATHS.site, "index.html"),
    )
}

// ── TEMPLATE RESOLVER ──────────────────────────────────────────────────────

/**
 * Resolve the path to a theme template.
 * Returns the theme-specific template path (used as absolute path for renderToFile).
 * Accepts either a single filename or an array of filenames as fallback options.
 * @param {string} themePath  Absolute path to the theme directory
 * @param {string} name       Template filename e.g. "page.html"
 * @returns {string|null}     Path relative to project root (for LiteNode renderToFile)
 */
function resolveTemplate(themePath, names) {
    const nameList = Array.isArray(names) ? names : [names]

    for (const name of nameList) {
        const candidatePath = join(themePath, "templates", name)

        if (existsSync(candidatePath)) {
            return candidatePath
        }
    }

    return null
}

// ── PAGINATION OBJECT ──────────────────────────────────────────────────────

/**
 * Build a complete pagination object for any paginated route.
 *
 * @param {number} currentPage   Current page (1-based)
 * @param {number} totalPages    Total number of pages
 * @param {string} firstPageHref URL of page 1
 * @returns {object} Pagination metadata
 */
export function createPagination(currentPage, totalPages, firstPageHref) {
    const prevPage = currentPage > 1 ? currentPage - 1 : null
    const nextPage = currentPage < totalPages ? currentPage + 1 : null

    const base = firstPageHref === "/" ? "" : firstPageHref

    const pageHref = (page) => (page === 1 ? firstPageHref : `${base}/page/${page}`)

    return {
        currentPage,
        totalPages,

        prevPage,
        nextPage,

        hasPrev: prevPage !== null,
        hasNext: nextPage !== null,

        firstPageHref,
        lastPageHref: pageHref(totalPages),

        prevPageHref: prevPage ? pageHref(prevPage) : null,
        nextPageHref: nextPage ? pageHref(nextPage) : null,
    }
}

// ── ASSET COPIER ───────────────────────────────────────────────────────────

/**
 * Recursively copy a directory's contents. Text files Prettier can parse
 * (.css, .js, .json, etc.) are formatted in place via copyWithOptionalFormat;
 * everything else (images, fonts, binaries) is copied as-is.
 * @returns {Promise<number>} Number of files copied
 */
async function copyDir(src, dest) {
    await ensureDir(dest)
    const entries = await readdir(src, { withFileTypes: true })
    let count = 0

    for (const entry of entries) {
        const srcPath = join(src, entry.name)
        const destPath = join(dest, entry.name)

        if (entry.isDirectory()) {
            count += await copyDir(srcPath, destPath)
        } else {
            await copyWithOptionalFormat(srcPath, destPath)
            count++
        }
    }

    return count
}

/**
 * Copy a single file, formatting it with Prettier first if Prettier can
 * parse it. Files ignored by .prettierignore, or with no inferrable parser
 * (images, fonts, binaries, etc.), are copied unchanged. Falls back to a
 * raw copy if Prettier throws on a file it claimed to support.
 *
 * @param {string} srcPath  Absolute path to the source file
 * @param {string} destPath Absolute path to the destination file
 */
async function copyWithOptionalFormat(srcPath, destPath) {
    const prettierModule = await getPrettier()

    if (!prettierModule) {
        warnPrettierMissingOnce()
        await copyFile(srcPath, destPath)
        return
    }

    const info = await prettierModule.getFileInfo(srcPath, {
        ignorePath: join(process.cwd(), ".prettierignore"),
    })

    if (info.ignored || !info.inferredParser) {
        await copyFile(srcPath, destPath)
        return
    }

    try {
        const sourceText = await readFile(srcPath, "utf8")
        const options = (await prettierModule.resolveConfig(srcPath)) ?? {}
        const formatted = await prettierModule.format(sourceText, {
            ...options,
            filepath: srcPath, // lets Prettier infer the parser
        })
        await writeFile(destPath, formatted, "utf8")
    } catch (err) {
        console.warn(`Prettier failed for ${srcPath}: ${err.message}`)
        await copyFile(srcPath, destPath)
    }
}

// ── SLUGIFY ────────────────────────────────────────────────────────────────

/**
 * Convert a string to a URL-safe slug for taxonomy paths.
 * e.g. "Web Dev" → "web-dev"
 */
function slugify(str) {
    return str
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, "")
        .replace(/[\s_]+/g, "-")
}

// ── POST NORMALIZER ────────────────────────────────────────────────────────

/**
 * Normalize a post's frontmatter for template consumption.
 * Splits `category` into:
 *   - `category`     → slugified string, safe for use in hrefs
 *   - `categoryName` → raw user-entered string, for display
 * Tags stay as a raw array; templates use `| slugify` for tag hrefs.
 *
 * @param {object} frontmatter
 * @param {string} slug
 * @param {string} [excerpt]
 * @returns {object}
 */
function normalizePost(frontmatter, slug, excerpt) {
    const { category, ...rest } = frontmatter
    return {
        ...rest,
        slug,
        ...(category ? { category: slugify(category), categoryName: category } : {}),
        ...(excerpt !== undefined ? { excerpt } : {}),
    }
}

/**
 * Produce a plain-text excerpt from a Markdown body.
 * Parses Markdown to HTML first, removes HTML tags, decodes HTML entities,
 * removes emojis, normalizes whitespace, and limits the result length.
 *
 * The HTML entity decoding step is handled manually to avoid invalid output
 * such as `&;` being produced from numeric entities like `&#39;`.
 *
 * @param {string} body     Raw Markdown string
 * @param {number} [length] Max character length (default 200)
 * @returns {string}
 */
function plainTextExcerpt(body, length = 200) {
    const html = renderMarkdown(body)

    const text = html
        .replace(/<[^>]+>/g, " ") // strip HTML tags

        // Decode HTML entities:
        // - Numeric entities: &#39; → '
        // - Hex entities: &#x27; → '
        // - Named entities: &amp; → &
        //
        // This prevents broken entities like &; from appearing
        // in the generated excerpt.
        .replace(/&(#\d+|#x[a-f\d]+|\w+);/gi, (_, entity) => {
            if (entity.toLowerCase().startsWith("#x")) {
                // Hexadecimal entity, e.g. &#x27;
                return String.fromCodePoint(parseInt(entity.slice(2), 16))
            }

            if (entity.startsWith("#")) {
                // Decimal entity, e.g. &#39;
                return String.fromCodePoint(parseInt(entity.slice(1), 10))
            }

            // Common named HTML entities
            const entities = {
                amp: "&",
                lt: "<",
                gt: ">",
                quot: '"',
                apos: "'",
                nbsp: " ",
            }

            // Keep unknown entities unchanged
            return entities[entity.toLowerCase()] ?? _
        })

        .replace(/\p{Emoji}/gu, "") // strip emoji (Unicode property escape)
        .replace(/\s+/g, " ") // collapse whitespace
        .trim()

    return text.length > length ? text.slice(0, length).trimEnd() + "…" : text
}

// ── HTML FINALIZER ─────────────────────────────────────────────────────────

/**
 * Strips empty HTML comments and collapses multiple blank lines down to a
 * single newline. Intended as a lightweight post-processing pass on top of
 * Prettier-formatted HTML, since Prettier does not remove either by design.
 *
 * Note: only matches comments that are purely empty/whitespace (e.g.
 * <!----> , <!-- -->). It intentionally does NOT touch conditional comments
 * or IE-hack comments (e.g. <!--[if IE]>...<![endif]-->), since those affect
 * rendering.
 *
 * @param {string} html - Formatted HTML content to clean up
 * @returns {string} HTML with empty comments removed and blank lines removed (except inside <pre> and <textarea>)
 */
function stripEmptyCommentsAndBlankLines(html) {
    // <pre> and <textarea> keep their content as written: their blank lines
    // are part of it (code samples).
    return html
        .split(/(<pre[\s>][\s\S]*?<\/pre>|<textarea[\s>][\s\S]*?<\/textarea>)/i)
        .map((part, i) =>
            i % 2 === 1
                ? part
                : part
                      .replace(/<!--\s*-->/g, "") // remove empty comments <!----> (and <!-- --> with whitespace inside)
                      .replace(/\n\s*\n+/g, "\n"), // remove blank lines
        )
        .join("")
}

/**
 * Formats HTML with Prettier if it is installed.
 *
 * If Prettier is unavailable, or formatting fails for a specific file,
 * the original HTML is returned unchanged.
 *
 * @param {string} html
 * @param {string} filePath
 * @returns {Promise<string>}
 */
async function formatHtml(html, filePath) {
    const prettierModule = await getPrettier()

    if (!prettierModule) return html

    try {
        const options = (await prettierModule.resolveConfig(filePath)) ?? {}

        return await prettierModule.format(html, {
            ...options,
            parser: "html",
        })
    } catch (err) {
        console.warn(`Prettier failed for ${filePath}: ${err.message}`)
        return html
    }
}

/**
 * Finalize all generated HTML under the output directory.
 *
 * This performs one-time setup for the finalization pass by checking whether
 * Prettier is available, warning once if it is not, and then recursively
 * processing every HTML file.
 *
 * @param {string} dir      Root directory to walk (typically PATHS.site)
 * @param {string} themeId  Active theme ID
 * @returns {Promise<boolean>} Whether Prettier was available and used
 */
async function finalizeHtmlOutput(dir, themeId) {
    // Detect Prettier once so we only emit the warning a single time.
    const prettierAvailable = Boolean(await getPrettier())

    if (!prettierAvailable) {
        warnPrettierMissingOnce()
    }

    // Recursively process every generated HTML file.
    await walkAndFinalize(dir, themeId)

    return prettierAvailable
}

/**
 * Walk a directory recursively and, for every .html file, in a single
 * read/write pass:
 *   1. Rewrite live-server paths to their static equivalents:
 *        /app/themes/{themeId}/assets → /assets
 *        /app/content/images/         → /images/
 *   2. Format the result with Prettier if available
 *   3. Strip empty HTML comments and collapse blank lines
 *
 * This keeps theme templates free to use live-server paths while ensuring the
 * generated static output is consistently formatted and cleaned up without
 * requiring multiple passes over the output directory.
 *
 * @param {string} dir      Directory to process recursively
 * @param {string} themeId  Active theme ID
 * @returns {Promise<void>}
 */
async function walkAndFinalize(dir, themeId) {
    const entries = await readdir(dir, { withFileTypes: true })

    for (const entry of entries) {
        const fullPath = join(dir, entry.name)

        if (entry.isDirectory()) {
            await walkAndFinalize(fullPath, themeId)
            continue
        }

        if (!entry.name.endsWith(".html")) continue

        let html = await readFile(fullPath, "utf-8")

        // 1. Rewrite live-server paths to their static equivalents.
        html = html.replaceAll(`/app/themes/${themeId}/assets`, "/assets")
        html = html.replaceAll("/app/content/images/", "/images/")

        // 2. Format with Prettier if available.
        html = await formatHtml(html, fullPath)

        // 3. Strip empty comments and collapse blank lines.
        html = stripEmptyCommentsAndBlankLines(html)

        await writeFile(fullPath, html, "utf-8")
    }
}

// ── SITEMAP ────────────────────────────────────────────────────────────────

async function generateSitemap(pages, posts, settings) {
    const base = settings.url.replace(/\/$/, "")
    const today = new Date().toISOString().slice(0, 10)

    const urls = [
        `  <url><loc>${base}/</loc><lastmod>${today}</lastmod><priority>1.0</priority></url>`,
        `  <url><loc>${base}/blog/</loc><lastmod>${today}</lastmod><priority>0.9</priority></url>`,
    ]

    for (const page of pages) {
        let loc
        if (page.frontmatter.root) {
            loc = `${base}/${page.slug}/`
        } else {
            const hierarchy = resolvePageHierarchy(page.slug, pages)
            loc = `${base}${hierarchy.url}/`
        }
        urls.push(`  <url><loc>${loc}</loc><lastmod>${today}</lastmod><priority>0.8</priority></url>`)
    }

    for (const post of posts) {
        const lastmod = post.frontmatter.date || today
        urls.push(
            `  <url><loc>${base}/blog/${post.slug}/</loc><lastmod>${lastmod}</lastmod><priority>0.7</priority></url>`,
        )
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>\n`

    await writeFile(join(PATHS.site, "sitemap.xml"), xml, "utf-8")
}

// ── RSS ────────────────────────────────────────────────────────────────────

async function generateRSS(posts, settings) {
    const base = settings.url.replace(/\/$/, "")
    const buildDate = new Date().toUTCString()

    const items = posts.slice(0, 20).map((post) => {
        const title = (post.frontmatter.title || post.slug).replace(/&/g, "&amp;").replace(/</g, "&lt;")
        const desc = (post.frontmatter.description || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
        const pubDate = post.frontmatter.date ? new Date(post.frontmatter.date).toUTCString() : buildDate

        return `    <item>
      <title>${title}</title>
      <link>${base}/blog/${post.slug}/</link>
      <description>${desc}</description>
      <pubDate>${pubDate}</pubDate>
      <guid>${base}/blog/${post.slug}/</guid>
    </item>`
    })

    const siteTitle = (settings.title || "").replace(/&/g, "&amp;")
    const siteDesc = (settings.description || "").replace(/&/g, "&amp;")

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${siteTitle}</title>
    <link>${base}/</link>
    <description>${siteDesc}</description>
    <lastBuildDate>${buildDate}</lastBuildDate>
    <language>${settings.language || "en"}</language>
${items.join("\n")}
  </channel>
</rss>\n`

    await writeFile(join(PATHS.site, "rss.xml"), xml, "utf-8")
}

// ── ROBOTS ─────────────────────────────────────────────────────────────────

async function generateRobots(settings) {
    const base = settings.url.replace(/\/$/, "")
    const txt = `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`

    await writeFile(join(PATHS.site, "robots.txt"), txt, "utf-8")
}
