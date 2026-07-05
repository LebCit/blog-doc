import { api, toast, formatDate } from "./admin.js"

async function loadStats() {
    const [pages, posts, images, themes] = await Promise.all([
        api.get("/pages"),
        api.get("/posts"),
        api.get("/images"),
        api.get("/themes"),
    ])

    document.getElementById("stat-pages").textContent = pages.pages.length
    document.getElementById("stat-posts").textContent = posts.posts.length
    document.getElementById("stat-images").textContent = images.images.length
    document.getElementById("stat-theme").textContent =
        themes.themes.find((t) => t.id === themes.activeTheme)?.name || themes.activeTheme

    // Recent posts
    const recent = posts.posts.slice(0, 5)
    const wrap = document.getElementById("recent-posts-list")
    if (recent.length === 0) {
        wrap.innerHTML = `<div class="empty-state" style="padding:32px">
            <h3>No posts yet</h3>
            <p><a href="/admin/posts/new">Write your first post</a></p>
        </div>`
        return
    }
    wrap.innerHTML = `<table class="data-table">
        <tbody>
            ${recent
                .map(
                    (p) => `
            <tr>
                <td>
                    <div class="table-title"><a href="/admin/posts/edit/${p.slug}">${p.title}</a></div>
                    <div class="table-meta">${formatDate(p.date) || "No date"} ${p.category ? `· ${p.category}` : ""}</div>
                </td>
                <td style="text-align:right">
                    ${p.status === "draft" ? `<span class="badge badge-yellow">Draft</span>` : `<span class="badge badge-green">Published</span>`}
                </td>
            </tr>`,
                )
                .join("")}
        </tbody>
    </table>`
}

async function triggerBuild(statusEl, logEl, btnEl) {
    statusEl.className = "build-status running"
    statusEl.innerHTML = `<span class="spinner"></span> Building...`
    if (btnEl) btnEl.disabled = true
    if (logEl) logEl.textContent = ""

    try {
        const result = await api.post("/build", {})
        statusEl.className = `build-status ${result.success ? "success" : "error"}`
        statusEl.innerHTML = result.success ? `✓ ${result.message}` : `✗ ${result.message}`

        if (result.success) {
            const dlBtn = document.getElementById("download-btn")
            if (dlBtn) dlBtn.style.display = ""
        }

        if (logEl && result.errors?.length) {
            logEl.textContent = result.errors.join("\n")
        }
        toast(result.message, result.success ? "success" : "error")
    } catch (err) {
        statusEl.className = "build-status error"
        statusEl.textContent = `✗ ${err.message}`
        toast(err.message, "error")
    } finally {
        if (btnEl) btnEl.disabled = false
    }
}

// Init
loadStats()

const statusEl = document.getElementById("build-status")
const logEl = document.getElementById("build-log")

// Show download button if a prior build exists
api.get("/build/status").then((result) => {
    if (result && result.success) {
        const dlBtn = document.getElementById("download-btn")
        if (dlBtn) dlBtn.style.display = ""
    }
})

document.getElementById("build-btn-card")?.addEventListener("click", (e) => {
    triggerBuild(statusEl, logEl, e.currentTarget)
})

// Topbar build button (on dashboard, same action)
document.getElementById("build-btn")?.addEventListener("click", (e) => {
    triggerBuild(statusEl, logEl, e.currentTarget)
})
