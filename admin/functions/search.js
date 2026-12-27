/**
 * search.js
 * Builds app/data/search.json from all published pages and posts.
 * Called at server start and on every build.
 *
 * Each entry has:
 *   url       root-relative, as the site links it (/guide, /pages/docs/api,
 *             /blog/hello): it works on the live site, in _site and on any
 *             domain the site is deployed to
 *   body      first 300 characters of plain text (for display; unchanged)
 *   content   the whole plain text, inline code included, code blocks left out
 *   headings  h2 and h3 as { level, text, id }: link a result to `${url}#${id}`
 * The file is written minified: it is fetched by the browser.
 */

import { writeFile, readdir } from "fs/promises"
import { existsSync } from "fs"
import { join } from "path"
import { PATHS, parseRawMarkdown, readPageFile, readPostFile } from "./data.js"
import { extractHeadings, stripCalloutMarkers, stripFootnoteMarkers } from "./markdown.js"

function markdownToText(md) {
    const text = stripCalloutMarkers(md)
        .replace(/^(#{1,6}[ \t].*?)[ \t]*\{[ \t]*#[^{}\n]+\}[ \t]*$/gm, "$1") // ## Title {#id} → ## Title
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`[^`]+`/g, " ")
    return stripFootnoteMarkers(text)
        .replace(/!\[.*?\]\(.*?\)/g, " ")
        .replace(/\[([^\]]+)\]\(.*?\)/g, "$1")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/[*_]{1,3}([^*_]+)[*_]{1,3}/g, "$1")
        .replace(/^\s*[-*+>]\s+/gm, "")
        .replace(/^\s*\d+\.\s+/gm, "")
        .replace(/\s+/g, " ")
        .trim()
}

/**
 * The whole searchable text of a page: like markdownToText(), but inline code
 * (`startServer`, `--host`) is kept, because on a docs site that is what people
 * search for. Fenced code blocks stay out: they would grow the index by about a
 * third for little gain.
 */
function markdownToSearchText(md) {
    return markdownToText(md.replace(/```[\s\S]*?```/g, " ").replace(/`([^`]+)`/g, "$1").replace(/<[^>]+>/g, " "))
}

/** h2 and h3 only: enough to land on a section, small enough for the index. */
function searchHeadings(md) {
    return extractHeadings(md).filter((h) => h.level === 2 || h.level === 3)
}

async function loadPublished(type) {
    const dir = PATHS[type]
    if (!existsSync(dir)) return []

    const entries = await readdir(dir)
    const results = []

    for (const filename of entries.filter((f) => f.endsWith(".md"))) {
        const slug = filename.replace(".md", "")
        const raw = type === "pages" ? await readPageFile(slug) : await readPostFile(slug)
        const { frontmatter, body } = parseRawMarkdown(raw)
        if (frontmatter.status === "published") results.push({ slug, frontmatter, body })
    }

    return results
}

/**
 * Walks the page parent chain to build the full URL path for a given page.
 *
 * For a grandchild page the result would be "root-slug/child-slug/grandchild-slug".
 * As in resolvePageHierarchy() (site-data.js), a chain whose top page is not a
 * root page lives under /pages: "pages/docs/api".
 * The caller adds the leading "/".
 *
 * @param {string} slug - The slug of the page to resolve.
 * @param {Map<string, {slug: string, frontmatter: object}>} pageMap - All published pages keyed by slug.
 * @returns {string} The joined path segments, e.g. "about/team/leadership" or "pages/docs/api".
 */
function getPagePath(slug, pageMap) {
    const parts = []
    let current = pageMap.get(slug)

    while (current) {
        // Prepend this segment so the final path runs root → child → grandchild.
        parts.unshift(current.slug)

        // A root page anchors the hierarchy — stop walking.
        if (current.frontmatter.root) break

        // Move up to the parent, or stop if the parent slug is missing (orphaned page).
        const parentSlug = current.frontmatter.parent
        current = parentSlug ? pageMap.get(parentSlug) : undefined
    }

    const top = pageMap.get(parts[0])
    return (top?.frontmatter.root ? "" : "pages/") + parts.join("/")
}

export async function buildSearchIndex() {
    const [pages, posts] = await Promise.all([loadPublished("pages"), loadPublished("posts")])

    const index = []
    const pageMap = new Map(pages.map((page) => [page.slug, page]))

    for (const { slug, frontmatter, body } of pages) {
        index.push({
            type: "page",
            title: frontmatter.title || slug,
            description: frontmatter.description || "",
            url: `/${getPagePath(slug, pageMap)}`,
            body: markdownToText(body).slice(0, 300),
            content: markdownToSearchText(body),
            headings: searchHeadings(body),
        })
    }

    for (const { slug, frontmatter, body } of posts) {
        index.push({
            type: "post",
            title: frontmatter.title || slug,
            subtitle: frontmatter.subtitle || "",
            description: frontmatter.description || "",
            url: `/blog/${slug}`,
            date: frontmatter.date || "",
            category: frontmatter.category || "",
            tags: frontmatter.tags || [],
            body: markdownToText(body).slice(0, 300),
            content: markdownToSearchText(body),
            headings: searchHeadings(body),
        })
    }

    await writeFile(join(PATHS.data, "search.json"), JSON.stringify(index), "utf-8")
    console.log(`  Search index → ${index.length} entries`)

    return index
}
