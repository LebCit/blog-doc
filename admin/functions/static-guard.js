/**
 * admin/functions/static-guard.js
 *
 * Serves only the public files of the project.
 *
 * Blog-Doc runs LiteNode in root mode (new LiteNode("./", "./")), so every file
 * of the project has a URL: the assets, but also .env, .git/, app/data/ and
 * the drafts in app/content/. A request for a file that exists and is not
 * listed below gets a 404. Every other URL (pages, posts, admin) goes on to
 * the routes. Reading files from code and templates is not affected.
 *
 * Registration (index.js): app.use(staticGuard), before every other middleware.
 */

import { stat } from "fs/promises"

/** Paths relative to the project root, without a leading slash. */
const PUBLIC_FILES = [
    /^admin\/assets\//,
    /^app\/content\/images\//,
    /^app\/themes\/[^/]+\/assets\//,
    // A theme's screenshot, shown in the admin
    /^app\/themes\/[^/]+\/[^/]+\.(avif|webp|png|jpe?g|gif|svg)$/i,
]

/** LiteNode middleware. A response sent here stops the request (LiteNode >= 4.8.0). */
export async function staticGuard(req, res) {
    // LiteNode ignores the first character of the URL, whatever it is ("*.env" finds
    // /.env): do the same, so both always look at the same file.
    const file = req.url.split("?")[0].slice(1)
    if (!file || PUBLIC_FILES.some((pattern) => pattern.test(file))) return

    const info = await stat(file).catch(() => null)
    if (info?.isFile()) res.status(404).end("Not found")
}
