/**
 * admin/functions/admin-guard.js
 *
 * Blocks requests to /admin and /admin/api that do not come from the admin itself.
 *
 *   0. The connection must come from this machine (loopback socket address).
 *      Blog-Doc has no login yet, so even when the live site is shown to the
 *      network (--host 0.0.0.0), nobody else may use the admin.
 *   1. Host must be a loopback name (localhost, 127.0.0.1, [::1]). A web page that
 *      re-points its own domain at 127.0.0.1 (DNS rebinding) sends its own domain
 *      as Host, so it is rejected, for reads as well as writes.
 *   2. Writes (POST, PUT, PATCH, DELETE) must be same-origin: Sec-Fetch-Site, when
 *      present, must be "same-origin" or "none", and Origin (or Referer), when
 *      present, must be this server. Browsers always send one of them on a
 *      cross-site write; command-line clients send neither and are allowed.
 *   3. API writes must be JSON, except the two upload routes, which take
 *      multipart/form-data. Cross-site forms can only send form encodings or
 *      text/plain, so they are refused even by a browser that sends no Origin.
 *
 * Registration (index.js): passed as a route middleware to app.nest() and
 * app.merge(), so a rejected request never reaches the route handler.
 */

import { isLoopback } from "./server-host.js"

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"])
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
const SAME_ORIGIN_FETCH_SITES = new Set(["same-origin", "none"])
const MULTIPART_ROUTES = new Set(["/admin/api/images", "/admin/api/themes/install"])

/** @returns {URL|null} */
function parseUrl(value) {
    try {
        return new URL(value)
    } catch {
        return null
    }
}

/**
 * Decide whether an admin request is allowed.
 * @param {{ method: string, url: string, headers: Record<string, string|undefined>, socket?: { remoteAddress?: string } }} req
 * @returns {{ status: number, error: string } | null} null when allowed
 */
export function checkAdminRequest(req) {
    if (!isLoopback(req.socket?.remoteAddress)) {
        return { status: 403, error: "The admin is only available from the computer Blog-Doc runs on" }
    }

    const host = req.headers.host
    const hostUrl = host ? parseUrl(`http://${host}`) : null
    if (!hostUrl || !LOOPBACK_HOSTNAMES.has(hostUrl.hostname)) {
        return { status: 403, error: `Admin is only available on localhost (Host: ${host || "none"})` }
    }

    if (SAFE_METHODS.has(req.method)) return null

    const fetchSite = req.headers["sec-fetch-site"]
    if (fetchSite && !SAME_ORIGIN_FETCH_SITES.has(fetchSite)) {
        return { status: 403, error: `Cross-site request refused (Sec-Fetch-Site: ${fetchSite})` }
    }

    const source = req.headers.origin ?? req.headers.referer
    if (source !== undefined) {
        const sourceUrl = parseUrl(source)
        if (!sourceUrl || !["http:", "https:"].includes(sourceUrl.protocol) || sourceUrl.host !== hostUrl.host) {
            return { status: 403, error: `Cross-origin request refused (from ${source})` }
        }
    }

    const path = req.url.split("?")[0]
    if (path.startsWith("/admin/api/")) {
        const type = (req.headers["content-type"] || "").split(";")[0].trim().toLowerCase()
        const allowed =
            type === "application/json" || (type === "multipart/form-data" && req.method === "POST" && MULTIPART_ROUTES.has(path))
        if (!allowed) {
            return { status: 415, error: `Unsupported content type for ${req.method} ${path}: ${type || "none"}` }
        }
    }

    return null
}

/**
 * LiteNode route middleware. Ends the response when the request is refused,
 * which stops LiteNode from running the route handler.
 */
export async function adminGuard(req, res) {
    const refusal = checkAdminRequest(req)
    if (!refusal) return
    console.warn(`[Blog-Doc] Refused ${req.method} ${req.url}: ${refusal.error}`)
    res.status(refusal.status).json({ error: refusal.error })
}
