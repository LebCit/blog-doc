/**
 * routes/admin-ui-routes.js
 * Renders the admin GUI HTML views.
 *
 * All pages share admin/views/layout.html as the single shell.
 *
 * @param {import("litenode").LiteNode} app  Main app instance
 */

import { getSettings, getActiveTheme } from "../functions/data.js"
import { VERSION } from "../functions/version.js"

const LAYOUT = "admin/views/layout.html"

/**
 * Shared base data for every admin page render.
 */
async function baseData() {
    const [settings, activeTheme] = await Promise.all([getSettings(), getActiveTheme()])
    return { settings, activeTheme, version: VERSION }
}

// ── SVG ICON SNIPPETS (reused across topbar actions) ───────────────────────

const ICON = {
    plus: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
    play: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>`,
    download: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    settings: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="6" y1="18" x2="18" y2="18"/></svg>`,
    globe: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
    x: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    save: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
}

// ── SHARED TOPBAR SNIPPETS ─────────────────────────────────────────────────

/** Renders consistently across all pages; icon-only on very small screens via CSS */
const VIEW_SITE = (icons) =>
    `<a href="/" target="_blank" rel="noopener" class="btn btn-ghost view-site-btn" title="View Site">${icons.globe} <span class="btn-label">View Site</span></a>`

/** Editor-only; icon-only on very small screens via CSS (shares .btn-label rule) */
const SETTINGS_TOGGLE = (icons) =>
    `<button class="btn btn-ghost editor-settings-toggle" id="settings-toggle" aria-label="Toggle settings panel">${icons.settings} <span class="btn-label">Settings</span></button>`

/** Cancel link; href varies by content type */
const CANCEL = (href, icons) =>
    `<a href="${href}" class="btn btn-ghost topbar-cancel">${icons.x} <span class="btn-label">Cancel</span></a>`

/** Primary save button; label and id vary by context */
const SAVE = (label, id, icons) =>
    `<button class="btn btn-primary topbar-save" id="${id}">${icons.save} <span class="btn-label">${label}</span></button>`

// ── ROUTE REGISTRATION ─────────────────────────────────────────────────────

export function registerAdminUIRoutes(app) {
    // ── DASHBOARD ────────────────────────────────────────────────────────
    app.get("/admin", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "Dashboard",
            pageScript: "dashboard.js",
            activePage: "dashboard",
            html_breadcrumb: "<strong>Dashboard</strong>",
            html_topbar_actions: `${VIEW_SITE(ICON)}<button class="btn btn-primary" id="build-btn">${ICON.play} Build Site</button>`,
            view: "dashboard",
            html_playIcon: ICON.play,
            html_downloadIcon: ICON.download,
        })
    })

    // ── PAGES LIST ───────────────────────────────────────────────────────
    app.get("/admin/pages", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "Pages",
            pageScript: "pages.js",
            activePage: "pages",
            html_breadcrumb: "<strong>Pages</strong>",
            html_topbar_actions: `${VIEW_SITE(ICON)}<a href="/admin/pages/new" class="btn btn-primary">${ICON.plus} New Page</a>`,
            view: "pages",
        })
    })

    // ── PAGE EDITOR (new) ────────────────────────────────────────────────
    app.get("/admin/pages/new", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "New Page",
            pageScript: "editor.js",
            activePage: "pages",
            html_breadcrumb: `<a href="/admin/pages">Pages</a> / <strong>New Page</strong>`,
            html_topbar_actions: `
                ${VIEW_SITE(ICON)}
                ${SETTINGS_TOGGLE(ICON)}
                ${CANCEL("/admin/pages", ICON)}
                ${SAVE("Save Page", "save-btn", ICON)}`,
            view: "editor",
            editorType: "page",
            editorMode: "create",
            editorSlug: "",
        })
    })

    // ── PAGE EDITOR (edit) ───────────────────────────────────────────────
    app.get("/admin/pages/edit/:slug", async (req, res) => {
        const { slug } = req.params
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: `Edit — ${slug}`,
            pageScript: "editor.js",
            activePage: "pages",
            html_breadcrumb: `<a href="/admin/pages">Pages</a> / <strong>${slug}</strong>`,
            html_topbar_actions: `
                ${VIEW_SITE(ICON)}
                ${SETTINGS_TOGGLE(ICON)}
                ${CANCEL("/admin/pages", ICON)}
                ${SAVE("Save Page", "save-btn", ICON)}`,
            view: "editor",
            editorType: "page",
            editorMode: "edit",
            editorSlug: slug,
        })
    })

    // ── POSTS LIST ───────────────────────────────────────────────────────
    app.get("/admin/posts", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "Posts",
            pageScript: "posts.js",
            activePage: "posts",
            html_breadcrumb: "<strong>Posts</strong>",
            html_topbar_actions: `${VIEW_SITE(ICON)}<a href="/admin/posts/new" class="btn btn-primary">${ICON.plus} New Post</a>`,
            view: "posts",
        })
    })

    // ── POST EDITOR (new) ────────────────────────────────────────────────
    app.get("/admin/posts/new", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "New Post",
            pageScript: "editor.js",
            activePage: "posts",
            html_breadcrumb: `<a href="/admin/posts">Posts</a> / <strong>New Post</strong>`,
            html_topbar_actions: `
                ${VIEW_SITE(ICON)}
                ${SETTINGS_TOGGLE(ICON)}
                ${CANCEL("/admin/posts", ICON)}
                ${SAVE("Save Post", "save-btn", ICON)}`,
            view: "editor",
            editorType: "post",
            editorMode: "create",
            editorSlug: "",
        })
    })

    // ── POST EDITOR (edit) ───────────────────────────────────────────────
    app.get("/admin/posts/edit/:slug", async (req, res) => {
        const { slug } = req.params
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: `Edit — ${slug}`,
            pageScript: "editor.js",
            activePage: "posts",
            html_breadcrumb: `<a href="/admin/posts">Posts</a> / <strong>${slug}</strong>`,
            html_topbar_actions: `
                ${VIEW_SITE(ICON)}
                ${SETTINGS_TOGGLE(ICON)}
                ${CANCEL("/admin/posts", ICON)}
                ${SAVE("Save Post", "save-btn", ICON)}`,
            view: "editor",
            editorType: "post",
            editorMode: "edit",
            editorSlug: slug,
        })
    })

    // ── IMAGES ───────────────────────────────────────────────────────────
    app.get("/admin/images", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "Images",
            pageScript: "images.js",
            activePage: "images",
            html_breadcrumb: "<strong>Images</strong>",
            html_topbar_actions: `${VIEW_SITE(ICON)}`,
            view: "images",
        })
    })

    // ── MENUS ────────────────────────────────────────────────────────────
    app.get("/admin/menus", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "Menus",
            pageScript: "menus.js",
            activePage: "menus",
            html_breadcrumb: "<strong>Menus</strong>",
            html_topbar_actions: `${VIEW_SITE(ICON)}${SAVE("Save Menus", "save-menus-btn", ICON)}`,
            view: "menus",
        })
    })

    // ── THEMES ───────────────────────────────────────────────────────────
    app.get("/admin/themes", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "Themes",
            pageScript: "themes.js",
            activePage: "themes",
            html_breadcrumb: "<strong>Themes</strong>",
            html_topbar_actions: `${VIEW_SITE(ICON)}<button class="btn btn-secondary" id="install-btn">${ICON.download} Install Theme</button>`,
            view: "themes",
        })
    })

    // ── SETTINGS ─────────────────────────────────────────────────────────
    app.get("/admin/settings", async (req, res) => {
        res.render(LAYOUT, {
            ...(await baseData()),
            pageTitle: "Settings",
            pageScript: "settings.js",
            activePage: "settings",
            html_breadcrumb: "<strong>Settings</strong>",
            html_topbar_actions: `${VIEW_SITE(ICON)}${SAVE("Save Settings", "save-settings-btn", ICON)}`,
            view: "settings",
        })
    })
}
