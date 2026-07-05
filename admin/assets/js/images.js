import { api, toast, confirm, formatBytes } from "./admin.js"

// ── Bulk toolbar wiring ────────────────────────────────────────────────────

const bulkToolbar = document.getElementById("images-bulk-toolbar")
const bulkCount = document.getElementById("images-bulk-count")
const selectAllWrap = document.getElementById("images-select-all-wrap")
const selectAllCheck = document.getElementById("images-select-all")

function getChecked() {
    return Array.from(document.querySelectorAll("#images-grid-wrap .img-check:checked"))
}

function getVisible() {
    return Array.from(document.querySelectorAll("#images-grid-wrap .image-card:not([style*='display: none'])"))
}

function updateBulkToolbar() {
    const checked = getChecked()
    bulkToolbar.hidden = checked.length === 0
    bulkCount.textContent = checked.length > 0 ? `${checked.length} selected` : ""

    const visible = getVisible()
    selectAllCheck.indeterminate = checked.length > 0 && checked.length < visible.length
    selectAllCheck.checked = visible.length > 0 && checked.length === visible.length
}

selectAllCheck.addEventListener("change", function () {
    getVisible().forEach((card) => {
        const cb = card.querySelector(".img-check")
        cb.checked = this.checked
        card.classList.toggle("selected", this.checked)
    })
    updateBulkToolbar()
})

document.getElementById("images-bulk-delete").addEventListener("click", async () => {
    const names = getChecked().map((cb) => cb.dataset.name)
    if (names.length === 0) return

    if (
        !(await confirm(
            `Permanently delete ${names.length} image${names.length > 1 ? "s" : ""}? This cannot be undone.`,
            "Delete images?",
        ))
    )
        return

    try {
        const result = await api.post("/images/bulk-delete", { names })
        const okCount = result.ok.length
        const skipCount = result.skipped.length

        if (okCount > 0) toast(`${okCount} image${okCount > 1 ? "s" : ""} deleted`, "success")
        if (skipCount > 0) {
            const reasons = result.skipped.map((s) => `"${s.name}": ${s.reason}`).join("; ")
            toast(`${skipCount} skipped — ${reasons}`, "error", 6000)
        }

        loadImages()
    } catch (err) {
        toast(err.message, "error")
    }
})

// ── Load & render ──────────────────────────────────────────────────────────

async function loadImages() {
    const wrap = document.getElementById("images-grid-wrap")
    const countEl = document.getElementById("images-count")

    try {
        const { images } = await api.get("/images")

        if (images.length === 0) {
            if (countEl) countEl.textContent = ""
            wrap.innerHTML = `<div class="empty-state" style="padding:40px">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                <h3>No images uploaded yet</h3>
                <p>Drop files above to upload.</p>
            </div>`
            bulkToolbar.hidden = true
            selectAllWrap.hidden = true
            return
        }

        if (countEl) countEl.textContent = `${images.length} image${images.length !== 1 ? "s" : ""}`
        selectAllWrap.hidden = false

        wrap.innerHTML = `<div class="images-grid">${images
            .map(
                (img) => `
            <div class="image-card" data-name="${img.name}">
                <img class="image-card-thumb" src="${img.url}" alt="${img.name}" loading="lazy"
                     onerror="this.style.display='none'">
                <div class="image-card-body">
                    <div class="image-card-name" title="${img.name}">${img.name}</div>
                    <div class="image-card-size">${formatBytes(img.size)}</div>
                </div>
                <label class="image-card-select" title="Select">
                    <input type="checkbox" class="img-check" data-name="${img.name}">
                    <span class="image-card-select-mark">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
                            stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="20 6 9 17 4 12"/>
                        </svg>
                    </span>
                </label>
                <div class="image-card-actions">
                    <button class="btn btn-danger btn-sm" data-delete="${img.name}" title="Delete">
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
                    </button>
                </div>
            </div>`,
            )
            .join("")}</div>`

        // Checkbox change → sync card selected state + toolbar
        wrap.querySelectorAll(".img-check").forEach((cb) => {
            cb.addEventListener("change", () => {
                cb.closest(".image-card").classList.toggle("selected", cb.checked)
                updateBulkToolbar()
            })
        })

        // Single delete
        wrap.querySelectorAll("[data-delete]").forEach((btn) => {
            btn.addEventListener("click", async (e) => {
                e.stopPropagation()
                const name = btn.dataset.delete
                if (!(await confirm(`Delete image "${name}"? This cannot be undone.`))) return
                try {
                    await api.delete(`/images/${name}`)
                    toast(`"${name}" deleted`, "success")
                    loadImages()
                } catch (err) {
                    toast(err.message, "error")
                }
            })
        })

        // Reset bulk toolbar and select-all on reload
        bulkToolbar.hidden = true
        bulkCount.textContent = ""
        selectAllCheck.checked = false
        selectAllCheck.indeterminate = false
    } catch (err) {
        wrap.innerHTML = `<div class="empty-state"><h3>Error loading images</h3><p>${err.message}</p></div>`
    }
}

// ── Search ─────────────────────────────────────────────────────────────────

document.getElementById("images-search")?.addEventListener("input", function () {
    const q = this.value.toLowerCase()
    document.querySelectorAll("#images-grid-wrap .image-card").forEach((card) => {
        card.style.display = card.dataset.name.toLowerCase().includes(q) ? "" : "none"
    })
    updateBulkToolbar()
})

// ── Upload zone ────────────────────────────────────────────────────────────

async function uploadFiles(files) {
    const formData = new FormData()
    for (const file of files) formData.append("images", file)
    try {
        const result = await api.upload("/images", formData)
        const count = result.uploaded?.length || 0
        toast(`${count} image${count !== 1 ? "s" : ""} uploaded`, "success")
        loadImages()
    } catch (err) {
        toast(err.message, "error")
    }
}

const zone = document.getElementById("upload-zone")
const input = document.getElementById("file-input")

zone.addEventListener("click", () => input.click())
input.addEventListener("change", () => {
    if (input.files.length) uploadFiles(Array.from(input.files))
})
zone.addEventListener("dragover", (e) => {
    e.preventDefault()
    zone.classList.add("drag-over")
})
zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"))
zone.addEventListener("drop", (e) => {
    e.preventDefault()
    zone.classList.remove("drag-over")
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"))
    if (files.length) uploadFiles(files)
})

loadImages()
