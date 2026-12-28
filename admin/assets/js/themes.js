import { api, toast, confirm } from "./admin.js"

// ── Helpers ───────────────────────────────────────────────────────────────────

function renderThemeCard(t, activeTheme, updates = []) {
    const hasUpdate = updates.includes(t.id)
    return `
    <div class="theme-card ${t.id === activeTheme ? "active" : ""}">
        <div class="theme-card-preview">
            ${
                t.screenshot
                    ? `<img src="${t.themePath}/${t.screenshot}" alt="${t.name} screenshot" loading="lazy">`
                    : t.id === activeTheme
                      ? `<span class="badge badge-accent">Active</span>`
                      : `<span style="color:var(--text-faint);font-size:11px">${t.id}</span>`
            }
        </div>
        <div class="theme-card-body">
            <div class="theme-card-name">
                ${t.name}
                ${t.id === activeTheme ? `<span class="badge badge-green">Active</span>` : ""}
                ${hasUpdate ? `<span class="badge-update">Update available</span>` : ""}
            </div>
            <div class="theme-card-meta">
                v${t.version}${t.author ? ` · ${t.author}` : ""}
                ${t.description ? `<br>${t.description}` : ""}
            </div>
            <div class="theme-card-actions">
                ${
                    t.id !== activeTheme
                        ? `<button class="btn btn-primary btn-sm" data-activate="${t.id}">Activate</button>`
                        : `<button class="btn btn-secondary btn-sm" disabled>Active</button>`
                }
                ${t.id !== "default" ? `<button class="btn btn-danger btn-sm" data-delete="${t.id}">Delete</button>` : ""}
                ${hasUpdate ? `<button class="btn btn-secondary btn-sm" data-update="${t.id}" data-url="${t.download}">Update</button>` : ""}
            </div>
        </div>
    </div>`
}

function bindInstalledActions(wrap, reloadInstalled) {
    wrap.querySelectorAll("[data-activate]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            try {
                const result = await api.post(`/themes/activate/${btn.dataset.activate}`, {})
                toast(result.message, "success")
                reloadInstalled()
            } catch (err) {
                toast(err.message, "error")
            }
        })
    })

    wrap.querySelectorAll("[data-delete]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const id = btn.dataset.delete
            if (!(await confirm(`Delete theme "${id}"? This cannot be undone.`))) return
            try {
                await api.delete(`/themes/${id}`)
                toast(`Theme "${id}" deleted`, "success")
                reloadInstalled()
            } catch (err) {
                toast(err.message, "error")
            }
        })
    })

    wrap.querySelectorAll("[data-update]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const id = btn.dataset.update
            const url = btn.dataset.url
            btn.disabled = true
            btn.textContent = "Updating…"
            try {
                const result = await api.post("/themes/install-remote", { url })
                toast(result.message, "success")
                reloadInstalled()
            } catch (err) {
                toast(err.message, "error")
                btn.disabled = false
                btn.textContent = "Update"
            }
        })
    })
}

// ── Installed panel ───────────────────────────────────────────────────────────

async function loadInstalled() {
    const wrap = document.getElementById("themes-root")
    try {
        const { themes, activeTheme } = await api.get("/themes")
        // Also check for updates from cache (may already be populated)
        let updates = []
        try {
            const mp = await api.get("/themes/marketplace")
            updates = mp.updates || []
        } catch {
            // Marketplace unavailable — no update badges, that's fine
        }

        if (!themes.length) {
            wrap.innerHTML = `<div class="empty-state"><h3>No themes installed</h3></div>`
            return
        }

        wrap.innerHTML = `<div class="themes-grid">${themes.map((t) => renderThemeCard(t, activeTheme, updates)).join("")}</div>`
        bindInstalledActions(wrap, loadInstalled)
    } catch (err) {
        wrap.innerHTML = `<div class="empty-state"><h3>Error loading themes</h3><p>${err.message}</p></div>`
    }
}

// ── Marketplace panel ─────────────────────────────────────────────────────────

async function loadMarketplace() {
    const wrap = document.getElementById("marketplace-root")
    const loadingTimer = setTimeout(() => {
        wrap.innerHTML = `<div class="marketplace-status"><h3>Loading marketplace…</h3><p>Fetching available themes</p></div>`
    }, 150)
    try {
        clearTimeout(loadingTimer)
        const { themes, updates } = await api.get("/themes/marketplace")
        const { themes: installed } = await api.get("/themes")
        const installedIds = new Set(installed.map((t) => t.id))

        if (!themes.length) {
            wrap.innerHTML = `<div class="marketplace-status"><h3>No themes available</h3><p>Check back later</p></div>`
            return
        }

        wrap.innerHTML = `<div class="themes-grid">${themes
            .map((t) => {
                const isInstalled = installedIds.has(t.id)
                const hasUpdate = (updates || []).includes(t.id)
                return `
                <div class="theme-card">
                    <div class="theme-card-preview">
                        ${t.screenshot ? `<img src="${t.screenshot}" alt="${t.name} screenshot" loading="lazy">` : `<span style="color:var(--text-faint);font-size:11px">${t.id}</span>`}
                    </div>
                    <div class="theme-card-body">
                        <div class="theme-card-name">
                            ${t.name}
                            ${isInstalled && !hasUpdate ? `<span class="badge badge-green">Installed</span>` : ""}
                            ${hasUpdate ? `<span class="badge-update">Update available</span>` : ""}
                        </div>
                        <div class="theme-card-meta">
                            v${t.version}${t.author ? ` · ${t.author}` : ""}
                            ${t.description ? `<br>${t.description}` : ""}
                        </div>
                        <div class="theme-card-actions">
                            ${
                                hasUpdate
                                    ? `<button class="btn btn-primary btn-sm" data-remote-install="${t.id}" data-url="${t.download}">Update</button>`
                                    : isInstalled
                                      ? `<button class="btn btn-secondary btn-sm" disabled>Installed</button>`
                                      : `<button class="btn btn-primary btn-sm" data-remote-install="${t.id}" data-url="${t.download}">Install</button>`
                            }
                        </div>
                    </div>
                </div>`
            })
            .join("")}</div>`

        wrap.querySelectorAll("[data-remote-install]").forEach((btn) => {
            btn.addEventListener("click", async () => {
                const url = btn.dataset.url
                const origText = btn.textContent
                btn.disabled = true
                btn.innerHTML = `<span class="spinner"></span> Installing…`
                try {
                    const result = await api.post("/themes/install-remote", { url })
                    toast(result.message, "success")
                    // Reload both panels so installed list and marketplace badges sync
                    await loadMarketplace()
                    loadInstalled()
                } catch (err) {
                    toast(err.message, "error")
                    btn.disabled = false
                    btn.textContent = origText
                }
            })
        })
    } catch (err) {
        wrap.innerHTML = `<div class="marketplace-status"><h3>Marketplace unavailable</h3><p>${err.message}</p></div>`
    }
}

// ── Tab switching ─────────────────────────────────────────────────────────────

document.querySelectorAll(".themes-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
        document.querySelectorAll(".themes-tab").forEach((t) => t.classList.remove("active"))
        tab.classList.add("active")

        const target = tab.dataset.tab
        document.getElementById("themes-panel-installed").hidden = target !== "installed"
        document.getElementById("themes-panel-marketplace").hidden = target !== "marketplace"

        if (target === "marketplace") loadMarketplace()
    })
})

// ── ZIP install (installed panel) ─────────────────────────────────────────────

const zipInput = document.getElementById("theme-zip-input")
document.getElementById("install-btn")?.addEventListener("click", () => zipInput.click())
zipInput?.addEventListener("change", async () => {
    if (!zipInput.files[0]) return
    const formData = new FormData()
    formData.append("theme", zipInput.files[0])
    const btn = document.getElementById("install-btn")
    btn.disabled = true
    btn.innerHTML = `<span class="spinner"></span> Installing…`
    try {
        const result = await api.upload("/themes/install", formData, 50)
        toast(result.message, "success")
        loadInstalled()
    } catch (err) {
        toast(err.message, "error")
    } finally {
        btn.disabled = false
        btn.innerHTML = `Install from ZIP`
        zipInput.value = ""
    }
})

// ── Init ──────────────────────────────────────────────────────────────────────

loadInstalled()
