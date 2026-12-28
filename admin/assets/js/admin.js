/**
 * admin.js — Shared admin utilities
 * API client, toast notifications, confirm dialog, slug helpers.
 *
 * All API calls go to /admin/api/* to avoid conflicting with
 * the HTML GUI routes at /admin/*.
 */

// ── API CLIENT ─────────────────────────────────────────────────────────────

const BASE = "/admin/api"

/** The JSON of an answer. The server refuses a body that is too large before the route runs, in plain text. */
async function readAnswer(res, limit = 1) {
    if (res.status === 413) throw new Error(`Too large: the limit is ${limit} MB at a time`)
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || res.statusText)
    return data
}

export const api = {
    async get(path) {
        const res = await fetch(BASE + path)
        if (!res.ok) throw new Error((await res.json()).error || res.statusText)
        return res.json()
    },
    async post(path, body) {
        const res = await fetch(BASE + path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        })
        return readAnswer(res)
    },
    async put(path, body) {
        const res = await fetch(BASE + path, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        })
        return readAnswer(res)
    },
    async delete(path) {
        const res = await fetch(BASE + path, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
        })
        return readAnswer(res)
    },
    /** limit: the one of the route, in MB, for the error message. 10 is the one of images. */
    async upload(path, formData, limit = 10) {
        const res = await fetch(BASE + path, { method: "POST", body: formData })
        return readAnswer(res, limit)
    },
}

// ── TOAST ──────────────────────────────────────────────────────────────────

let toastContainer

function getToastContainer() {
    if (!toastContainer) {
        toastContainer = document.getElementById("toast-container")
        if (!toastContainer) {
            toastContainer = document.createElement("div")
            toastContainer.id = "toast-container"
            document.body.appendChild(toastContainer)
        }
    }
    return toastContainer
}

export function toast(message, type = "info", duration = 3500) {
    const el = document.createElement("div")
    el.className = `toast ${type}`
    el.textContent = message
    getToastContainer().appendChild(el)
    setTimeout(() => {
        el.style.opacity = "0"
        el.style.transition = "opacity 0.3s"
        setTimeout(() => el.remove(), 300)
    }, duration)
}

// ── CONFIRM DIALOG ─────────────────────────────────────────────────────────

export function confirm(message, title = "Are you sure?", okLabel = "Delete") {
    return new Promise((resolve) => {
        const overlay = document.createElement("div")
        overlay.className = "overlay"
        overlay.innerHTML = `
            <div class="dialog">
                <h3>${title}</h3>
                <p>${message}</p>
                <div class="dialog-actions">
                    <button class="btn btn-secondary" id="confirm-cancel">Cancel</button>
                    <button class="btn btn-danger"    id="confirm-ok">${okLabel}</button>
                </div>
            </div>`
        document.body.appendChild(overlay)

        overlay.querySelector("#confirm-cancel").addEventListener("click", () => {
            overlay.remove()
            resolve(false)
        })
        overlay.querySelector("#confirm-ok").addEventListener("click", () => {
            overlay.remove()
            resolve(true)
        })
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) {
                overlay.remove()
                resolve(false)
            }
        })
    })
}

// ── SLUG HELPERS ───────────────────────────────────────────────────────────

export function slugify(str) {
    return str
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, "")
        .replace(/[\s_]+/g, "-")
        .replace(/^-+|-+$/g, "")
}

export function wireSlugGenerator(titleEl, slugEl, statusEl, type, currentSlug = null) {
    let autoUpdate = !currentSlug

    titleEl.addEventListener("input", () => {
        if (!autoUpdate) return
        slugEl.value = slugify(titleEl.value)
        checkSlug(slugEl.value, statusEl, type, currentSlug)
    })

    slugEl.addEventListener("input", () => {
        autoUpdate = false
        checkSlug(slugEl.value, statusEl, type, currentSlug)
    })

    if (currentSlug) checkSlug(currentSlug, statusEl, type, currentSlug)
}

let slugCheckTimer = null
async function checkSlug(slug, statusEl, type, currentSlug) {
    if (!slug || !statusEl) return
    clearTimeout(slugCheckTimer)
    slugCheckTimer = setTimeout(async () => {
        try {
            const data = await api.get(
                `/${type}/slug-check?slug=${encodeURIComponent(slug)}&current=${encodeURIComponent(currentSlug || "")}`,
            )
            statusEl.textContent = data.available ? "✓ available" : "✗ taken"
            statusEl.className = `slug-status ${data.available ? "available" : "taken"}`
        } catch {}
    }, 400)
}

// ── TAGS INPUT ─────────────────────────────────────────────────────────────

export function wireTagsInput(wrapEl, hiddenEl, initialTags = []) {
    const tags = [...initialTags]
    const input = wrapEl.querySelector(".tags-input")

    function render() {
        wrapEl.querySelectorAll(".tag-chip").forEach((c) => c.remove())
        tags.forEach((tag, i) => {
            const chip = document.createElement("span")
            chip.className = "tag-chip"
            chip.innerHTML = `${tag}<button type="button" data-i="${i}" aria-label="Remove">×</button>`
            wrapEl.insertBefore(chip, input)
        })
        if (hiddenEl) hiddenEl.value = tags.join(",")
    }

    function addTag(val) {
        const v = val.trim()
        if (v && !tags.includes(v)) {
            tags.push(v)
            render()
        }
    }

    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === ",") {
            e.preventDefault()
            addTag(input.value)
            input.value = ""
        } else if (e.key === "Backspace" && !input.value && tags.length) {
            tags.pop()
            render()
        }
    })
    input.addEventListener("blur", () => {
        if (input.value.trim()) {
            addTag(input.value)
            input.value = ""
        }
    })
    wrapEl.addEventListener("click", (e) => {
        const btn = e.target.closest(".tag-chip button")
        if (btn) {
            tags.splice(parseInt(btn.dataset.i), 1)
            render()
        } else input.focus()
    })

    render()
    return {
        getTags: () => [...tags],
        setTags(newTags) {
            tags.length = 0
            tags.push(...newTags)
            render()
        },
    }
}

// ── FORMAT HELPERS ─────────────────────────────────────────────────────────

export function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1048576).toFixed(1)} MB`
}

export function formatDate(iso) {
    if (!iso) return ""
    try {
        return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
    } catch {
        return iso
    }
}
