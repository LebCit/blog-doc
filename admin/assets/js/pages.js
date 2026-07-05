import { api, toast, confirm } from "./admin.js"

// ── Bulk toolbar wiring ────────────────────────────────────────────────────

const bulkToolbar = document.getElementById("pages-bulk-toolbar")
const bulkCount = document.getElementById("pages-bulk-count")

function getChecked() {
    return Array.from(document.querySelectorAll("#pages-table-wrap .row-check:checked"))
}

function getVisibleUnchecked() {
    return document.querySelectorAll(
        "#pages-table-wrap tbody tr:not([style*='display: none']) .row-check:not(:checked)",
    )
}

function updateBulkToolbar() {
    const checked = getChecked()
    bulkToolbar.hidden = checked.length === 0
    bulkCount.textContent = checked.length > 0 ? `${checked.length} selected` : ""
    // Sync select-all checkbox state
    const selectAll = document.getElementById("pages-select-all")
    if (!selectAll) return
    const visibleRows = document.querySelectorAll("#pages-table-wrap tbody tr:not([style*='display: none'])")
    selectAll.indeterminate = checked.length > 0 && checked.length < visibleRows.length
    selectAll.checked = visibleRows.length > 0 && checked.length === visibleRows.length
}

async function runBulkAction(action) {
    const slugs = getChecked().map((cb) => cb.dataset.slug)
    if (slugs.length === 0) return

    const labels = { publish: "Publish", draft: "Set to Draft", delete: "Delete" }
    const titles = { publish: "Publish pages?", draft: "Set pages to draft?", delete: "Delete pages?" }

    if (action === "delete") {
        if (
            !(await confirm(
                `Permanently delete ${slugs.length} page${slugs.length > 1 ? "s" : ""}? This cannot be undone.`,
                titles[action],
            ))
        )
            return
    } else {
        if (
            !(await confirm(
                `${labels[action]} ${slugs.length} page${slugs.length > 1 ? "s" : ""}?`,
                titles[action],
                labels[action],
            ))
        )
            return
    }

    try {
        const result = await api.post("/pages/bulk", { action, slugs })
        const okCount = result.ok.length
        const skipCount = result.skipped.length

        if (okCount > 0) {
            const verb = action === "publish" ? "published" : action === "draft" ? "set to draft" : "deleted"
            toast(`${okCount} page${okCount > 1 ? "s" : ""} ${verb}`, "success")
        }
        if (skipCount > 0) {
            const reasons = result.skipped.map((s) => `"${s.slug}": ${s.reason}`).join("; ")
            toast(`${skipCount} skipped — ${reasons}`, "error", 6000)
        }

        loadPages()
    } catch (err) {
        toast(err.message, "error")
    }
}

document.getElementById("pages-bulk-publish").addEventListener("click", () => runBulkAction("publish"))
document.getElementById("pages-bulk-draft").addEventListener("click", () => runBulkAction("draft"))
document.getElementById("pages-bulk-delete").addEventListener("click", () => runBulkAction("delete"))

// ── Load & render ──────────────────────────────────────────────────────────

async function loadPages() {
    const wrap = document.getElementById("pages-table-wrap")
    try {
        const { pages } = await api.get("/pages")

        if (pages.length === 0) {
            wrap.innerHTML = `<div class="empty-state" style="padding:60px">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                <h3>No pages yet</h3>
                <p>Create your first page to get started.</p>
                <a href="/admin/pages/new" class="btn btn-primary" style="margin-top:8px">New Page</a>
            </div>`
            return
        }

        wrap.innerHTML = `<table class="data-table">
            <thead>
                <tr>
                    <th class="col-check"><input type="checkbox" id="pages-select-all" title="Select all visible"></th>
                    <th>Title</th>
                    <th>Slug</th>
                    <th>URL</th>
                    <th>Status</th>
                    <th style="text-align:right">Actions</th>
                </tr>
            </thead>
            <tbody>
                ${pages
                    .map((p) => {
                        const indent = (p.depth - 1) * 16
                        const depthMarker =
                            p.depth === 2
                                ? `<span style="color:var(--text-faint);margin-right:4px;font-size:11px">↳</span>`
                                : p.depth === 3
                                  ? `<span style="color:var(--text-faint);margin-right:4px;font-size:11px">↳↳</span>`
                                  : ""
                        return `
                <tr>
                    <td class="col-check"><input type="checkbox" class="row-check" data-slug="${p.slug}"></td>
                    <td>
                        <div class="table-title" style="padding-left:${indent}px">
                            ${depthMarker}<a href="/admin/pages/edit/${p.slug}">${p.title}</a>
                        </div>
                        ${p.description ? `<div class="table-meta" style="padding-left:${indent}px">${p.description}</div>` : ""}
                    </td>
                    <td><span class="mono" style="font-size:12px;color:var(--text-muted)">${p.slug}</span></td>
                    <td><span class="mono" style="font-size:11px;color:var(--text-faint);white-space:nowrap">${p.url}</span></td>
                    <td>
                        ${
                            p.status === "draft"
                                ? `<span class="badge badge-yellow">Draft</span>`
                                : `<span class="badge badge-green">Published</span>`
                        }
                    </td>
                    <td>
                        <div class="table-actions">
                            <a href="/admin/pages/edit/${p.slug}" class="btn btn-ghost btn-sm">Edit</a>
                            <button class="btn btn-danger btn-sm" data-delete="${p.slug}" data-title="${p.title}">Delete</button>
                        </div>
                    </td>
                </tr>`
                    })
                    .join("")}
            </tbody>
        </table>`

        // Select-all
        document.getElementById("pages-select-all").addEventListener("change", function () {
            document
                .querySelectorAll("#pages-table-wrap tbody tr:not([style*='display: none']) .row-check")
                .forEach((cb) => (cb.checked = this.checked))
            updateBulkToolbar()
        })

        // Per-row checkboxes
        wrap.querySelectorAll(".row-check").forEach((cb) => {
            cb.addEventListener("change", updateBulkToolbar)
        })

        // Single delete
        wrap.querySelectorAll("[data-delete]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const slug = btn.dataset.delete
                if (!(await confirm(`Delete page "${slug}"? This cannot be undone.`))) return
                try {
                    await api.delete(`/pages/${slug}`)
                    toast(`Page "${slug}" deleted`, "success")
                    loadPages()
                } catch (err) {
                    toast(err.message, "error")
                }
            })
        })

        // Reset bulk toolbar on reload
        bulkToolbar.hidden = true
    } catch (err) {
        wrap.innerHTML = `<div class="empty-state"><h3>Error loading pages</h3><p>${err.message}</p></div>`
    }
}

loadPages()

// Search — hides rows; select-all only acts on visible rows
document.getElementById("pages-search")?.addEventListener("input", function () {
    const q = this.value.toLowerCase()
    document.querySelectorAll("#pages-table-wrap tbody tr").forEach((row) => {
        row.style.display = row.textContent.toLowerCase().includes(q) ? "" : "none"
    })
    updateBulkToolbar()
})
