/**
 * admin/functions/admin-bar.js
 *
 * Injects a floating admin toolbar into every live theme HTML response.
 * Works by wrapping the native res.end() before the route handler fires,
 * so it is transparent to themes and requires zero changes in theme templates.
 *
 * Behaviour:
 *   - Renders as a small forge-orange FAB (fixed bottom-right) by default.
 *   - Clicking the FAB expands a panel with admin navigation and a contextual
 *     "Edit" link pointing directly to the editor for the current post or page.
 *   - Clicking outside the panel (or the toggle again) collapses it.
 *   - Only active during local development — the static build never passes
 *     through this middleware.
 *
 * Registration (index.js):
 *   import { adminBarMiddleware } from "./admin/functions/admin-bar.js"
 *   app.use(adminBarMiddleware)   // before registerLiveTheme(app)
 */

// ── ADMIN BAR HTML ─────────────────────────────────────────────────────────

const ADMIN_BAR_HTML = /* html */ `
<style>
  /* ── Reset scope ── */
  #mf-admin-bar,
  #mf-admin-bar * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    font-family: system-ui, sans-serif;
  }

  /* ── FAB toggle button ── */
  #mf-admin-toggle {
    all: initial;
    position: fixed;
    bottom: 20px;
    right: 20px;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: #e85d26;
    border: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 8px rgba(0,0,0,0.35), 0 1px 3px rgba(0,0,0,0.2);
    z-index: 2147483646;
    transition: background 0.15s, transform 0.15s;
    font-family: system-ui, sans-serif;
  }

  #mf-admin-toggle:hover {
    background: #d04f1c;
    transform: scale(1.08);
  }

  #mf-admin-toggle svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: #fff;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    display: block;
    flex-shrink: 0;
    transition: opacity 0.15s;
  }

  /* Hide the close icon by default; show when panel is open */
  #mf-admin-toggle .mf-icon-close { display: none; }
  #mf-admin-toggle.mf-open .mf-icon-logo  { display: none; }
  #mf-admin-toggle.mf-open .mf-icon-close { display: block; }

  /* ── Panel ── */
  #mf-admin-bar {
    all: initial;
    position: fixed;
    bottom: 72px;
    right: 20px;
    width: 220px;
    background: #0f0f10;
    border: 1px solid #1e1e20;
    border-radius: 10px;
    box-shadow: 0 8px 32px rgba(0,0,0,0.45), 0 2px 8px rgba(0,0,0,0.25);
    z-index: 2147483647;
    overflow: hidden;
    /* collapsed */
    opacity: 0;
    transform: translateY(8px) scale(0.97);
    transform-origin: bottom right;
    pointer-events: none;
    transition: opacity 0.18s ease, transform 0.18s ease;
    display: block;
  }

  #mf-admin-bar.mf-open {
    opacity: 1;
    transform: translateY(0) scale(1);
    pointer-events: auto;
  }

  /* ── Panel header ── */
  .mf-panel-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 14px 10px;
    border-bottom: 1px solid #1e1e20;
  }

  .mf-brand-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #e85d26;
    flex-shrink: 0;
  }

  .mf-brand-name {
    color: #fafaf8;
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    font-family: system-ui, sans-serif;
  }

  /* ── Nav links ── */
  .mf-nav {
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .mf-nav a {
    all: initial;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 7px 10px;
    border-radius: 6px;
    color: #8a8a8e;
    font-family: system-ui, sans-serif;
    font-size: 12.5px;
    text-decoration: none;
    cursor: pointer;
    transition: background 0.12s, color 0.12s;
    white-space: nowrap;
  }

  .mf-nav a:hover {
    background: #1a1a1c;
    color: #fafaf8;
  }

  .mf-nav a svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    flex-shrink: 0;
  }

  /* ── Edit link (contextual, shown only on content routes) ── */
  .mf-nav .mf-edit-link {
    display: none; /* shown by JS when on a content route */
  }

  .mf-divider {
    height: 1px;
    background: #1e1e20;
    margin: 4px 6px;
  }

  .mf-nav .mf-edit-link {
    color: #e85d26;
  }

  .mf-nav .mf-edit-link:hover {
    background: #1e1205;
    color: #f07040;
  }
</style>

<!-- FAB toggle -->
<button id="mf-admin-toggle" aria-label="Blog-Doc admin bar" aria-expanded="false" aria-controls="mf-admin-bar">
  <!-- Logo mark -->
  <svg class="mf-icon-logo" viewBox="0 0 24 24">
    <path d="M12 2L2 7l10 5 10-5-10-5z"/>
    <path d="M2 17l10 5 10-5"/>
    <path d="M2 12l10 5 10-5"/>
  </svg>
  <!-- Close X -->
  <svg class="mf-icon-close" viewBox="0 0 24 24">
    <line x1="18" y1="6" x2="6" y2="18"/>
    <line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
</button>

<!-- Panel -->
<div id="mf-admin-bar" role="dialog" aria-label="Blog-Doc admin panel" data-url="__MF_URL__" data-status="__MF_STATUS__">
  <div class="mf-panel-header">
    <span class="mf-brand-dot"></span>
    <span class="mf-brand-name">Blog-Doc</span>
  </div>

  <nav class="mf-nav">
    <a href="/admin">
      <svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
      Dashboard
    </a>
    <a href="/admin/posts">
      <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
      Posts
    </a>
    <a href="/admin/pages">
      <svg viewBox="0 0 24 24"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>
      Pages
    </a>

    <div class="mf-divider"></div>

    <!-- Contextual edit link — href and visibility set by JS -->
    <a class="mf-edit-link" id="mf-edit-link" href="/admin">
      <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      Edit this post
    </a>
  </nav>
</div>

<script>
(function () {
  const toggle = document.getElementById("mf-admin-toggle")
  const panel  = document.getElementById("mf-admin-bar")
  const editLink = document.getElementById("mf-edit-link")

  // ── Contextual edit link ───────────────────────────────────────────────
  // The server stamps data-url (current path) and data-status (HTTP status)
  // at render time, so we never need to touch window.location.
  const url    = panel.dataset.url    || "/"
  const status = parseInt(panel.dataset.status || "200", 10)

  // Never show an edit link on error pages (404, 500, …)
  if (status === 200) {
    // /blog/:slug  →  edit post
    // RegExp constructor used intentionally: regex literals with backslash escapes
    // get mangled when embedded inside a JS template literal string in Node.
    const postMatch = url.match(new RegExp("^/blog/([^/]+)$"))

    if (postMatch) {
      const slug = postMatch[1]
      editLink.href = "/admin/posts/edit/" + slug
      editLink.innerHTML =
        '<svg viewBox="0 0 24 24" style="width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0">' +
          '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>' +
          '<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>' +
        '</svg> Edit this post'
      editLink.style.display = "flex"
    } else {
      // Page routes: /pages/:slug  /:slug  /:l1/:l2  /:l1/:l2/:l3
      // The page slug is always the filename — i.e. the last URL segment.
      const isPageRoute = url !== "/" &&
        !url.startsWith("/blog") &&
        !url.startsWith("/categories") &&
        !url.startsWith("/tags")

      if (isPageRoute) {
        const segments = url.split("/").filter(Boolean)
        const slug = segments[segments.length - 1]
        editLink.href = "/admin/pages/edit/" + slug
        editLink.innerHTML =
          '<svg viewBox="0 0 24 24" style="width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0">' +
            '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>' +
            '<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>' +
          '</svg> Edit this page'
        editLink.style.display = "flex"
      }
      // Home, blog list, taxonomy → no edit link
    }
  }

  // ── Toggle open / close ───────────────────────────────────────────────
  function openPanel() {
    panel.classList.add("mf-open")
    toggle.classList.add("mf-open")
    toggle.setAttribute("aria-expanded", "true")
  }

  function closePanel() {
    panel.classList.remove("mf-open")
    toggle.classList.remove("mf-open")
    toggle.setAttribute("aria-expanded", "false")
  }

  toggle.addEventListener("click", function (e) {
    e.stopPropagation()
    panel.classList.contains("mf-open") ? closePanel() : openPanel()
  })

  // Click outside → close
  document.addEventListener("click", function (e) {
    if (!panel.contains(e.target) && e.target !== toggle) {
      closePanel()
    }
  })

  // Escape key → close
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closePanel()
  })
})()
</script>
`

// ── MIDDLEWARE ─────────────────────────────────────────────────────────────

/**
 * Middleware that wraps res.end() so the admin bar is injected just before
 * </body> in every HTML response from live theme routes.
 *
 * Non-HTML responses (JSON, XML, static files) and /admin/* paths are
 * left completely untouched.
 */
export function adminBarMiddleware(req, res) {
    // Skip the entire admin UI and API
    if (req.url.startsWith("/admin")) return

    const originalEnd = res.end.bind(res)

    res.end = function (chunk) {
        const contentType = res.getHeader("Content-Type") || ""

        if (typeof chunk === "string" && contentType.includes("text/html")) {
            // Stamp the current path into data-url so the client script
            // can derive the edit link without touching window.location
            const bar = ADMIN_BAR_HTML.replace("__MF_URL__", req.url.split("?")[0]).replace(
                "__MF_STATUS__",
                String(res.statusCode || 200),
            )
            chunk = chunk.replace("</body>", bar + "\n</body>")
        }

        originalEnd(chunk)
    }
}
