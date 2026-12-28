/**
 * Blog-Doc — index.js
 *
 * Route order (matters):
 *   1. /admin/*       → HTML admin GUI
 *   2. /admin/api/*   → JSON API
 *   3. /*             → Live theme routes (registered last)
 */

import { LiteNode } from "litenode"
import { existsSync } from "fs"
import { copyFile, mkdir } from "fs/promises"
import { createRequire } from "module"
import { dirname } from "path"

import { buildSearchIndex } from "./admin/functions/search.js"
import { registerPageRoutes } from "./admin/routes/pages-router.js"
import { registerPostRoutes } from "./admin/routes/posts-router.js"
import { registerImageRoutes } from "./admin/routes/images-router.js"
import { registerThemeRoutes } from "./admin/routes/themes-router.js"
import { registerMenuRoutes } from "./admin/routes/menus-router.js"
import { registerSettingsRoutes } from "./admin/routes/settings-router.js"
import { registerBuildRoutes } from "./admin/routes/build-router.js"
import { registerPreviewRoutes } from "./admin/routes/preview-router.js"
import { registerAdminUIRoutes } from "./admin/routes/admin-ui-routes.js"
import { registerThemeRoutes as registerLiveTheme } from "./admin/routes/theme-routes.js"
import { adminBarMiddleware } from "./admin/functions/admin-bar.js"
import { highlightMiddleware } from "./admin/functions/highlight.js"
import { adminGuard } from "./admin/functions/admin-guard.js"
import { staticGuard } from "./admin/functions/static-guard.js"
import { getHost, isLoopback } from "./admin/functions/server-host.js"
import { VERSION } from "./admin/functions/version.js"

// The minimum in package.json, checked again here: after a "git pull" without
// "npm install", an older LiteNode is still in node_modules.
const MIN_LITENODE = "4.10.0"
const { version: litenodeVersion } = createRequire(import.meta.url)("litenode/package.json")
if (litenodeVersion.localeCompare(MIN_LITENODE, "en", { numeric: true }) < 0) {
    console.error(`\n  Blog-Doc needs LiteNode ${MIN_LITENODE} or later, found ${litenodeVersion}. Run: npm install\n`)
    process.exit(1)
}

const app = new LiteNode("./", "./")
app.loadEnv()

// Root mode gives every project file a URL: only the public ones are served
app.use(staticGuard)

// Build search index before registering routes
buildSearchIndex().catch((err) => console.warn("  Search index build failed:", err.message))

// Every /admin and /admin/api route runs adminGuard first (localhost Host,
// same-origin writes, JSON API). app.use() cannot be used for this: in
// LiteNode 4.7.1 a route still runs after a use() middleware has responded.

// ── 1. Admin GUI ───────────────────────────────────────────────────────────
const adminUIRouter = new LiteNode("__NO_STATIC_DIR__")
registerAdminUIRoutes(adminUIRouter)
app.merge(adminUIRouter, adminGuard)

// ── 2. Admin API ───────────────────────────────────────────────────────────
const apiRouter = new LiteNode("__NO_STATIC_DIR__")
registerPageRoutes(apiRouter)
registerPostRoutes(apiRouter)
registerImageRoutes(apiRouter)
registerThemeRoutes(apiRouter)
registerMenuRoutes(apiRouter)
registerSettingsRoutes(apiRouter)
registerBuildRoutes(apiRouter)
registerPreviewRoutes(apiRouter)
app.nest("/admin/api", apiRouter, adminGuard)

// ── 3. Admin bar (dev only — never runs during static build) ───────────────
app.use(adminBarMiddleware)
app.use(highlightMiddleware)

// ── 4. Live theme routes (last) ────────────────────────────────────────────
registerLiveTheme(app)

// ── Misc ───────────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
    res.json({ status: "ok", app: "Blog-Doc", version: VERSION })
})

app.notFound(async (req, res) => {
    res.status(404).json({ error: "Not found", path: req.url })
})

app.onError(async (err, req, res) => {
    console.error(`[Blog-Doc error] ${req.method} ${req.url}`, err)
    res.status(500).json({ error: "Internal server error", message: err.message })
})

/**
 * Ensures that all required application configuration files exist.
 *
 * If a destination file is missing, it is created by copying the corresponding
 * default file. Any missing parent directories are created automatically.
 *
 * Existing files are never overwritten, allowing user modifications to persist.
 *
 * @returns {Promise<void>} Resolves when all default files have been verified.
 */
async function ensureDefaultsFiles() {
    // [default file, destination file]
    const pairs = [
        ["defaults/settings.defaults.json", "app/data/settings.json"],
        ["defaults/menus.defaults.json", "app/data/menus.json"],
        ["defaults/active-theme.defaults.json", "app/data/active-theme.json"],
        ["defaults/prettierignore.defaults.txt", ".prettierignore"],
        ["defaults/prettierrc.defaults.json", ".prettierrc"],
    ]

    for (const [src, dest] of pairs) {
        // Only create files that do not already exist.
        if (!existsSync(dest)) {
            // Ensure the destination directory exists before copying.
            await mkdir(dirname(dest), { recursive: true })

            // Copy the default file to its destination.
            await copyFile(src, dest)

            console.log(`Created ${dest} from defaults.`)
        }
    }
}

await ensureDefaultsFiles()

const port = app.getEnv("PORT", 3000)
// 127.0.0.1 by default: only this machine can connect. --host / HOST to change it.
const host = getHost(process.argv.slice(2), process.env)
app.startServer(port, host)

console.log(`\n  Site  →  http://localhost:${port}`)
console.log(`  Admin →  http://localhost:${port}/admin\n`)
if (!isLoopback(host)) {
    console.warn(`  Listening on ${host}: the live site is visible to your network.`)
    console.warn("  The admin stays available from this computer only.\n")
}
