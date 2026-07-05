/**
 * frontmatter.js
 * Utilities for building and parsing Markdown frontmatter.
 *
 * LiteNode's parseMarkdownFile handles parsing on read.
 * These helpers handle serialization on write — turning a data object
 * back into a valid YAML frontmatter block + Markdown body.
 */

// ── SERIALIZE ──────────────────────────────────────────────────────────────

/**
 * Serialize a value to a YAML-compatible string for frontmatter.
 * Handles strings, booleans, numbers, arrays, and dates.
 * @param {*} value
 * @returns {string}
 */
function serializeValue(value) {
    if (value === null || value === undefined) return '""'
    if (typeof value === "boolean") return value ? "true" : "false"
    if (typeof value === "number") return String(value)
    if (value instanceof Date) return value.toISOString().slice(0, 10)

    if (Array.isArray(value)) {
        if (value.length === 0) return "[]"
        const items = value.map((v) => `  - ${JSON.stringify(String(v))}`).join("\n")
        return `\n${items}`
    }

    // String: quote if it contains special YAML chars or is empty
    const str = String(value)
    if (
        str === "" ||
        str.includes(":") ||
        str.includes("#") ||
        str.includes('"') ||
        str.startsWith("-") ||
        str.startsWith("*")
    ) {
        return JSON.stringify(str)
    }
    return str
}

/**
 * Build a complete Markdown file string from frontmatter fields + body.
 *
 * @param {object} fields   Frontmatter key/value pairs
 * @param {string} body     The Markdown body (no frontmatter)
 * @returns {string}        Complete file content ready to write to disk
 *
 * @example
 * buildMarkdownFile(
 *   { title: "Hello", date: "2025-01-01", tags: ["js", "node"], status: "draft" },
 *   "# Hello\n\nWelcome to my post."
 * )
 * // →
 * // ---
 * // title: "Hello"
 * // date: 2025-01-01
 * // tags:
 * //   - "js"
 * //   - "node"
 * // status: "draft"
 * // ---
 * //
 * // # Hello
 * //
 * // Welcome to my post.
 */
export function buildMarkdownFile(fields, body) {
    const lines = ["---"]

    for (const [key, value] of Object.entries(fields)) {
        // Skip undefined/null values — don't pollute frontmatter with empty keys
        if (value === undefined || value === null) continue
        // Skip empty strings and empty arrays
        if (value === "" || (Array.isArray(value) && value.length === 0)) continue

        lines.push(`${key}: ${serializeValue(value)}`)
    }

    lines.push("---")

    // Ensure a blank line between frontmatter and body
    const trimmedBody = body ? body.trim() : ""
    return lines.join("\n") + "\n\n" + trimmedBody + "\n"
}

// ── FRONTMATTER FIELD DEFINITIONS ─────────────────────────────────────────

/**
 * The complete set of frontmatter fields for a PAGE.
 * Used to extract and validate fields from an incoming API request body.
 *
 * @param {object} data   Raw request body
 * @returns {object}      Clean frontmatter fields
 */
export function pageFields(data) {
    const isRoot = data.root === true || data.root === "true"
    return {
        title: String(data.title || "").trim(),
        description: String(data.description || "").trim(),
        slug: String(data.slug || "").trim(),
        // parent: slug of the parent page. Cleared when root is true —
        // root pages live at /:slug and cannot be part of a hierarchy.
        parent: !isRoot && data.parent ? String(data.parent).trim() : undefined,
        order: data.order !== undefined ? Number(data.order) : undefined,
        featured_image: data.featured_image ? String(data.featured_image).trim() : undefined,
        root: isRoot ? true : undefined,
        status: ["draft", "published"].includes(data.status) ? data.status : "draft",
    }
}

/**
 * The complete set of frontmatter fields for a POST.
 * @param {object} data   Raw request body
 * @returns {object}      Clean frontmatter fields
 */
export function postFields(data) {
    // Normalize tags: accept a comma-separated string or an array
    let tags = []
    if (Array.isArray(data.tags)) {
        tags = data.tags.map((t) => String(t).trim()).filter(Boolean)
    } else if (typeof data.tags === "string" && data.tags.trim()) {
        tags = data.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
    }

    // Normalize related_posts: accept a comma-separated string or an array of slugs.
    // Order is preserved — it reflects the author's editorial intent.
    let related_posts = []
    if (Array.isArray(data.related_posts)) {
        related_posts = data.related_posts.map((s) => String(s).trim()).filter(Boolean)
    } else if (typeof data.related_posts === "string" && data.related_posts.trim()) {
        related_posts = data.related_posts
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
    }
    // Enforce maximum of 4 related posts
    related_posts = related_posts.slice(0, 4)

    return {
        title: String(data.title || "").trim(),
        subtitle: String(data.subtitle || "").trim(),
        description: String(data.description || "").trim(),
        slug: String(data.slug || "").trim(),
        date: data.date ? String(data.date).trim() : todayISO(),
        category: data.category ? String(data.category).trim() : undefined,
        tags: tags.length ? tags : undefined,
        featured_image: data.featured_image ? String(data.featured_image).trim() : undefined,
        related_posts: related_posts.length ? related_posts : undefined,
        status: ["draft", "published"].includes(data.status) ? data.status : "draft",
        author: String(data.author || "").trim(),
    }
}

// ── HELPERS ────────────────────────────────────────────────────────────────

/**
 * Today's date as YYYY-MM-DD.
 * @returns {string}
 */
export function todayISO() {
    return new Date().toISOString().slice(0, 10)
}
