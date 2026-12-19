/**
 * site-data.js
 * Pure data assembly functions — no rendering, no HTTP.
 * Consumed by both the live theme router (res.render) and the build engine (renderToFile).
 */

import { renderMarkdown } from "./markdown.js"
import { readdir } from "fs/promises"
import { existsSync } from "fs"
import { join } from "path"

import {
    PATHS,
    getSettings,
    getMenus,
    getActiveTheme,
    getTheme,
    readPageFile,
    readPostFile,
    parseRawMarkdown,
    slugify,
} from "./data.js"

// ── CONTENT LOADING ────────────────────────────────────────────────────────

/**
 * Load and parse all Markdown files from a content directory.
 * Returns raw body (untouched Markdown string) + parsed frontmatter.
 * @param {"pages"|"posts"} type
 * @returns {Promise<Array<{slug, frontmatter, body}>>}
 */
export async function loadContent(type) {
    const dir = PATHS[type]
    if (!existsSync(dir)) return []

    const entries = await readdir(dir)
    const results = []

    for (const filename of entries.filter((f) => f.endsWith(".md"))) {
        const slug = filename.replace(".md", "")
        const raw = type === "pages" ? await readPageFile(slug) : await readPostFile(slug)
        const { frontmatter, body } = parseRawMarkdown(raw)
        results.push({ slug, frontmatter, body })
    }

    return results
}

/**
 * Load all published (non-draft) pages, sorted by order then title.
 * @returns {Promise<Array>}
 */
export async function loadPublishedPages() {
    const all = await loadContent("pages")
    return all
        .filter((p) => p.frontmatter.status === "published")
        .sort((a, b) => {
            const ao = a.frontmatter.order,
                bo = b.frontmatter.order
            if (ao !== undefined && bo !== undefined) return ao - bo
            if (ao !== undefined) return -1
            if (bo !== undefined) return 1
            return (a.frontmatter.title || a.slug).localeCompare(b.frontmatter.title || b.slug)
        })
}

/**
 * Load all published (non-draft) posts, sorted newest first.
 * @returns {Promise<Array>}
 */
export async function loadPublishedPosts() {
    const all = await loadContent("posts")
    return all
        .filter((p) => p.frontmatter.status === "published")
        .sort((a, b) => new Date(b.frontmatter.date || 0) - new Date(a.frontmatter.date || 0))
}

// ── SITE DATA ASSEMBLY ─────────────────────────────────────────────────────

/**
 * Assemble the shared site-level data object passed to every template.
 * @returns {Promise<{site, menus, theme, themeId, themePath}>}
 */
export async function assembleSiteData() {
    const [settings, menus, themeId] = await Promise.all([getSettings(), getMenus(), getActiveTheme()])

    const theme = await getTheme(themeId)
    const themePath = join(PATHS.themes, themeId)
    const currentYear = new Date().getFullYear()

    if (!theme) throw new Error(`Active theme "${themeId}" not found`)

    return {
        site: {
            title: settings.title,
            description: settings.description,
            url: (settings.url || "").replace(/\/$/, ""),
            language: settings.language || "en",
            logo: settings.logo || "",
            icon: settings.icon || "",
            headerCode: settings.headerCode || "",
            footerCode: settings.footerCode || "",
            year: currentYear || null,
        },
        menus: annotateMenuDepth(menus),
        theme: { id: themeId, ...theme, assetsUrl: `/app/themes/${themeId}/assets`, path: themePath },
        // Internal — not passed to templates, used by routers/build
        _themeId: themeId,
        _themePath: themePath,
        _settings: settings,
    }
}

// ── TEMPLATE HELPERS ───────────────────────────────────────────────────────

/**
 * Resolves the path to a theme template file.
 * Accepts either a single filename or an array of filenames as fallback options.
 *
 * @param {string} themePath - The base path to the theme directory.
 * @param {string|string[]} names - The filename or list of filenames to resolve.
 * @returns {string|null} - The full path to the existing template file, or null if none found.
 *
 * @example
 * // Example usage with a single filename:
 * const templatePath = resolveTemplate('/path/to/theme', 'page.html')
 *
 * @example
 * // Example usage with multiple fallback filenames:
 * const templatePath = resolveTemplate('/path/to/theme', ['page.html', 'index.html'])
 */
export function resolveTemplate(themePath, names) {
    // Convert 'names' to an array if it's a single string, for uniform processing
    const nameList = Array.isArray(names) ? names : [names]

    // Iterate over each filename in the list
    for (const name of nameList) {
        // Construct the candidate path within the theme's templates directory
        const candidatePath = join(themePath, "templates", name)

        // Check if the file exists at this path
        if (existsSync(candidatePath)) {
            // Return the path if the file exists
            return candidatePath
        }
    }
    // Return null if no matching file was found
    return null
}

/**
 * Check whether any of the provided theme templates exist on disk.
 *
 * @param {string} themePath - The base path to the theme directory.
 * @param {string|string[]} names - The filename or list of filenames to check.
 * @returns {boolean} - True if any template exists, false otherwise.
 */
export function templateExists(themePath, names) {
    return resolveTemplate(themePath, names) !== null
}

/**
 * Annotate every item in a menus object with its nesting depth (0-indexed).
 * Mutates items in place — depth 0 = top-level, 1 = child, 2 = grandchild.
 * @param {object} menus  Raw menus object from getMenus()
 * @returns {object}      Same object, annotated
 */
function annotateMenuDepth(menus) {
    function walk(items, depth) {
        for (const item of items) {
            item.depth = depth
            if (item.children?.length) walk(item.children, depth + 1)
        }
    }
    for (const items of Object.values(menus)) walk(items, 0)
    return menus
}

// ── DATA SHAPES ────────────────────────────────────────────────────────────

/**
 * Build the data object for a single page render.
 * @param {object} siteData
 * @param {object} page
 * @param {Array}  allPages   Full published pages list — needed for ancestor resolution.
 * @param {object} [opts]
 * @param {boolean} [opts.isGenerateStatic=false]  True when called from the build engine.
 */
export function pageData(siteData, page, allPages = [], { isGenerateStatic = false } = {}) {
    const hierarchy = resolvePageHierarchy(page.slug, allPages)
    return {
        ...siteData,
        page: {
            ...page.frontmatter,
            slug: page.slug,
            // Hierarchy fields — always present, derived at render time
            path: hierarchy.path, // ["docs", "api", "auth"]
            url: hierarchy.url, // "/pages/docs/api/auth"
            depth: hierarchy.depth, // 1 | 2 | 3
            child: hierarchy.depth === 2, // true for 2nd-level pages
            grandchild: hierarchy.depth === 3, // true for 3rd-level pages
            ancestors: hierarchy.ancestors, // [{slug, title, url}, …] for breadcrumbs
        },
        html_content: renderMarkdown(page.body),
        pageRoute: true,
        contentRoute: true,
        fileType: "page",
        isGenerateStatic,
    }
}

/**
 * Build the data object for a single post render.
 * @param {object} siteData
 * @param {object} post
 * @param {Array}  allPosts   All published posts (newest-first) — needed for prev/next navigation.
 * @param {object} [opts]
 * @param {boolean} [opts.isGenerateStatic=false]  True when called from the build engine.
 */
export function postData(siteData, post, allPosts = [], { isGenerateStatic = false } = {}) {
    const idx = allPosts.findIndex((p) => p.slug === post.slug)
    const prevRaw = idx !== -1 ? (allPosts[idx + 1] ?? null) : null // older post
    const nextRaw = idx !== -1 ? (allPosts[idx - 1] ?? null) : null // newer post

    // Resolve related_posts slugs → full objects, preserving author-defined order.
    // Only published posts are in allPosts, so stale slugs silently drop out.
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

    return {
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
        relatedPosts: relatedPosts.length ? relatedPosts : null,
        html_content: renderMarkdown(post.body),
        postRoute: true,
        contentRoute: true,
        fileType: "post",
        isGenerateStatic,
    }
}

/**
 * Build the data object for a paginated blog listing.
 *
 * @param {object} siteData
 * @param {Array} posts              All published posts (already sorted)
 * @param {number} pageNum           Current page (1-based)
 * @param {number} perPage           Posts per page
 * @param {object} [opts]
 * @param {boolean} [opts.isGenerateStatic=false]
 * @returns {object}
 */
export function blogListData(siteData, posts, pageNum, perPage, { isGenerateStatic = false } = {}) {
    const totalPages = Math.ceil(posts.length / perPage) || 1

    // Extract only the posts shown on this page.
    const slice = posts.slice((pageNum - 1) * perPage, pageNum * perPage)

    // Normalize the data used by templates.
    const postsWithExcerpt = slice.map((post) =>
        normalizePost(post.frontmatter, post.slug, plainTextExcerpt(post.body)),
    )

    return {
        ...siteData,
        posts: postsWithExcerpt,
        pagination: createPagination(pageNum, totalPages, "/blog"),
        blogRoute: true,
        isGenerateStatic,
    }
}

/**
 * Build the data object for the home page.
 *
 * The home page shows only the latest posts and exposes pagination
 * so templates can link to the remaining pages.
 *
 * @param {object} siteData
 * @param {Array} posts
 * @param {Array} pages
 * @param {number} perPage
 * @param {object} [opts]
 * @param {boolean} [opts.isGenerateStatic=false]
 * @returns {object}
 */
export function homeData(siteData, posts, pages, perPage, { isGenerateStatic = false } = {}) {
    const totalPages = Math.ceil(posts.length / perPage) || 1

    // Only display the newest posts on the home page.
    const recentPosts = posts
        .slice(0, perPage)
        .map((post) => normalizePost(post.frontmatter, post.slug, plainTextExcerpt(post.body)))

    return {
        ...siteData,
        posts: recentPosts,
        pages: pages.map((p) => ({ ...p.frontmatter, slug: p.slug })),
        pagination: createPagination(1, totalPages, "/blog"),
        homeRoute: true,
        isGenerateStatic,
    }
}

/**
 * Build the data object for the 404 not-found page.
 * @param {object}  siteData
 * @param {object}  [opts]
 * @param {boolean} [opts.isGenerateStatic=false]
 */
export function notFoundData(siteData, { isGenerateStatic = false } = {}) {
    return {
        ...siteData,
        title: "Page Not Found",
        description: "The page you requested could not be found.",
        notFoundRoute: true,
        isGenerateStatic,
    }
}

/**
 * Build the data object for a taxonomy listing.
 *
 * Supports both category and tag pages.
 *
 * @param {object} siteData
 * @param {Array} posts              Posts already filtered to this taxonomy
 * @param {"category"|"tag"} taxonomyType
 * @param {string} taxonomyValue
 * @param {number} pageNum
 * @param {number} perPage
 * @param {object} [opts]
 * @param {boolean} [opts.isGenerateStatic=false]
 * @returns {object}
 */
export function taxonomyListData(
    siteData,
    posts,
    taxonomyType,
    taxonomyValue,
    pageNum,
    perPage,
    { isGenerateStatic = false } = {},
) {
    const totalPages = Math.ceil(posts.length / perPage) || 1

    // URL-friendly taxonomy value.
    const slug = slugify(taxonomyValue)

    // Base URL of the taxonomy.
    const firstPageHref = taxonomyType === "category" ? `/categories/${slug}` : `/tags/${slug}`

    // Only include posts belonging to this page.
    const slice = posts.slice((pageNum - 1) * perPage, pageNum * perPage)
    const postsWithExcerpt = slice.map((post) =>
        normalizePost(post.frontmatter, post.slug, plainTextExcerpt(post.body)),
    )

    return {
        ...siteData,
        posts: postsWithExcerpt,
        pagination: createPagination(pageNum, totalPages, firstPageHref),
        taxonomyRoute: true,
        taxonomyType,
        taxonomyTerm: taxonomyValue ?? null,
        categoryName: taxonomyType === "category" ? taxonomyValue : null,
        category: taxonomyType === "category" ? slug : null,
        tagName: taxonomyType === "tag" ? taxonomyValue : null,
        tag: taxonomyType === "tag" ? slug : null,
        isGenerateStatic,
    }
}

// ── PAGINATION OBJECT ──────────────────────────────────────────────────────

/**
 * Build a complete pagination object for any paginated route.
 *
 * The helper only needs to know:
 *  - the current page
 *  - the total number of pages
 *  - the URL of page 1
 *
 * All other pagination values and URLs are derived automatically.
 *
 * Examples:
 *   createPagination(1, 5, "/")
 *     → /page/2
 *
 *   createPagination(3, 5, "/blog")
 *     → /blog/page/2
 *     → /blog/page/4
 *
 *   createPagination(2, 4, "/categories/javascript")
 *     → /categories/javascript
 *     → /categories/javascript/page/3
 *
 * @param {number} currentPage   Current page (1-based)
 * @param {number} totalPages    Total number of pages
 * @param {string} firstPageHref URL of page 1
 * @returns {object} Pagination metadata
 */
export function createPagination(currentPage, totalPages, firstPageHref) {
    const prevPage = currentPage > 1 ? currentPage - 1 : null
    const nextPage = currentPage < totalPages ? currentPage + 1 : null

    // Avoid generating "//page/2" for the home page.
    const base = firstPageHref === "/" ? "" : firstPageHref

    /**
     * Return the URL for a given page.
     *
     * Page 1 always uses the canonical route rather than "/page/1".
     *
     * @param {number} page
     * @returns {string}
     */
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

// ── EXCERPT HELPER ─────────────────────────────────────────────────────────

/**
 * Produce a plain-text excerpt from a Markdown body.
 * Parses to HTML first, then strips all tags, then trims whitespace.
 *
 * @param {string} body     Raw Markdown string
 * @param {number} [length] Max character length (default 200)
 * @returns {string}
 */
function plainTextExcerpt(body, length = 200) {
    const html = renderMarkdown(body)
    const text = html
        .replace(/<[^>]+>/g, " ") // strip tags
        .replace(/&[a-z]+;/gi, " ") // strip HTML entities
        .replace(/\p{Emoji}/gu, "") // strip emoji (Unicode property escape)
        .replace(/\s+/g, " ") // collapse whitespace
        .trim()
    return text.length > length ? text.slice(0, length).trimEnd() + "…" : text
}

// ── PAGE HIERARCHY RESOLVER ────────────────────────────────────────────────

/**
 * Resolve the full URL path for a page by walking its parent chain.
 * Returns a hierarchy object used to populate page.path, page.url,
 * page.depth, page.ancestors, page.child, and page.grandchild in templates.
 *
 * Rules enforced:
 *   - Max depth: 3 (throws if exceeded)
 *   - Cycles: detected via a visited set (throws if found)
 *   - Missing parent: treated as a broken reference (throws)
 *
 * @param {string} slug       The page slug to resolve
 * @param {Array}  allPages   All published pages [{slug, frontmatter, body}]
 * @returns {{ path: string[], url: string, depth: number, ancestors: Array }}
 */
export function resolvePageHierarchy(slug, allPages) {
    // Root pages bypass hierarchy entirely — they live at /:slug
    const self = allPages.find((p) => p.slug === slug)
    if (!self || self.frontmatter.root) {
        return { path: [slug], url: `/${slug}`, depth: 1, ancestors: [] }
    }

    const bySlug = new Map(allPages.map((p) => [p.slug, p]))
    const segments = [] // built top-down via unshift
    const visited = new Set()
    let current = self

    while (current) {
        if (visited.has(current.slug)) {
            throw new Error(`Circular parent reference detected involving page "${current.slug}"`)
        }
        visited.add(current.slug)
        segments.unshift(current.slug)

        const parentSlug = current.frontmatter.parent
        if (!parentSlug) break

        const parent = bySlug.get(parentSlug)
        if (!parent) {
            throw new Error(`Page "${current.slug}" references missing parent "${parentSlug}"`)
        }
        current = parent
    }

    if (segments.length > 3) {
        throw new Error(`Page "${slug}" exceeds the maximum 3-level depth limit`)
    }

    const depth = segments.length

    // Bare URLs (/:l1/:l2/:l3) are only used when the top-level
    // ancestor in the chain is a root:true page. Otherwise (depth-1 non-root,
    // no parent) the page falls back to /pages/:slug.
    const topAncestor = bySlug.get(segments[0])
    const hasRootAncestor = topAncestor?.frontmatter.root === true
    const prefix = hasRootAncestor ? "" : "/pages"
    const url = `${prefix}/${segments.join("/")}`

    // Build ancestors array (all pages above self, from top down).
    // Each entry has slug, title, and url — ready for breadcrumb templates.
    const ancestors = segments.slice(0, -1).map((s, i) => {
        const p = bySlug.get(s)
        const ancestorSegments = segments.slice(0, i + 1)
        return {
            slug: s,
            title: p?.frontmatter.title || s,
            url: `${prefix}/${ancestorSegments.join("/")}`,
        }
    })

    return { path: segments, url, depth, ancestors }
}
