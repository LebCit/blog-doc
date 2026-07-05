import { api, toast, confirm } from "./admin.js"

/**
 * Menu item.
 *
 * @typedef {Object} MenuItem
 * @property {string} id
 * @property {string} label
 * @property {string} url
 * @property {MenuItem[]} [children]  — depth-1 children; each may have their own children (depth-2 max)
 */

/**
 * Menu collection keyed by menu name.
 *
 * @typedef {Object.<string, MenuItem[]>} MenusData
 */

/**
 * Application state.
 *
 * menusData shape (example with nesting):
 * {
 *   primary: [
 *     { id, label: "Home", url: "/" },
 *     { id, label: "About", url: "/about", children: [
 *         { id, label: "Team", url: "/about/team", children: [
 *             { id, label: "Alice", url: "/about/team/alice" }
 *         ]}
 *     ]}
 *   ]
 * }
 */

/** @type {MenusData} */
let menusData = {}

/** @type {string[]} */
let supportedMenus = []

/* -------------------------------------------------------------------------- */
/* ID Utilities                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Creates a unique menu item id.
 *
 * Falls back for older browsers.
 *
 * @returns {string}
 */
function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID()
    }
    return Date.now().toString(36) + Math.random().toString(36).slice(2)
}

/* -------------------------------------------------------------------------- */
/* Escaping                                                                    */
/* -------------------------------------------------------------------------- */

function escapeHtml(value) {
    const div = document.createElement("div")
    div.textContent = value
    return div.innerHTML
}

/* -------------------------------------------------------------------------- */
/* Flat list representation                                                    */
/*                                                                             */
/* The internal tree (MenuItem[]) is flattened into an ordered array of       */
/* { item, depth, parentId, index, parentArray } "rows" for rendering and    */
/* manipulation. This keeps the UI simple (one flat <ul>) while the data      */
/* remains a proper tree.                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Flatten a menu tree into an ordered array of row descriptors.
 *
 * @param {MenuItem[]} items           Root items
 * @param {number}     depth           Current depth (0, 1, 2)
 * @param {string|null} parentId       Parent item id (null for root)
 * @param {MenuItem[]} parentArray     The array the item lives in
 * @returns {Array<{item, depth, parentId, index, parentArray}>}
 */
function flattenTree(items, depth = 0, parentId = null, parentArray = null) {
    const rows = []
    const arr = parentArray ?? items
    for (let i = 0; i < items.length; i++) {
        const item = items[i]
        rows.push({ item, depth, parentId, index: i, parentArray: arr })
        if (item.children && item.children.length > 0) {
            rows.push(...flattenTree(item.children, depth + 1, item.id, item.children))
        }
    }
    return rows
}

/* -------------------------------------------------------------------------- */
/* Tree Manipulation                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Find an item and its containing array anywhere in the tree.
 * Returns { item, array, index } or null.
 *
 * @param {MenuItem[]} items
 * @param {string} id
 * @returns {{item: MenuItem, array: MenuItem[], index: number}|null}
 */
function findInTree(items, id) {
    for (let i = 0; i < items.length; i++) {
        if (items[i].id === id) return { item: items[i], array: items, index: i }
        if (items[i].children) {
            const found = findInTree(items[i].children, id)
            if (found) return found
        }
    }
    return null
}

/**
 * Get the depth of an item in the tree (0 = root).
 *
 * @param {MenuItem[]} items
 * @param {string} id
 * @param {number} depth
 * @returns {number}
 */
function getDepth(items, id, depth = 0) {
    for (const item of items) {
        if (item.id === id) return depth
        if (item.children) {
            const d = getDepth(item.children, id, depth + 1)
            if (d !== -1) return d
        }
    }
    return -1
}

/**
 * Find the parent item of the given id.
 * Returns the parent MenuItem or null if root.
 *
 * @param {MenuItem[]} items
 * @param {string} id
 * @param {MenuItem|null} parent
 * @returns {MenuItem|null}
 */
function findParent(items, id, parent = null) {
    for (const item of items) {
        if (item.id === id) return parent
        if (item.children) {
            const p = findParent(item.children, id, item)
            if (p !== undefined) return p
        }
    }
    return undefined
}

/**
 * Get the item that immediately precedes the given item in a flattened view
 * at the same depth level in the same parent array.
 * Returns the sibling above (same parent, previous index), or null.
 *
 * @param {MenuItem[]} rootItems
 * @param {string} id
 * @returns {MenuItem|null}
 */
function getPrevSibling(rootItems, id) {
    const rows = flattenTree(rootItems)
    const rowIdx = rows.findIndex((r) => r.item.id === id)
    if (rowIdx <= 0) return null
    const row = rows[rowIdx]
    // Walk backwards to find a row at the same depth with the same parentId
    for (let i = rowIdx - 1; i >= 0; i--) {
        if (rows[i].depth === row.depth && rows[i].parentId === row.parentId) {
            return rows[i].item
        }
    }
    return null
}

/* -------------------------------------------------------------------------- */
/* Indent / Outdent                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Indent: make the item a child of its nearest previous sibling at the same depth.
 * Rules:
 *   - The item must have a previous sibling (can't indent the first child).
 *   - The previous sibling must be at depth < 2 (can't nest beyond depth 2).
 *   - If the item itself has children and we're indenting it, those children
 *     travel with it (they are already its children, depth increases by 1).
 *     We only allow indent if the resulting max depth would not exceed 2.
 *
 * @param {MenuItem[]} rootItems
 * @param {string} id
 * @returns {MenuItem[]} new root array (mutated copy)
 */
function indentItem(rootItems, id) {
    const items = deepClone(rootItems)
    const prevSibling = getPrevSibling(items, id)
    if (!prevSibling) return items

    const currentDepth = getDepth(items, id)
    // Can't indent if already at depth 2, or if prev sibling is at depth 2
    if (currentDepth >= 2) return items
    // The resulting depth of this item would be prevSibling's depth + 1
    const prevDepth = getDepth(items, prevSibling.id)
    if (prevDepth >= 2) return items

    // Check that no descendant would exceed depth 2 after the move
    const maxChildDepth = getMaxDescendantDepth(items, id)
    if (prevDepth + 1 + maxChildDepth > 2) return items

    // Remove the item from its current location
    const found = findInTree(items, id)
    if (!found) return items
    found.array.splice(found.index, 1)

    // Append to prevSibling's children
    const ps = findInTree(items, prevSibling.id)
    if (!ps) return items
    if (!ps.item.children) ps.item.children = []
    ps.item.children.push(found.item)

    return items
}

/**
 * Outdent: promote the item one level up.
 * Rules:
 *   - The item must be at depth >= 1.
 *   - It is inserted into its grandparent array immediately after its current parent.
 *   - Its own children travel with it (they shift left by one level too).
 *
 * @param {MenuItem[]} rootItems
 * @param {string} id
 * @returns {MenuItem[]} new root array
 */
function outdentItem(rootItems, id) {
    const items = deepClone(rootItems)
    const currentDepth = getDepth(items, id)
    if (currentDepth === 0) return items

    const parent = findParent(items, id)
    if (!parent) return items

    // Find grandparent array
    const grandparentDepth = currentDepth - 1
    let grandparentArray
    if (grandparentDepth === 0) {
        grandparentArray = items
    } else {
        const grandparent = findParent(items, parent.id)
        if (!grandparent) return items
        grandparentArray = grandparent.children
    }

    // Find the item and remove it from parent's children
    const parentEntry = findInTree(items, parent.id)
    if (!parentEntry) return items
    const childIdx = parentEntry.item.children.findIndex((c) => c.id === id)
    if (childIdx === -1) return items
    const [movedItem] = parentEntry.item.children.splice(childIdx, 1)

    // Clean up empty children array on parent
    if (parentEntry.item.children.length === 0) {
        delete parentEntry.item.children
    }

    // Insert after parent in grandparent array
    const parentIdxInGP = grandparentArray.findIndex((c) => c.id === parent.id)
    grandparentArray.splice(parentIdxInGP + 1, 0, movedItem)

    return items
}

/**
 * Returns the max depth of descendants relative to the given item (0 = no children).
 *
 * @param {MenuItem[]} rootItems
 * @param {string} id
 * @returns {number}
 */
function getMaxDescendantDepth(rootItems, id) {
    const found = findInTree(rootItems, id)
    if (!found || !found.item.children) return 0
    return 1 + Math.max(0, ...found.item.children.map((c) => getMaxDescendantDepth(rootItems, c.id)))
}

/* -------------------------------------------------------------------------- */
/* Deep clone                                                                  */
/* -------------------------------------------------------------------------- */

function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj))
}

/* -------------------------------------------------------------------------- */
/* Drag & Drop (within same level only)                                       */
/* -------------------------------------------------------------------------- */

const dragState = {
    /** @type {HTMLElement|null} */
    sourceElement: null,
    /** @type {string|null} */
    sourceId: null,
}

function getMenuItemEl(target) {
    return target instanceof Element ? target.closest(".menu-item") : null
}

/**
 * Move an item within its own sibling array (same parent, same depth).
 * Does not allow cross-level moves.
 *
 * @param {MenuItem[]} rootItems
 * @param {string} sourceId
 * @param {string} targetId
 * @returns {MenuItem[]}
 */
function moveWithinLevel(rootItems, sourceId, targetId) {
    const items = deepClone(rootItems)
    const src = findInTree(items, sourceId)
    const tgt = findInTree(items, targetId)
    if (!src || !tgt) return items
    // Only allow if they share the same parent array
    if (src.array !== tgt.array) {
        // After deep clone arrays are different references; compare by checking
        // that both have the same parentId in the flat rows
        const rows = flattenTree(items)
        const srcRow = rows.find((r) => r.item.id === sourceId)
        const tgtRow = rows.find((r) => r.item.id === targetId)
        if (!srcRow || !tgtRow || srcRow.parentId !== tgtRow.parentId) return items
    }
    // Re-find after clone (references changed)
    const srcFresh = findInTree(items, sourceId)
    const tgtFresh = findInTree(items, targetId)
    if (!srcFresh || !tgtFresh) return items

    const arr = srcFresh.array
    const fromIdx = arr.findIndex((i) => i.id === sourceId)
    const toIdx = arr.findIndex((i) => i.id === targetId)
    if (fromIdx === -1 || toIdx === -1) return items
    const [item] = arr.splice(fromIdx, 1)
    arr.splice(toIdx, 0, item)
    return items
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Render a single menu item row.
 * depth — visual/data depth (0, 1, 2)
 * rows  — full flat rows array (used to compute indent/outdent eligibility)
 *
 * @param {{item: MenuItem, depth: number, parentId: string|null}} row
 * @param {MenuItem[]} rootItems
 * @returns {string}
 */
function renderRow(row, rootItems) {
    const { item, depth } = row
    const prevSibling = getPrevSibling(rootItems, item.id)
    const maxDescendant = getMaxDescendantDepth(rootItems, item.id)
    const prevSiblingDepth = prevSibling ? getDepth(rootItems, prevSibling.id) : -1

    // Can indent: has a prev sibling, current depth < 2,
    // and the move would not push any descendant beyond depth 2
    const canIndent =
        prevSibling !== null && depth < 2 && prevSiblingDepth < 2 && prevSiblingDepth + 1 + maxDescendant <= 2

    // Can outdent: currently nested
    const canOutdent = depth > 0

    return `
        <li
            class="menu-item"
            draggable="true"
            data-id="${item.id}"
            data-depth="${depth}"
        >
            <span class="menu-item-handle">
                <svg xmlns="http://www.w3.org/2000/svg"
                     viewBox="0 0 24 24"
                     fill="none"
                     stroke="currentColor"
                     stroke-width="2">
                    <line x1="8" y1="6" x2="16" y2="6"/>
                    <line x1="8" y1="12" x2="16" y2="12"/>
                    <line x1="8" y1="18" x2="16" y2="18"/>
                </svg>
            </span>

            <span class="menu-item-nest">
                <button
                    class="btn-nest"
                    data-action="outdent"
                    data-id="${item.id}"
                    title="Outdent (promote)"
                    ${canOutdent ? "" : "disabled"}
                >←</button>
                <button
                    class="btn-nest"
                    data-action="indent"
                    data-id="${item.id}"
                    title="Indent (make sub-item)"
                    ${canIndent ? "" : "disabled"}
                >→</button>
            </span>

            <span class="menu-item-label">
                ${escapeHtml(item.label)}
            </span>

            <span class="menu-item-url">
                ${escapeHtml(item.url)}
            </span>

            <div class="menu-item-actions">
                <button
                    class="btn btn-ghost btn-sm"
                    data-action="edit"
                    data-id="${item.id}"
                    title="Edit"
                >
                    Edit
                </button>

                <button
                    class="btn btn-danger btn-sm"
                    data-action="delete"
                    data-id="${item.id}"
                    title="Remove"
                >
                    Remove
                </button>
            </div>
        </li>
    `
}

/**
 * Render all rows for a menu into HTML string.
 *
 * @param {MenuItem[]} rootItems
 * @returns {string}
 */
function renderMenuItems(rootItems) {
    const rows = flattenTree(rootItems)
    return rows.map((row) => renderRow(row, rootItems)).join("")
}

/**
 * Re-renders a menu list (HTML only, no listener rebinding).
 *
 * @param {string} menuName
 */
function renderMenu(menuName) {
    const list = document.getElementById(`menu-list-${menuName}`)
    if (!list) return
    list.innerHTML = renderMenuItems(menusData[menuName] || [])
}

/* -------------------------------------------------------------------------- */
/* Actions                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Begin editing an item inline.
 *
 * @param {string} menuName
 * @param {string} id
 */
function startEdit(menuName, id) {
    const list = document.getElementById(`menu-list-${menuName}`)
    if (!list) return
    const found = findInTree(menusData[menuName], id)
    if (!found) return
    const item = found.item
    const li = list.querySelector(`.menu-item[data-id="${id}"]`)
    if (!li) return

    li.innerHTML = `
        <input
            class="form-input edit-label"
            value="${escapeHtml(item.label)}"
            placeholder="Label"
            style="flex:1"
        >
        <input
            class="form-input edit-url"
            value="${escapeHtml(item.url)}"
            placeholder="URL"
            style="flex:2"
        >
        <div class="menu-item-actions">
            <button
                class="btn btn-primary btn-sm"
                data-action="save"
                data-id="${id}"
            >Save</button>
            <button
                class="btn btn-ghost btn-sm"
                data-action="cancel"
            >Cancel</button>
        </div>
    `
}

/**
 * Save an inline edit.
 *
 * @param {string} menuName
 * @param {string} id
 * @param {HTMLElement} row
 */
function saveEdit(menuName, id, row) {
    if (!row) return
    const label = row.querySelector(".edit-label")?.value.trim()
    const url = row.querySelector(".edit-url")?.value.trim()
    if (!label || !url) {
        toast("Label and URL are required", "error")
        return
    }
    const found = findInTree(menusData[menuName], id)
    if (!found) return
    found.item.label = label
    found.item.url = url
    renderMenu(menuName)
}

/**
 * Remove an item (and its children).
 *
 * @param {string} menuName
 * @param {string} id
 */
async function removeItem(menuName, id) {
    const found = findInTree(menusData[menuName], id)
    if (!found) return
    const childCount = found.item.children ? flattenTree(found.item.children).length : 0
    const suffix = childCount > 0 ? ` and its ${childCount} sub-item${childCount > 1 ? "s" : ""}` : ""
    const approved = await confirm(`Remove "${found.item.label}"${suffix}?`, "Remove item?")
    if (!approved) return
    found.array.splice(found.index, 1)
    renderMenu(menuName)
}

/* -------------------------------------------------------------------------- */
/* Event Delegation                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Bind all click actions and drag-and-drop for a menu list.
 * Called once per menu on initialization.
 *
 * @param {HTMLUListElement} list
 * @param {string} menuName
 */
function bindMenu(list, menuName) {
    // ── Click delegation ────────────────────────────────────────────────────
    list.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-action]")
        if (!button) return
        const action = button.dataset.action
        const id = button.dataset.id

        switch (action) {
            case "edit":
                startEdit(menuName, id)
                break
            case "delete":
                await removeItem(menuName, id)
                break
            case "save":
                saveEdit(menuName, id, button.closest(".menu-item"))
                break
            case "cancel":
                renderMenu(menuName)
                break
            case "indent":
                menusData[menuName] = indentItem(menusData[menuName], id)
                renderMenu(menuName)
                break
            case "outdent":
                menusData[menuName] = outdentItem(menusData[menuName], id)
                renderMenu(menuName)
                break
        }
    })

    // ── Drag & drop (same level only) ───────────────────────────────────────
    list.addEventListener("dragstart", (event) => {
        const item = getMenuItemEl(event.target)
        if (!item) return
        dragState.sourceElement = item
        dragState.sourceId = item.dataset.id
        item.classList.add("dragging")
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", dragState.sourceId)
    })

    list.addEventListener("dragend", () => {
        dragState.sourceElement?.classList.remove("dragging")
        list.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"))
        dragState.sourceElement = null
        dragState.sourceId = null
    })

    list.addEventListener("dragover", (event) => {
        event.preventDefault()
        const target = getMenuItemEl(event.target)
        if (!target || target === dragState.sourceElement) return
        event.dataTransfer.dropEffect = "move"
        list.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"))
        target.classList.add("drag-over")
    })

    list.addEventListener("drop", (event) => {
        event.preventDefault()
        const target = getMenuItemEl(event.target)
        if (!target) return
        const sourceId = dragState.sourceId
        const targetId = target.dataset.id
        if (!sourceId || !targetId || sourceId === targetId) return

        list.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"))

        // Only reorder within the same level (same depth + same parent)
        const rows = flattenTree(menusData[menuName])
        const srcRow = rows.find((r) => r.item.id === sourceId)
        const tgtRow = rows.find((r) => r.item.id === targetId)
        if (!srcRow || !tgtRow || srcRow.parentId !== tgtRow.parentId) return

        menusData[menuName] = moveWithinLevel(menusData[menuName], sourceId, targetId)
        renderMenu(menuName)
    })
}

/* -------------------------------------------------------------------------- */
/* Add Item                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Add a new root-level item to a menu.
 *
 * @param {string} menuName
 */
function addMenuItem(menuName) {
    const labelEl = document.getElementById(`add-label-${menuName}`)
    const urlEl = document.getElementById(`add-url-${menuName}`)
    const label = labelEl.value.trim()
    const url = urlEl.value.trim()
    if (!label || !url) {
        toast("Label and URL are required", "error")
        return
    }
    if (!menusData[menuName]) menusData[menuName] = []
    menusData[menuName].push({ id: generateId(), label, url })
    renderMenu(menuName)
    labelEl.value = ""
    urlEl.value = ""
    labelEl.focus()
}

/* -------------------------------------------------------------------------- */
/* Loading                                                                     */
/* -------------------------------------------------------------------------- */

async function loadMenus() {
    const root = document.getElementById("menus-root")
    try {
        const data = await api.get("/menus")
        menusData = data.menus
        supportedMenus = data.supportedMenus

        if (!supportedMenus.length) {
            root.innerHTML = `
                <div class="empty-state">
                    <h3>No menu locations</h3>
                    <p>The active theme doesn't declare any menu locations.</p>
                </div>
            `
            return
        }

        root.innerHTML = supportedMenus
            .map(
                (menuName) => `
            <div class="card">
                <div class="card-header">
                    <span class="card-title">${menuName}</span>
                </div>
                <div class="card-body">
                    <ul class="menu-list" id="menu-list-${menuName}">
                        ${renderMenuItems(menusData[menuName] || [])}
                    </ul>
                    <div style="display:flex;gap:8px;margin-top:12px;">
                        <input
                            id="add-label-${menuName}"
                            class="form-input"
                            placeholder="Label"
                        >
                        <input
                            id="add-url-${menuName}"
                            class="form-input"
                            placeholder="URL"
                        >
                        <button
                            class="btn btn-secondary"
                            data-add="${menuName}"
                        >
                            Add Item
                        </button>
                    </div>
                </div>
            </div>
        `,
            )
            .join("")

        for (const menuName of supportedMenus) {
            const list = document.getElementById(`menu-list-${menuName}`)
            if (list) bindMenu(list, menuName)
            document.querySelector(`[data-add="${menuName}"]`)?.addEventListener("click", () => {
                addMenuItem(menuName)
            })
        }
    } catch (error) {
        root.innerHTML = `
            <div class="empty-state">
                <h3>Error loading menus</h3>
                <p>${escapeHtml(error.message)}</p>
            </div>
        `
    }
}

/* -------------------------------------------------------------------------- */
/* Save                                                                        */
/* -------------------------------------------------------------------------- */

document.getElementById("save-menus-btn")?.addEventListener("click", async () => {
    const button = document.getElementById("save-menus-btn")
    button.disabled = true
    try {
        await api.put("/menus", menusData)
        toast("Menus saved", "success")
    } catch (error) {
        toast(error.message, "error")
    } finally {
        button.disabled = false
    }
})

loadMenus()
