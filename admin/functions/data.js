/**
 * data.js
 * Pure helper functions for reading and writing Blog-Doc data.
 * No HTTP, no routes — just the file system.
 */

import { readFile, writeFile, unlink, readdir, stat, mkdir } from "fs/promises"
import { existsSync } from "fs"
import { join } from "path"

// ── PATHS ──────────────────────────────────────────────────────────────────

export const PATHS = {
    settings: "app/data/settings.json",
    menus: "app/data/menus.json",
    activeTheme: "app/data/active-theme.json",
    pages: "app/content/pages",
    posts: "app/content/posts",
    images: "app/content/images",
    themes: "app/themes",
    data: "app/data",
    site: "_site",
}

// ── JSON CONFIG HELPERS ────────────────────────────────────────────────────

/**
 * Read and parse a JSON file.
 * @param {string} filePath
 * @returns {Promise<object>}
 */
export async function readJSON(filePath) {
    const raw = await readFile(filePath, "utf-8")
    return JSON.parse(raw)
}

/**
 * Serialize and write a JSON file (pretty-printed).
 * @param {string} filePath
 * @param {object} data
 */
export async function writeJSON(filePath, data) {
    await writeFile(filePath, JSON.stringify(data, null, 4), "utf-8")
}

// ── SETTINGS ──────────────────────────────────────────────────────────────

export async function getSettings() {
    return readJSON(PATHS.settings)
}

export async function saveSettings(data) {
    const current = await getSettings()
    await writeJSON(PATHS.settings, { ...current, ...data })
}

// ── MENUS ─────────────────────────────────────────────────────────────────

export async function getMenus() {
    return readJSON(PATHS.menus)
}

export async function saveMenus(data) {
    await writeJSON(PATHS.menus, data)
}

// ── ACTIVE THEME ──────────────────────────────────────────────────────────

export async function getActiveTheme() {
    const data = await readJSON(PATHS.activeTheme)
    return data.theme
}

export async function setActiveTheme(themeId) {
    await writeJSON(PATHS.activeTheme, { theme: themeId })
}

// ── THEMES ────────────────────────────────────────────────────────────────

/**
 * List all installed themes by reading each theme's theme.json manifest.
 * @returns {Promise<Array>}
 */
export async function listThemes() {
    const entries = await readdir(PATHS.themes, { withFileTypes: true })
    const themes = []

    for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const manifestPath = join(PATHS.themes, entry.name, "theme.json")
        if (!existsSync(manifestPath)) continue

        const manifest = await readJSON(manifestPath)
        themes.push({ ...manifest, id: entry.name, themePath: `/${PATHS.themes}/${entry.name}` })
    }

    return themes
}

/**
 * Read a single theme manifest by folder id.
 * @param {string} themeId
 * @returns {Promise<object>}
 */
export async function getTheme(themeId) {
    const manifestPath = join(PATHS.themes, themeId, "theme.json")
    if (!existsSync(manifestPath)) return null
    return readJSON(manifestPath)
}

// ── SLUG HELPERS ──────────────────────────────────────────────────────────

/**
 * Convert a title string into a URL-safe slug.
 * "My Open Source Projects" → "my-open-source-projects"
 * @param {string} title
 * @returns {string}
 */
export function slugify(title) {
    return title
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, "") // strip special chars
        .replace(/[\s_]+/g, "-") // spaces/underscores → hyphens
        .replace(/^-+|-+$/g, "") // trim leading/trailing hyphens
}

/**
 * Check whether a slug is already taken in a content directory.
 * Optionally pass currentSlug to exclude the file being edited.
 * @param {"pages"|"posts"} type
 * @param {string} slug
 * @param {string|null} currentSlug
 * @returns {Promise<boolean>}
 */
export async function slugExists(type, slug, currentSlug = null) {
    if (slug === currentSlug) return false
    return existsSync(join(PATHS[type], `${slug}.md`))
}

// ── CONTENT: PAGES ────────────────────────────────────────────────────────

/**
 * Read the raw text of a page file.
 * @param {string} slug
 * @returns {Promise<string>}
 */
export async function readPageFile(slug) {
    return readFile(join(PATHS.pages, `${slug}.md`), "utf-8")
}

/**
 * Write (create or overwrite) a page file.
 * @param {string} slug
 * @param {string} rawContent  Full file content including frontmatter
 */
export async function writePageFile(slug, rawContent) {
    await writeFile(join(PATHS.pages, `${slug}.md`), rawContent, "utf-8")
}

/**
 * Delete a page file.
 * @param {string} slug
 */
export async function deletePageFile(slug) {
    await unlink(join(PATHS.pages, `${slug}.md`))
}

// ── CONTENT: POSTS ────────────────────────────────────────────────────────

export async function readPostFile(slug) {
    return readFile(join(PATHS.posts, `${slug}.md`), "utf-8")
}

export async function writePostFile(slug, rawContent) {
    await writeFile(join(PATHS.posts, `${slug}.md`), rawContent, "utf-8")
}

export async function deletePostFile(slug) {
    await unlink(join(PATHS.posts, `${slug}.md`))
}

// ── CONTENT: IMAGES ───────────────────────────────────────────────────────

/**
 * List all uploaded images with basic file stats.
 * @returns {Promise<Array<{name: string, size: number, mtime: Date}>>}
 */
export async function listImages() {
    const allowed = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".avif"])
    const entries = await readdir(PATHS.images, { withFileTypes: true })
    const images = []

    for (const entry of entries) {
        if (!entry.isFile()) continue
        const ext = entry.name.slice(entry.name.lastIndexOf(".")).toLowerCase()
        if (!allowed.has(ext)) continue

        const fileStat = await stat(join(PATHS.images, entry.name))
        images.push({
            name: entry.name,
            url: `/${PATHS.images}/${entry.name}`,
            size: fileStat.size,
            mtime: fileStat.mtime,
        })
    }

    return images.sort((a, b) => b.mtime - a.mtime)
}

/**
 * Delete an image file.
 * @param {string} filename
 */
export async function deleteImage(filename) {
    await unlink(join(PATHS.images, filename))
}

// ── SITE OUTPUT ───────────────────────────────────────────────────────────

/**
 * Ensure a directory exists, creating it recursively if needed.
 * @param {string} dirPath
 */
export async function ensureDir(dirPath) {
    await mkdir(dirPath, { recursive: true })
}

// ── RAW MARKDOWN PARSING ──────────────────────────────────────────────────

/**
 * Parse frontmatter and raw body from a Markdown file string.
 * Returns frontmatter as a plain object (simple key: value YAML only)
 * and body as untouched raw Markdown string.
 *
 * We do our own minimal YAML parse here because:
 * - LiteNode's parser converts headings in content — unusable for the editor
 * - We don't want a YAML dependency
 * - Our frontmatter is simple: strings, numbers, booleans, arrays of strings
 *
 * @param {string} raw  Full file content including frontmatter
 * @returns {{ frontmatter: object, body: string }}
 */
export function parseRawMarkdown(raw) {
    const lines = raw.split("\n")

    // Must start with ---
    if (lines[0].trim() !== "---") {
        return { frontmatter: {}, body: raw }
    }

    // Find closing ---
    let closingIndex = -1
    for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === "---") {
            closingIndex = i
            break
        }
    }

    if (closingIndex === -1) {
        return { frontmatter: {}, body: raw }
    }

    const yamlLines = lines.slice(1, closingIndex)
    const body = lines
        .slice(closingIndex + 1)
        .join("\n")
        .trim()
    const frontmatter = {}

    for (const line of yamlLines) {
        const colonIdx = line.indexOf(":")
        if (colonIdx === -1) continue

        const key = line.slice(0, colonIdx).trim()
        const value = line.slice(colonIdx + 1).trim()

        if (!key) continue

        // Array: value starts with \n (multi-line) → handled below
        // Inline array: [a, b]
        if (value.startsWith("[") && value.endsWith("]")) {
            frontmatter[key] = value
                .slice(1, -1)
                .split(",")
                .map((v) => v.trim().replace(/^["']|["']$/g, ""))
                .filter(Boolean)
            continue
        }

        // Boolean
        if (value === "true") {
            frontmatter[key] = true
            continue
        }
        if (value === "false") {
            frontmatter[key] = false
            continue
        }

        // Number
        if (value !== "" && !isNaN(Number(value))) {
            frontmatter[key] = Number(value)
            continue
        }

        // String — strip surrounding quotes
        frontmatter[key] = value.replace(/^["']|["']$/g, "")
    }

    // Second pass: collect YAML block arrays (lines starting with "  - ")
    let currentKey = null
    for (const line of yamlLines) {
        if (line.match(/^\s{2}-\s+/)) {
            // This is an array item under currentKey
            if (currentKey) {
                const val = line
                    .replace(/^\s{2}-\s+/, "")
                    .trim()
                    .replace(/^["']|["']$/g, "")
                if (!Array.isArray(frontmatter[currentKey])) {
                    frontmatter[currentKey] = []
                }
                frontmatter[currentKey].push(val)
            }
        } else {
            const colonIdx = line.indexOf(":")
            if (colonIdx !== -1) {
                const key = line.slice(0, colonIdx).trim()
                const value = line.slice(colonIdx + 1).trim()
                // If value is empty, this key expects a block below
                if (value === "" && key) {
                    currentKey = key
                    frontmatter[key] = []
                } else {
                    currentKey = null
                }
            }
        }
    }

    return { frontmatter, body }
}
