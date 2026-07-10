#!/usr/bin/env node
/**
 * scripts/build-cli.js
 * Terminal entry point for the static site build.
 * Runs the exact same build() function the GUI's POST /admin/build route
 * calls, so behavior is identical regardless of trigger source.
 *
 * Usage: npm run build
 */

import { build } from "../admin/functions/build.js"

console.log("[Blog-Doc] Build started...")

const result = await build()

console.log(`[Blog-Doc] Build complete: ${result.message}`)

if (result.errors.length > 0) {
    console.warn(`[Blog-Doc] Build finished with ${result.errors.length} error(s):`)
    for (const error of result.errors) {
        console.warn(`  - ${error}`)
    }
}

// Non-zero exit code on failure so CI/terminal usage can detect it
process.exit(result.success ? 0 : 1)
