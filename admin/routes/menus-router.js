/**
 * routes/menus-router.js
 * GET  /admin/menus       → get all menus + active theme's supported locations
 * PUT  /admin/menus       → save all menus (full replacement)
 * PUT  /admin/menus/:name → save a single named menu
 * @param {import("litenode").LiteNode} router
 */

import { randomUUID } from "crypto"
import { getMenus, saveMenus, getActiveTheme, getTheme } from "../functions/data.js"

/**
 * Validates a menu items array.
 * Allows up to two levels of nesting: root items may have a `children` array,
 * and those children may themselves have a `children` array (depth 2 max).
 * Returns an error string on failure, or null if valid.
 *
 * @param {Array} items
 * @param {number} depth
 * @returns {string|null}
 */
function validateMenuItems(items, depth = 0) {
    if (!Array.isArray(items)) return "Menu items must be an array"
    if (depth > 2) return "Menu nesting exceeds the maximum depth of 2"
    for (const item of items) {
        if (typeof item !== "object" || Array.isArray(item)) return "Each menu item must be an object"
        if (item.children !== undefined) {
            const err = validateMenuItems(item.children, depth + 1)
            if (err) return err
        }
    }
    return null
}

/**
 * Returns a copy of a menu in which every item has a unique id.
 * The menu editor addresses items by id; a hand-written menus.json often has
 * none, and then every item rendered as data-id="undefined" and could not be
 * edited, moved or removed. The ids are saved with the next "Save Menus".
 *
 * @param {Array} items
 * @param {Set<string>} [seen] ids already used in this menu
 * @returns {Array}
 */
function withItemIds(items, seen = new Set()) {
    if (!Array.isArray(items)) return items
    return items.map((item) => {
        if (typeof item !== "object" || item === null || Array.isArray(item)) return item
        const { id, ...rest } = item
        const unique = typeof id === "string" && id && !seen.has(id) ? id : randomUUID()
        seen.add(unique)
        const copy = { id: unique, ...rest }
        if (Array.isArray(item.children)) copy.children = withItemIds(item.children, seen)
        return copy
    })
}

export function registerMenuRoutes(router) {
    router.get("/menus", async (req, res) => {
        try {
            const [stored, themeId] = await Promise.all([getMenus(), getActiveTheme()])
            const menus = Object.fromEntries(Object.entries(stored).map(([name, items]) => [name, withItemIds(items)]))
            const theme = await getTheme(themeId)
            res.json({ menus, supportedMenus: theme?.menus || [] })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    router.put("/menus", async (req, res) => {
        try {
            const data = req.body
            if (typeof data !== "object" || Array.isArray(data)) {
                return res.status(400).json({ error: "Body must be an object of menu arrays" })
            }
            for (const [name, items] of Object.entries(data)) {
                const err = validateMenuItems(items)
                if (err) return res.status(400).json({ error: `Menu "${name}": ${err}` })
            }
            await saveMenus(data)
            res.json({ menus: data, message: "Menus saved" })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })

    router.put("/menus/:name", async (req, res) => {
        try {
            const { name } = req.params
            const items = req.body
            const err = validateMenuItems(items)
            if (err) return res.status(400).json({ error: err })

            const menus = await getMenus()
            menus[name] = items
            await saveMenus(menus)
            res.json({ menu: name, items, message: `Menu "${name}" saved` })
        } catch (err) {
            res.status(500).json({ error: err.message })
        }
    })
}
