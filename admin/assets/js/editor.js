import { api, toast, slugify, wireSlugGenerator, wireTagsInput } from "./admin.js"
// EasyMDE is loaded as a classic script in foot.html — available as window.EasyMDE

// ── Read editor config from data attributes ────────────────────────────────
const root = document.getElementById("editor-root")
const TYPE = root.dataset.type // "page" | "post"
const MODE = root.dataset.mode // "create" | "edit"
const SLUG = root.dataset.slug // existing slug when editing

// ── Field references ───────────────────────────────────────────────────────
const titleEl = document.getElementById("field-title")
const subtitleEl = document.getElementById("field-subtitle")
const slugEl = document.getElementById("field-slug")
const slugStatusEl = document.getElementById("slug-status")
const descEl = document.getElementById("field-description")
const statusEl = document.getElementById("field-status")
const featImgEl = document.getElementById("field-featured-image")
const featPreview = document.getElementById("featured-preview")
const featPreviewImg = document.getElementById("featured-preview-img")

// Post-only
const dateEl = document.getElementById("field-date")
const categoryEl = document.getElementById("field-category")
const tagsWrap = document.getElementById("tags-wrap")
const tagsHidden = document.getElementById("field-tags")
const authorEl = document.getElementById("field-author")
const relatedPostsList = document.getElementById("related-posts-list")
const relatedPostsSearch = document.getElementById("related-posts-search")
const relatedPostsCount = document.getElementById("related-posts-count")
const relatedPostsHidden = document.getElementById("field-related-posts")

// Page-only
const orderEl = document.getElementById("field-order")
const rootEl = document.getElementById("field-root")
const parentEl = document.getElementById("field-parent")
const panelParent = document.getElementById("panel-parent")

// ── Preview ────────────────────────────────────────────────────────────────
// Rendered by the server, with the site's own Markdown renderer. EasyMDE calls
// this when a preview opens and, side by side, on every change.
let previewTimer
let previewRequest = 0

function previewRender(body, previewEl) {
    clearTimeout(previewTimer)
    const delay = previewEl.childElementCount ? 200 : 0 // wait for a pause in the typing
    previewTimer = setTimeout(async () => {
        const request = ++previewRequest
        try {
            const { html } = await api.post("/preview", { body })
            if (request !== previewRequest) return // a newer one is on its way
            previewEl.innerHTML = html
            // Following a link must not leave the editor and lose unsaved text
            for (const link of previewEl.querySelectorAll('a[href]:not([href^="#"])')) link.target = "_blank"
        } catch (err) {
            if (request === previewRequest) previewEl.textContent = `Preview failed: ${err.message}`
        }
    }, delay)
    return null // keep what is shown until the answer comes
}

// ── EasyMDE init ───────────────────────────────────────────────────────────
const easyMDE = new EasyMDE({
    element: document.getElementById("editor-body"),
    spellChecker: false,
    autofocus: false,
    placeholder: "Write your content in Markdown...",
    toolbar: [
        "bold",
        "italic",
        "heading",
        "|",
        "quote",
        "unordered-list",
        "ordered-list",
        "|",
        "link",
        // Custom image button — opens the picker instead of the built-in prompt
        {
            name: "image",
            action: () => openImagePicker("editor"),
            className: "fa fa-image",
            title: "Insert Image",
        },
        "|",
        "preview",
        "side-by-side",
        "fullscreen",
        "|",
        "guide",
    ],
    minHeight: "360px",
    previewRender,
    status: ["lines", "words"],
    // ── Fullscreen: hide nav sidebar on desktop, restore on exit ──────────
    onToggleFullScreen(isFullscreen) {
        if (window.innerWidth < 900) return
        document.body.classList.toggle("editor-fs", isFullscreen)
    },
})

// ── Tags input (posts only) ────────────────────────────────────────────────
let getTags = () => []
let setTags = () => {}
if (tagsWrap) {
    const tagsController = wireTagsInput(tagsWrap, tagsHidden, [])
    getTags = tagsController.getTags
    setTags = tagsController.setTags
}

// ── Slug auto-generation ───────────────────────────────────────────────────
wireSlugGenerator(titleEl, slugEl, slugStatusEl, TYPE + "s", MODE === "edit" ? SLUG : null)

// ── Featured image preview ─────────────────────────────────────────────────
featImgEl?.addEventListener("input", () => updateFeatPreview(featImgEl.value.trim()))

function updateFeatPreview(val) {
    if (!featPreview || !featPreviewImg) return
    if (val) {
        featPreviewImg.src = val
        featPreview.style.display = "block"
    } else {
        featPreview.style.display = "none"
    }
}

// ── Load existing data when editing ───────────────────────────────────────
async function loadExisting() {
    if (MODE !== "edit" || !SLUG) return
    try {
        const data = await api.get(`/${TYPE}s/${SLUG}`)
        const fm = data.frontmatter

        titleEl.value = fm.title || ""
        slugEl.value = fm.slug || SLUG
        descEl.value = fm.description || ""

        if (statusEl) statusEl.value = fm.status ?? "draft"
        if (featImgEl && fm.featured_image) {
            featImgEl.value = fm.featured_image
            updateFeatPreview(fm.featured_image)
        }

        if (TYPE === "post") {
            if (subtitleEl) subtitleEl.value = fm.subtitle || ""
            if (dateEl) dateEl.value = fm.date || todayISO()
            if (categoryEl) categoryEl.value = fm.category || ""

            if (tagsWrap) {
                setTags(fm.tags || [])
            }
            if (authorEl) authorEl.value = fm.author || ""
            // Wait for the posts list to load before pre-checking saved slugs
            if (window._relatedPostsReady) await window._relatedPostsReady
            setRelatedPosts(fm.related_posts || [])
        }

        if (TYPE === "page") {
            if (orderEl) orderEl.value = fm.order !== undefined ? fm.order : ""
            if (rootEl) rootEl.checked = !!fm.root
            // Load parent options then set the saved value
            if (parentEl) {
                await loadParentOptions()
                parentEl.value = fm.parent || ""
                if (panelParent) panelParent.style.display = rootEl?.checked ? "none" : ""
            }
        }

        easyMDE.value(data.body || "")
    } catch (err) {
        toast(`Failed to load ${TYPE}: ${err.message}`, "error")
    }
}

// ── Default date for new posts ─────────────────────────────────────────────
function todayISO() {
    return new Date().toISOString().slice(0, 10)
}

if (TYPE === "post" && MODE === "create" && dateEl) {
    dateEl.value = todayISO()
}

// ── Collect form data ──────────────────────────────────────────────────────
function collectData() {
    const data = {
        title: titleEl.value.trim(),
        slug: slugify(slugEl.value.trim()),
        description: descEl?.value.trim() || "",
        featured_image: featImgEl?.value.trim() || undefined,
        status: statusEl?.value ?? "draft",
        body: easyMDE.value(),
    }

    if (TYPE === "post") {
        data.subtitle = subtitleEl?.value.trim() || ""
        data.date = dateEl?.value || todayISO()
        data.category = categoryEl?.value.trim() || undefined
        data.tags = getTags()
        data.author = authorEl?.value.trim() || ""
        data.related_posts = getRelatedPosts()
    }

    if (TYPE === "page") {
        const order = orderEl?.value
        data.order = order !== "" && order !== undefined ? parseInt(order, 10) : undefined
        data.root = rootEl?.checked || false
        data.parent = !data.root && parentEl?.value ? parentEl.value : undefined
    }

    return data
}

// ── Save ───────────────────────────────────────────────────────────────────
document.getElementById("save-btn")?.addEventListener("click", async () => {
    const saveBtn = document.getElementById("save-btn")
    const data = collectData()

    if (!data.title) {
        toast("Title is required", "error")
        titleEl.focus()
        return
    }
    if (!data.slug) {
        toast("Slug is required", "error")
        slugEl.focus()
        return
    }

    saveBtn.disabled = true
    saveBtn.innerHTML = `<span class="spinner"></span> Saving...`

    try {
        if (MODE === "create") {
            const result = await api.post(`/${TYPE}s`, data)
            toast(`${TYPE === "page" ? "Page" : "Post"} created`, "success")
            window.location.href = `/admin/${TYPE}s/edit/${result.slug}`
        } else {
            const result = await api.put(`/${TYPE}s/${SLUG}`, data)
            toast(`${TYPE === "page" ? "Page" : "Post"} saved`, "success")
            // If slug changed, redirect to new edit URL
            if (result.slug !== SLUG) {
                window.location.href = `/admin/${TYPE}s/edit/${result.slug}`
            } else {
                saveBtn.disabled = false
                saveBtn.textContent = `Save ${TYPE === "page" ? "Page" : "Post"}`
            }
        }
    } catch (err) {
        toast(err.message, "error")
        saveBtn.disabled = false
        saveBtn.textContent = `Save ${TYPE === "page" ? "Page" : "Post"}`
    }
})

// ── Editor settings sidebar toggle ────────────────────────────────────────
const settingsToggle = document.getElementById("settings-toggle")
const editorSidebar = document.getElementById("editor-sidebar")
if (settingsToggle && editorSidebar) {
    settingsToggle.addEventListener("click", () => {
        editorSidebar.classList.toggle("open")
    })
}

// ── IMAGE PICKER ───────────────────────────────────────────────────────────
//
// Two entry points:
//   "featured"  → confirm sets featImgEl value + updates preview
//   "editor"    → confirm inserts ![](url) at EasyMDE cursor position
//
// Internal state
let pickerEntry = "featured" // "featured" | "editor"
let pickerSelected = null // { url, name } | null  (library selection)
let pickerActiveTab = "library" // "library" | "web"
let pickerImages = [] // cached image list from API

// DOM refs (all exist after DOMContentLoaded since the partial is included inline)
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

// ── Open / close ───────────────────────────────────────────────────────────
function openImagePicker(entry) {
    pickerEntry = entry
    pickerSelected = null
    searchInput.value = ""
    urlInput.value = ""
    webPreview.hidden = true
    updateConfirm()
    switchTab("library")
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

// ── Browse button (Featured Image field) ──────────────────────────────────
document.getElementById("feat-img-browse-btn")?.addEventListener("click", () => {
    openImagePicker("featured")
})

// ── Tabs ───────────────────────────────────────────────────────────────────
tabs.forEach((tab) => {
    tab.addEventListener("click", () => switchTab(tab.dataset.tab))
})

function switchTab(name) {
    pickerActiveTab = name
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === name))
    panels.library.hidden = name !== "library"
    panels.web.hidden = name !== "web"
    // Reset selection when switching tabs
    if (name === "library") {
        urlInput.value = ""
        webThumb.src = ""
        webPreview.hidden = true
    }
    if (name === "web") {
        pickerSelected = null
        renderGallery(pickerImages, "") // deselect visually
    }
    updateConfirm()
}

// ── Gallery load & render ─────────────────────────────────────────────────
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
            <img src="${img.url}" alt="${img.name}" loading="lazy"
                 onerror="this.style.display='none'">
            <div class="img-picker-item-name">${img.name}</div>
            <div class="img-picker-check">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" stroke-width="3"
                    stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                </svg>
            </div>
        </div>`,
        )
        .join("")

    gallery.querySelectorAll(".img-picker-item").forEach((item) => {
        item.addEventListener("click", () => selectLibraryImage(item.dataset.url, item.dataset.name))
    })
}

function selectLibraryImage(url, name) {
    pickerSelected = { url, name }
    // Re-render to update selected state (cheap — already filtered)
    renderGallery(pickerImages, searchInput.value)
    updateConfirm()
}

// ── Search filter ──────────────────────────────────────────────────────────
searchInput.addEventListener("input", () => {
    renderGallery(pickerImages, searchInput.value)
})

// ── Web URL input + live preview ───────────────────────────────────────────
let webPreviewTimer = null
urlInput.addEventListener("input", () => {
    clearTimeout(webPreviewTimer)
    const val = urlInput.value.trim()
    if (!val) {
        webPreview.hidden = true
        updateConfirm()
        return
    }
    // Debounce preview by 400 ms so we don't fire on every keystroke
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

// ── Confirm state ─────────────────────────────────────────────────────────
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

// ── Confirm action ────────────────────────────────────────────────────────
confirmBtn.addEventListener("click", () => {
    const url = pickerActiveTab === "library" ? pickerSelected?.url : urlInput.value.trim()

    if (!url) return

    if (pickerEntry === "featured") {
        featImgEl.value = url
        updateFeatPreview(url)
    } else {
        // Insert Markdown image syntax at cursor in EasyMDE
        const cm = easyMDE.codemirror
        cm.replaceSelection(`![](${url})`)
        // Place cursor between the alt-text brackets
        const cur = cm.getCursor()
        cm.setCursor({ line: cur.line, ch: cur.ch - (url.length + 4) })
        cm.focus()
    }

    closeImagePicker()
})

// ── Upload inside picker ──────────────────────────────────────────────────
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
        // Refresh the gallery and auto-select the first newly uploaded image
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

// ── Related posts multi-select (posts only) ───────────────────────────────

/**
 * Wire the "Related Posts" panel.
 * - Fetches all published posts except the current one.
 * - Renders a filterable checkbox list (max 4 selections, insertion-order preserved).
 * - Returns { getRelatedPosts, setRelatedPosts } controllers.
 */
let getRelatedPosts = () => []
let setRelatedPosts = () => {}

if (TYPE === "post" && relatedPostsList) {
    // Ordered list of currently selected slugs (insertion order = author intent)
    let selectedSlugs = []
    // Full post list loaded from API
    let allRelatedPosts = []

    function updateRelatedCount() {
        if (!relatedPostsCount) return
        const n = selectedSlugs.length
        relatedPostsCount.textContent = n === 0 ? "Select up to 4 posts" : `${n} of 4 selected`
    }

    function renderRelatedList(filter) {
        const q = (filter || "").trim().toLowerCase()
        const visible = q
            ? allRelatedPosts.filter((p) => p.title.toLowerCase().includes(q) || p.slug.includes(q))
            : allRelatedPosts

        if (visible.length === 0) {
            relatedPostsList.innerHTML = `<div class="form-hint" style="padding:10px">${
                allRelatedPosts.length === 0 ? "No published posts found." : "No posts match your filter."
            }</div>`
            return
        }

        relatedPostsList.innerHTML = visible
            .map((p) => {
                const checked = selectedSlugs.includes(p.slug)
                // Disable unchecked items when 4 are already selected
                const disabled = !checked && selectedSlugs.length >= 4
                return `<label class="related-post-item${disabled ? " related-post-disabled" : ""}" style="
                display: flex;
                align-items: center;
                gap: 8px;
                padding: 7px 10px;
                cursor: ${disabled ? "not-allowed" : "pointer"};
                border-bottom: 1px solid var(--border);
                font-size: 13px;
                line-height: 1.3;
            ">
                <input
                    type="checkbox"
                    value="${p.slug}"
                    ${checked ? "checked" : ""}
                    ${disabled ? "disabled" : ""}
                    style="flex-shrink:0"
                />
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${p.title}">${p.title}</span>
            </label>`
            })
            .join("")

        // Attach change listeners
        relatedPostsList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
            cb.addEventListener("change", () => {
                const slug = cb.value
                if (cb.checked) {
                    if (!selectedSlugs.includes(slug)) selectedSlugs.push(slug)
                } else {
                    selectedSlugs = selectedSlugs.filter((s) => s !== slug)
                }
                if (relatedPostsHidden) relatedPostsHidden.value = selectedSlugs.join(",")
                updateRelatedCount()
                // Re-render to update disabled state on remaining items
                renderRelatedList(relatedPostsSearch?.value || "")
            })
        })
    }

    async function loadRelatedPosts() {
        try {
            const { posts } = await api.get("/posts")
            // Published posts only (API returns all; filter by status), exclude self
            allRelatedPosts = posts
                .filter((p) => p.status === "published" && p.slug !== SLUG)
                .sort((a, b) => (a.title || "").localeCompare(b.title || ""))
            renderRelatedList("")
            updateRelatedCount()
        } catch (err) {
            relatedPostsList.innerHTML = `<div class="form-hint" style="padding:10px">Failed to load posts.</div>`
        }
    }

    relatedPostsSearch?.addEventListener("input", () => {
        renderRelatedList(relatedPostsSearch.value)
    })

    getRelatedPosts = () => [...selectedSlugs]

    setRelatedPosts = (slugs) => {
        selectedSlugs = Array.isArray(slugs) ? slugs.filter(Boolean) : []
        if (relatedPostsHidden) relatedPostsHidden.value = selectedSlugs.join(",")
        updateRelatedCount()
        renderRelatedList(relatedPostsSearch?.value || "")
    }

    // Store the promise so loadExisting can await it before pre-checking
    window._relatedPostsReady = loadRelatedPosts()
}

// ── Init ───────────────────────────────────────────────────────────────────
loadExisting()

// ── Parent page dropdown (pages only) ─────────────────────────────────────

/**
 * Populate the parent <select> with all pages that can legally be parents:
 *   - Exclude the current page itself (can't be its own parent)
 *   - Exclude grandchild pages (depth === 3) — they cannot parent others
 *   - Exclude root:true pages — they live outside the /pages/ hierarchy
 *
 * Grouped by depth for readability:
 *   Top-level pages → plain option
 *   Child pages     → indented with "↳ "
 */
async function loadParentOptions() {
    if (TYPE !== "page" || !parentEl) return

    try {
        const { pages } = await api.get("/pages")

        // Clear existing options except the first "— None —" placeholder
        while (parentEl.options.length > 1) parentEl.remove(1)

        // Eligible parents:
        //   - root:true pages ARE valid parents — they are the depth-1 anchor
        //     of a hierarchy (e.g. /documentation). Children set parent: their-slug.
        //   - grandchild pages (depth 3) cannot be parents — max depth is 3.
        //   - a page cannot be its own parent.
        const eligible = pages.filter((p) => {
            if (p.depth >= 3) return false // grandchildren cannot be parents
            if (p.slug === SLUG) return false // can't be own parent
            return true
        })

        for (const p of eligible) {
            // Indent: root pages at depth 1, child pages at depth 2
            const prefix = p.depth === 2 ? "↳ " : ""
            const rootLabel = p.root ? " (root)" : ""
            const opt = document.createElement("option")
            opt.value = p.slug
            opt.textContent = `${prefix}${p.title}${rootLabel}`
            parentEl.appendChild(opt)
        }
    } catch (err) {
        // Non-fatal — dropdown just stays empty
        console.warn("Could not load parent options:", err.message)
    }
}

// Hide/show parent panel based on root toggle
if (rootEl && panelParent) {
    function syncParentPanel() {
        const isRoot = rootEl.checked
        panelParent.style.display = isRoot ? "none" : ""
        if (isRoot && parentEl) parentEl.value = ""
    }
    rootEl.addEventListener("change", syncParentPanel)
    syncParentPanel() // run once on load
}

if (TYPE === "page") loadParentOptions()
