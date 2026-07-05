/**
 * search.js
 * Builds app/data/search.json from all published pages and posts.
 * Called at server start and on every build.
 */

import { writeFile, readdir } from "fs/promises"
import { existsSync } from "fs"
import { join } from "path"
import { PATHS, getSettings, parseRawMarkdown, readPageFile, readPostFile } from "./data.js"

function markdownToText(md) {
    return md
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`[^`]+`/g, " ")
        .replace(/!\[.*?\]\(.*?\)/g, " ")
        .replace(/\[([^\]]+)\]\(.*?\)/g, "$1")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/[*_]{1,3}([^*_]+)[*_]{1,3}/g, "$1")
        .replace(/^\s*[-*+>]\s+/gm, "")
        .replace(/^\s*\d+\.\s+/gm, "")
        .replace(/\s+/g, " ")
        .trim()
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
 * The caller is responsible for prepending the site base URL and appending a
 * trailing slash.
 *
 * @param {string} slug - The slug of the page to resolve.
 * @param {Map<string, {slug: string, frontmatter: object}>} pageMap - All published pages keyed by slug.
 * @returns {string} The joined path segments, e.g. "about/team/leadership".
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

    return parts.join("/")
}

export async function buildSearchIndex() {
    const [settings, pages, posts] = await Promise.all([getSettings(), loadPublished("pages"), loadPublished("posts")])

    const base = settings.url.replace(/\/$/, "")
    const index = []
    const pageMap = new Map(pages.map((page) => [page.slug, page]))

    for (const { slug, frontmatter, body } of pages) {
        index.push({
            type: "page",
            title: frontmatter.title || slug,
            description: frontmatter.description || "",
            url: `${base}/${getPagePath(slug, pageMap)}`,
            body: markdownToText(body).slice(0, 300),
        })
    }

    for (const { slug, frontmatter, body } of posts) {
        index.push({
            type: "post",
            title: frontmatter.title || slug,
            subtitle: frontmatter.subtitle || "",
            description: frontmatter.description || "",
            url: `${base}/blog/${slug}/`,
            date: frontmatter.date || "",
            category: frontmatter.category || "",
            tags: frontmatter.tags || [],
            body: markdownToText(body).slice(0, 300),
        })
    }

    await writeFile(join(PATHS.data, "search.json"), JSON.stringify(index, null, 2), "utf-8")
    console.log(`  Search index → ${index.length} entries`)

    return index
}
