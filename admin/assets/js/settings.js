import { api, toast } from "./admin.js"

// ── Tab switching ──────────────────────────────────────────────────────────
document.querySelectorAll(".settings-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
        document.querySelectorAll(".settings-tab").forEach((t) => t.classList.remove("active"))
        document.querySelectorAll(".settings-tab-panel").forEach((p) => (p.hidden = true))
        tab.classList.add("active")
        document.getElementById(`settings-tab-${tab.dataset.tab}`).hidden = false
    })
})

// ── Load settings ──────────────────────────────────────────────────────────
async function loadSettings() {
    const formWrap = document.getElementById("settings-form")
    try {
        const { settings } = await api.get("/settings")

        // ── General tab ────────────────────────────────────────────────
        formWrap.innerHTML = `
            <div class="form-group">
                <label class="form-label">Site Title <span>*</span></label>
                <input type="text" id="s-title" class="form-input" value="${settings.title || ""}" placeholder="My Site">
            </div>
            <div class="form-group">
                <label class="form-label">Description</label>
                <textarea id="s-description" class="form-textarea" rows="3" placeholder="A brief description of your site">${settings.description || ""}</textarea>
            </div>
            <div class="form-group">
                <label class="form-label">Site URL</label>
                <input type="url" id="s-url" class="form-input" value="${settings.url || ""}" placeholder="https://example.com">
                <div class="form-hint">Used for sitemap, RSS feed, and absolute links. No trailing slash.</div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Posts Per Page</label>
                    <input type="number" id="s-posts-per-page" class="form-input" value="${settings.postsPerPage || 5}" min="1" max="50">
                </div>
                <div class="form-group">
                    <label class="form-label">Language</label>
                    <input type="text" id="s-language" class="form-input" value="${settings.language || "en"}" placeholder="en" maxlength="10">
                    <div class="form-hint">ISO language code, e.g. en, fr, de</div>
                </div>
            </div>`

        // ── Appearance tab ─────────────────────────────────────────────
        const logoEl = document.getElementById("s-logo")
        const iconEl = document.getElementById("s-icon")
        if (settings.logo) {
            logoEl.value = settings.logo
            updateImgPreview("logo", settings.logo)
        }
        if (settings.icon) {
            iconEl.value = settings.icon
            updateImgPreview("icon", settings.icon)
        }

        // ── Advanced tab ───────────────────────────────────────────────
        const headerCodeEl = document.getElementById("s-header-code")
        const footerCodeEl = document.getElementById("s-footer-code")
        if (settings.headerCode) headerCodeEl.value = settings.headerCode
        if (settings.footerCode) footerCodeEl.value = settings.footerCode
    } catch (err) {
        formWrap.innerHTML = `<div class="empty-state"><h3>Error loading settings</h3><p>${err.message}</p></div>`
    }
}

// ── Image preview helpers ──────────────────────────────────────────────────
function updateImgPreview(field, val) {
    const preview = document.getElementById(`s-${field}-preview`)
    const img = document.getElementById(`s-${field}-preview-img`)
    const clearBtn = document.getElementById(`s-${field}-clear`)
    if (!preview || !img) return
    if (val) {
        img.src = val
        preview.style.display = "block"
        if (clearBtn) clearBtn.hidden = false
    } else {
        preview.style.display = "none"
        if (clearBtn) clearBtn.hidden = true
    }
}

function clearField(field) {
    const input = document.getElementById(`s-${field}`)
    if (input) input.value = ""
    updateImgPreview(field, "")
}

document.getElementById("s-logo-clear")?.addEventListener("click", () => clearField("logo"))
document.getElementById("s-icon-clear")?.addEventListener("click", () => clearField("icon"))
document.getElementById("s-logo-preview-delete")?.addEventListener("click", () => clearField("logo"))
document.getElementById("s-icon-preview-delete")?.addEventListener("click", () => clearField("icon"))

document.getElementById("s-logo")?.addEventListener("input", (e) => updateImgPreview("logo", e.target.value.trim()))
document.getElementById("s-icon")?.addEventListener("input", (e) => updateImgPreview("icon", e.target.value.trim()))

// ── IMAGE PICKER ───────────────────────────────────────────────────────────
// Shared with settings for logo & icon fields.
// pickerTarget: "logo" | "icon"

let pickerTarget = "logo"
let pickerSelected = null
let pickerImages = []
let pickerActiveTab = "library"

const backdrop = document.getElementById("img-picker-backdrop")
const closeBtn = document.getElementById("img-picker-close")
const cancelBtn = document.getElementById("img-picker-cancel")
const confirmBtn = document.getElementById("img-picker-confirm")
const selLabel = document.getElementById("img-picker-selection-label")
const gallery = document.getElementById("img-picker-gallery")
const searchInput = document.getElementById("img-picker-search")
const urlInput = document.getElementById("img-picker-url")
const webPreview = document.getElementById("img-picker-web-preview")
const webThumb = document.getElementById("img-picker-web-thumb")
const uploadZone = document.getElementById("img-picker-upload-zone")
const fileInput = document.getElementById("img-picker-file-input")
const tabs = document.querySelectorAll(".img-picker-tab")
const panels = {
    library: document.getElementById("img-picker-panel-library"),
    web: document.getElementById("img-picker-panel-web"),
}

function openImagePicker(target) {
    pickerTarget = target
    pickerSelected = null
    searchInput.value = ""
    urlInput.value = ""
    webPreview.hidden = true
    updateConfirm()
    switchPickerTab("library")
    backdrop.classList.add("open")
    backdrop.removeAttribute("aria-hidden")
    loadPickerImages()
}

function closeImagePicker() {
    backdrop.classList.remove("open")
    backdrop.setAttribute("aria-hidden", "true")
}

closeBtn.addEventListener("click", closeImagePicker)
cancelBtn.addEventListener("click", closeImagePicker)
backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeImagePicker()
})
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && backdrop.classList.contains("open")) closeImagePicker()
})

document.getElementById("s-logo-browse-btn")?.addEventListener("click", () => openImagePicker("logo"))
document.getElementById("s-icon-browse-btn")?.addEventListener("click", () => openImagePicker("icon"))

// ── Picker tabs ────────────────────────────────────────────────────────────
tabs.forEach((tab) => tab.addEventListener("click", () => switchPickerTab(tab.dataset.tab)))

function switchPickerTab(name) {
    pickerActiveTab = name
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === name))
    panels.library.hidden = name !== "library"
    panels.web.hidden = name !== "web"
    if (name === "library") {
        urlInput.value = ""
        webThumb.src = ""
        webPreview.hidden = true
    }
    if (name === "web") {
        pickerSelected = null
        renderGallery(pickerImages, "")
    }
    updateConfirm()
}

// ── Gallery ────────────────────────────────────────────────────────────────
async function loadPickerImages(forceRefresh = false) {
    if (!forceRefresh && pickerImages.length > 0) {
        renderGallery(pickerImages, searchInput.value)
        return
    }
    gallery.innerHTML = `<div class="img-picker-loading">Loading images…</div>`
    try {
        const { images } = await api.get("/images")
        pickerImages = images
        renderGallery(pickerImages, searchInput.value)
    } catch (err) {
        gallery.innerHTML = `<div class="img-picker-empty">Failed to load images.</div>`
    }
}

function renderGallery(images, filter) {
    const q = filter.trim().toLowerCase()
    const filtered = q ? images.filter((img) => img.name.toLowerCase().includes(q)) : images

    if (filtered.length === 0) {
        gallery.innerHTML = `<div class="img-picker-empty">${
            images.length === 0 ? "No images uploaded yet." : "No images match your search."
        }</div>`
        return
    }

    gallery.innerHTML = filtered
        .map(
            (img) => `
        <div class="img-picker-item${pickerSelected?.url === img.url ? " selected" : ""}"
             data-url="${img.url}" data-name="${img.name}" title="${img.name}">
            <img src="${img.url}" alt="${img.name}" loading="lazy" onerror="this.style.display='none'">
            <div class="img-picker-item-name">${img.name}</div>
            <div class="img-picker-check">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                </svg>
            </div>
        </div>`,
        )
        .join("")

    gallery.querySelectorAll(".img-picker-item").forEach((item) => {
        item.addEventListener("click", () => {
            pickerSelected = { url: item.dataset.url, name: item.dataset.name }
            renderGallery(pickerImages, searchInput.value)
            updateConfirm()
        })
    })
}

searchInput.addEventListener("input", () => renderGallery(pickerImages, searchInput.value))

// ── Web URL ────────────────────────────────────────────────────────────────
let webPreviewTimer = null
urlInput.addEventListener("input", () => {
    clearTimeout(webPreviewTimer)
    const val = urlInput.value.trim()
    if (!val) {
        webPreview.hidden = true
        updateConfirm()
        return
    }
    webPreviewTimer = setTimeout(() => {
        webThumb.src = val
        webThumb.onload = () => {
            webPreview.hidden = false
        }
        webThumb.onerror = () => {
            webPreview.hidden = true
        }
    }, 400)
    updateConfirm()
})

// ── Confirm ────────────────────────────────────────────────────────────────
function updateConfirm() {
    const hasSelection = pickerActiveTab === "library" ? pickerSelected !== null : urlInput.value.trim() !== ""
    confirmBtn.disabled = !hasSelection
    if (!hasSelection) {
        selLabel.textContent = ""
        return
    }
    if (pickerActiveTab === "library" && pickerSelected) {
        selLabel.textContent = pickerSelected.name
    } else {
        const url = urlInput.value.trim()
        selLabel.textContent = url.length > 60 ? url.slice(0, 57) + "…" : url
    }
}

confirmBtn.addEventListener("click", () => {
    const url = pickerActiveTab === "library" ? pickerSelected?.url : urlInput.value.trim()
    if (!url) return
    const inputEl = document.getElementById(`s-${pickerTarget}`)
    if (inputEl) {
        inputEl.value = url
        updateImgPreview(pickerTarget, url)
    }
    closeImagePicker()
})

// ── Upload inside picker ───────────────────────────────────────────────────
uploadZone.addEventListener("click", () => fileInput.click())
fileInput.addEventListener("change", () => {
    if (fileInput.files.length) pickerUpload(Array.from(fileInput.files))
})
uploadZone.addEventListener("dragover", (e) => {
    e.preventDefault()
    uploadZone.classList.add("drag-over")
})
uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("drag-over"))
uploadZone.addEventListener("drop", (e) => {
    e.preventDefault()
    uploadZone.classList.remove("drag-over")
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"))
    if (files.length) pickerUpload(files)
})

async function pickerUpload(files) {
    const formData = new FormData()
    for (const file of files) formData.append("images", file)
    try {
        const result = await api.upload("/images", formData)
        const count = result.uploaded?.length || 0
        toast(`${count} image${count !== 1 ? "s" : ""} uploaded`, "success")
        const { images } = await api.get("/images")
        pickerImages = images
        if (result.uploaded?.length) {
            const first = result.uploaded[0]
            const match = images.find((img) => img.name === first.name)
            if (match) pickerSelected = { url: match.url, name: match.name }
        }
        renderGallery(pickerImages, searchInput.value)
        updateConfirm()
    } catch (err) {
        toast(err.message, "error")
    }
}

// ── Save ───────────────────────────────────────────────────────────────────
document.getElementById("save-settings-btn")?.addEventListener("click", async () => {
    const btn = document.getElementById("save-settings-btn")
    const title = document.getElementById("s-title")?.value.trim()
    if (!title) {
        toast("Title is required", "error")
        return
    }

    btn.disabled = true
    btn.innerHTML = `<span class="spinner"></span> Saving...`

    try {
        await api.put("/settings", {
            title,
            description: document.getElementById("s-description")?.value.trim() || "",
            url: document.getElementById("s-url")?.value.trim() || "",
            postsPerPage: parseInt(document.getElementById("s-posts-per-page")?.value || "5", 10),
            language: document.getElementById("s-language")?.value.trim() || "en",
            logo: document.getElementById("s-logo")?.value.trim() || "",
            icon: document.getElementById("s-icon")?.value.trim() || "",
            headerCode: document.getElementById("s-header-code")?.value || "",
            footerCode: document.getElementById("s-footer-code")?.value || "",
        })
        toast("Settings saved", "success")
    } catch (err) {
        toast(err.message, "error")
    } finally {
        btn.disabled = false
        btn.textContent = "Save Settings"
    }
})

loadSettings()
