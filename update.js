#!/usr/bin/env node

/**
 * @file update.js
 *
 * Updates Blog-Doc to the latest version by pulling the newest code
 * from the repository and refreshing dependencies (only if they changed).
 *
 * Run this from your project root whenever a new version is released:
 *
 *   node update.js
 *   — or —
 *   npm run update
 *
 * Your content and data are never touched by this script.
 * The following are gitignored and therefore completely safe:
 *
 *   app/content/   ← your pages, posts and images
 *   app/data/      ← your settings, menus and active theme
 *   app/themes/    ← your installed themes (except the bundled default)
 */

import { spawnSync } from "child_process"
import { readFileSync, writeFileSync, existsSync } from "fs"
import readline from "node:readline/promises"

const IS_WINDOWS = process.platform === "win32"
const RELEASES_URL = "https://github.com/LebCit/blog-doc/releases"

/**
 * Runs a git command and returns its trimmed stdout.
 * Throws with the command's stderr on failure.
 *
 * @param {string[]} args - Arguments passed to git.
 * @param {object} [options] - Extra spawnSync options.
 * @returns {string} Trimmed stdout.
 */
function git(args, options = {}) {
    const result = spawnSync("git", args, { encoding: "utf-8", ...options })

    if (result.error) {
        throw new Error(result.error.message)
    }
    if (result.status !== 0) {
        throw new Error(result.stderr?.trim() || `git ${args.join(" ")} failed`)
    }
    return (result.stdout || "").trim()
}

/**
 * Checks the Node.js version and exits if the version is less than 18.
 */
function checkNodeVersion() {
    const currentVersion = process.versions.node
    const majorVersion = parseInt(currentVersion.split(".")[0], 10)

    if (majorVersion < 18) {
        console.error(`Node.js v${currentVersion} is not supported. Please upgrade to Node.js v18 or higher.`)
        process.exit(1)
    }
}

/**
 * Verifies the current directory is a Blog-Doc project root, to avoid
 * running git operations in the wrong place.
 *
 * @returns {{ name: string, version: string }} The parsed package.json.
 */
function checkInsideProject() {
    if (!existsSync("package.json") || !existsSync(".git")) {
        console.error("\n  This doesn't look like a Blog-Doc project root.")
        console.error("  Run this command from the folder created by create-blog-doc.\n")
        process.exit(1)
    }

    const pkg = JSON.parse(readFileSync("package.json", "utf-8"))

    if (pkg.name !== "blog-doc") {
        console.error("\n  This doesn't look like a Blog-Doc project root.")
        console.error(`  Expected package.json name "blog-doc", found "${pkg.name}".\n`)
        process.exit(1)
    }

    return pkg
}

/**
 * Resolves the configured upstream branch (e.g. "origin/main") for HEAD.
 * Does not guess a branch name if none is configured.
 *
 * @returns {string} The upstream ref.
 */
function getUpstream() {
    try {
        return git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])
    } catch {
        console.error("\n  No upstream branch is configured for this repository.")
        console.error("  Run: git branch --set-upstream-to=origin/<branch-name>\n")
        process.exit(1)
    }
}

const PACKAGE_FILES = ["package.json", "package-lock.json"]
const DEPENDENCY_GROUPS = ["dependencies", "devDependencies", "optionalDependencies"]

/**
 * Finds the packages the user installed in the project, such as Prettier.
 * `npm install <package>` writes them in package.json and package-lock.json,
 * which a release changes too: without care, git refuses to update.
 *
 * @returns {Record<string, Record<string, string>> | null} The added packages by
 *   group (empty when there are none), or null when package.json has other
 *   changes, which only the user can sort out.
 */
function getExtraPackages() {
    const original = JSON.parse(git(["show", "HEAD:package.json"]))
    const current = JSON.parse(readFileSync("package.json", "utf-8"))
    const extras = {}

    for (const group of DEPENDENCY_GROUPS) {
        for (const [name, range] of Object.entries(current[group] ?? {})) {
            if (original[group]?.[name]) continue
            extras[group] = { ...extras[group], [name]: range }
            delete current[group][name]
        }
        if (!original[group] && current[group] && !Object.keys(current[group]).length) delete current[group]
    }

    // Whatever the order of the fields, which npm can change
    const sorted = (value) =>
        value && typeof value === "object" && !Array.isArray(value)
            ? Object.fromEntries(
                  Object.keys(value)
                      .sort()
                      .map((key) => [key, sorted(value[key])]),
              )
            : value
    return JSON.stringify(sorted(current)) === JSON.stringify(sorted(original)) ? extras : null
}

/**
 * Adds packages to package.json, keeping its indentation. A package that
 * Blog-Doc now has itself is left as Blog-Doc wants it.
 *
 * @param {Record<string, Record<string, string>>} extras - From getExtraPackages().
 */
function addExtraPackages(extras) {
    const text = readFileSync("package.json", "utf-8")
    const pkg = JSON.parse(text)

    for (const [group, packages] of Object.entries(extras)) {
        for (const [name, range] of Object.entries(packages)) {
            if (DEPENDENCY_GROUPS.some((other) => pkg[other]?.[name])) continue
            pkg[group] = { ...pkg[group], [name]: range }
        }
    }
    writeFileSync("package.json", JSON.stringify(pkg, null, text.match(/^[ \t]+/m)?.[0] ?? 4) + "\n")
}

/**
 * Warns about uncommitted changes to tracked files and asks for confirmation
 * before continuing. Aborts automatically in non-interactive environments,
 * since silently pulling over local changes is not a safe default.
 *
 * @param {string[]} [handled] - Changed files that this script takes care of.
 */
async function guardUncommittedChanges(handled = []) {
    const changedCount = git(["status", "--porcelain"])
        .split("\n")
        .filter((line) => line && !handled.includes(line.trim().replace(/^\S+\s+/, ""))).length

    if (changedCount === 0) {
        return
    }

    console.warn(
        `\n  You have ${changedCount} uncommitted change(s) to tracked file(s). Updating may cause conflicts.\n`,
    )

    if (!process.stdin.isTTY) {
        console.error("  Aborting: run this interactively, or commit/stash your changes first.\n")
        process.exit(1)
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    let answer
    try {
        answer = await rl.question("  Continue anyway? (y/N) ")
    } finally {
        rl.close()
    }

    if (answer.trim().toLowerCase() !== "y") {
        console.log("\n  Update cancelled.\n")
        process.exit(0)
    }
}

async function main() {
    checkNodeVersion()
    const pkg = checkInsideProject()
    const upstream = getUpstream()

    const extras = getExtraPackages()

    await guardUncommittedChanges(extras ? PACKAGE_FILES : [])

    console.log("\n  Updating Blog-Doc...\n")
    console.log("  › Fetching latest changes...")

    try {
        git(["fetch"], { stdio: "inherit" })
    } catch (error) {
        console.error("\n  Could not fetch from the remote repository.")
        console.error("  Possible causes: no internet connection, or the remote is unreachable.")
        console.error(`  ${error.message}\n`)
        process.exit(1)
    }

    const behindCount = parseInt(git(["rev-list", "HEAD..." + upstream, "--count"]), 10)

    if (behindCount === 0) {
        console.log(`\n  Already up to date (v${pkg.version}).\n`)
        return
    }

    let latestVersion = "unknown"
    try {
        const remotePkgRaw = git(["show", `${upstream}:package.json`])
        latestVersion = JSON.parse(remotePkgRaw).version
    } catch {
        // Non-fatal — version display is a nicety, not a requirement.
    }

    console.log(`\n  Current version: v${pkg.version}`)
    console.log(`  Latest version:  v${latestVersion}\n`)

    const oldHead = git(["rev-parse", "HEAD"])

    // The package files go back to Blog-Doc's version during the merge
    const packageFiles = extras ? PACKAGE_FILES.filter((file) => existsSync(file)) : []
    const savedFiles = packageFiles.map((file) => [file, readFileSync(file)])
    const restorePackageFiles = () => savedFiles.forEach(([file, content]) => writeFileSync(file, content))

    console.log("  › Applying update...")
    try {
        if (packageFiles.length) git(["checkout", "HEAD", "--", ...packageFiles])
        git(["merge", "--ff-only", upstream], { stdio: "inherit" })
    } catch (error) {
        restorePackageFiles()
        console.error("\n  Could not apply the update (fast-forward failed).")
        console.error("  This usually means a tracked file was modified locally outside of git.")
        console.error("  Run 'git status' to inspect the conflict, or 'git log' to compare history.")
        console.error(`  ${error.message}\n`)
        process.exit(1)
    }

    const newHead = git(["rev-parse", "HEAD"])
    const changedFiles = git(["diff", "--name-only", oldHead, newHead]).split("\n").filter(Boolean)
    const depsChanged = changedFiles.includes("package.json") || changedFiles.includes("package-lock.json")

    if (depsChanged) {
        const names = Object.values(extras ?? {}).flatMap(Object.keys)
        if (names.length) {
            console.log(`\n  › Keeping the packages you installed: ${names.join(", ")}`)
            addExtraPackages(extras)
        }
        console.log("\n  › Installing dependencies...\n")
        const installResult = spawnSync("npm", ["install"], { stdio: "inherit", shell: IS_WINDOWS })

        if (installResult.status !== 0) {
            console.error("\n  Update applied, but dependency installation failed.")
            console.error("  Run 'npm install' manually to finish.\n")
            process.exit(1)
        }
    } else {
        restorePackageFiles()
        console.log("\n  › Dependencies unchanged, skipping install.")
    }

    console.log(`\n  Blog-Doc updated to v${latestVersion}.`)
    console.log("  Your content and data are untouched.")
    console.log(`\n  See what's new: ${RELEASES_URL}`)
    console.log("  Start the app:  npm start\n")
}

main().catch((error) => {
    console.error("\n  Update failed:", error.message, "\n")
    process.exit(1)
})
