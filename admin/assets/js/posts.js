import { api, toast, confirm, formatDate } from "./admin.js"

// ── Bulk toolbar wiring ────────────────────────────────────────────────────

const bulkToolbar = document.getElementById("posts-bulk-toolbar")
const bulkCount = document.getElementById("posts-bulk-count")

function getChecked() {
    return Array.from(document.querySelectorAll("#posts-table-wrap .row-check:checked"))
}

function updateBulkToolbar() {
    const checked = getChecked()
    bulkToolbar.hidden = checked.length === 0
    bulkCount.textContent = checked.length > 0 ? `${checked.length} selected` : ""
    const selectAll = document.getElementById("posts-select-all")
    if (!selectAll) return
    const visibleRows = document.querySelectorAll("#posts-table-wrap tbody tr:not([style*='display: none'])")
    selectAll.indeterminate = checked.length > 0 && checked.length < visibleRows.length
    selectAll.checked = visibleRows.length > 0 && checked.length === visibleRows.length
}

async function runBulkAction(action) {
    const slugs = getChecked().map((cb) => cb.dataset.slug)
    if (slugs.length === 0) return

    const labels = { publish: "Publish", draft: "Set to Draft", delete: "Delete" }
    const titles = { publish: "Publish posts?", draft: "Set posts to draft?", delete: "Delete posts?" }

    if (action === "delete") {
        if (
            !(await confirm(
                `Permanently delete ${slugs.length} post${slugs.length > 1 ? "s" : ""}? This cannot be undone.`,
                titles[action],
            ))
        )
            return
    } else {
        if (
            !(await confirm(
                `${labels[action]} ${slugs.length} post${slugs.length > 1 ? "s" : ""}?`,
                titles[action],
                labels[action],
            ))
        )
            return
    }

    try {
        const result = await api.post("/posts/bulk", { action, slugs })
        const okCount = result.ok.length
        const skipCount = result.skipped.length

        if (okCount > 0) {
            const verb = action === "publish" ? "published" : action === "draft" ? "set to draft" : "deleted"
            toast(`${okCount} post${okCount > 1 ? "s" : ""} ${verb}`, "success")
        }
        if (skipCount > 0) {
            const reasons = result.skipped.map((s) => `"${s.slug}": ${s.reason}`).join("; ")
            toast(`${skipCount} skipped — ${reasons}`, "error", 6000)
        }

        loadPosts()
    } catch (err) {
        toast(err.message, "error")
    }
}

document.getElementById("posts-bulk-publish").addEventListener("click", () => runBulkAction("publish"))
document.getElementById("posts-bulk-draft").addEventListener("click", () => runBulkAction("draft"))
document.getElementById("posts-bulk-delete").addEventListener("click", () => runBulkAction("delete"))

// ── Load & render ──────────────────────────────────────────────────────────

async function loadPosts() {
    const wrap = document.getElementById("posts-table-wrap")
    try {
        const { posts } = await api.get("/posts")

        if (posts.length === 0) {
            wrap.innerHTML = `<div class="empty-state" style="padding:60px">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="15" y2="18"/></svg>
                <h3>No posts yet</h3>
                <p>Write your first post.</p>
                <a href="/admin/posts/new" class="btn btn-primary" style="margin-top:8px">New Post</a>
            </div>`
            return
        }

        wrap.innerHTML = `<table class="data-table">
            <thead>
                <tr>
                    <th class="col-check"><input type="checkbox" id="posts-select-all" title="Select all visible"></th>
                    <th>Title</th>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th style="text-align:right">Actions</th>
                </tr>
            </thead>
            <tbody>
                ${posts
                    .map(
                        (p) => `
                <tr>
                    <td class="col-check"><input type="checkbox" class="row-check" data-slug="${p.slug}"></td>
                    <td>
                        <div class="table-title"><a href="/admin/posts/edit/${p.slug}">${p.title}</a></div>
                        ${p.description ? `<div class="table-meta">${p.description}</div>` : ""}
                    </td>
                    <td><span class="mono" style="font-size:12px;color:var(--text-muted)">${formatDate(p.date) || "—"}</span></td>
                    <td>${p.category ? `<span class="badge badge-gray">${p.category}</span>` : `<span style="color:var(--text-faint)">—</span>`}</td>
                    <td>
                        ${
                            p.status === "draft"
                                ? `<span class="badge badge-yellow">Draft</span>`
                                : `<span class="badge badge-green">Published</span>`
                        }
                    </td>
                    <td>
                        <div class="table-actions">
                            <a href="/admin/posts/edit/${p.slug}" class="btn btn-ghost btn-sm">Edit</a>
                            <button class="btn btn-danger btn-sm" data-delete="${p.slug}">Delete</button>
                        </div>
                    </td>
                </tr>`,
                    )
                    .join("")}
            </tbody>
        </table>`

        // Select-all
        document.getElementById("posts-select-all").addEventListener("change", function () {
            document
                .querySelectorAll("#posts-table-wrap tbody tr:not([style*='display: none']) .row-check")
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
                if (!(await confirm(`Delete post "${slug}"? This cannot be undone.`))) return
                try {
                    await api.delete(`/posts/${slug}`)
                    toast(`Post "${slug}" deleted`, "success")
                    loadPosts()
                } catch (err) {
                    toast(err.message, "error")
                }
            })
        })

        // Reset bulk toolbar on reload
        bulkToolbar.hidden = true
    } catch (err) {
        wrap.innerHTML = `<div class="empty-state"><h3>Error loading posts</h3><p>${err.message}</p></div>`
    }
}

loadPosts()

// Search — hides rows; select-all only acts on visible rows
document.getElementById("posts-search")?.addEventListener("input", function () {
    const q = this.value.toLowerCase()
    document.querySelectorAll("#posts-table-wrap tbody tr").forEach((row) => {
        row.style.display = row.textContent.toLowerCase().includes(q) ? "" : "none"
    })
    updateBulkToolbar()
})
