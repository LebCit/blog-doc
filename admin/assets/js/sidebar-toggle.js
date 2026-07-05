/**
 * Initializes the mobile sidebar toggle behavior.
 * Handles opening, closing, and accessibility state updates.
 */
function initSidebarToggle() {
    /** @type {HTMLElement|null} */
    var btn = document.getElementById("hamburger-btn")

    /** @type {HTMLElement|null} */
    var sidebar = document.getElementById("sidebar")

    /** @type {HTMLElement|null} */
    var overlay = document.getElementById("sidebar-overlay")

    // Ensure required elements exist before binding events
    if (!btn || !sidebar || !overlay) return

    /**
     * Opens the sidebar and updates UI state.
     */
    function openSidebar() {
        sidebar.classList.add("open")
        overlay.classList.add("visible")
        btn.setAttribute("aria-expanded", "true")
        document.body.classList.add("sidebar-open")
    }

    /**
     * Closes the sidebar and resets UI state.
     */
    function closeSidebar() {
        sidebar.classList.remove("open")
        overlay.classList.remove("visible")
        btn.setAttribute("aria-expanded", "false")
        document.body.classList.remove("sidebar-open")
    }

    /**
     * Toggles sidebar open/close state.
     */
    function toggleSidebar() {
        if (sidebar.classList.contains("open")) {
            closeSidebar()
        } else {
            openSidebar()
        }
    }

    // Toggle sidebar when hamburger button is clicked
    btn.addEventListener("click", toggleSidebar)

    // Close sidebar when clicking the overlay
    overlay.addEventListener("click", closeSidebar)

    /**
     * Close sidebar when a navigation link is clicked on mobile.
     * Prevents sidebar from staying open after navigation.
     */
    sidebar.querySelectorAll(".sidebar-link").forEach(function (link) {
        link.addEventListener("click", function () {
            if (window.innerWidth < 900) {
                closeSidebar()
            }
        })
    })
}

// Initialize sidebar toggle functionality
initSidebarToggle()
