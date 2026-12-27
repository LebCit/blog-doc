/**
 * admin/functions/version.js
 * Blog-Doc's version, read from package.json: the only place it is written.
 * Shown by /health, the admin footer and the admin sidebar.
 *
 * Read once at start: after an update, the running server still shows the
 * version it runs.
 */

import { readFileSync } from "fs"

export const { version: VERSION } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf-8"))
