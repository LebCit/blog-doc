/**
 * admin/functions/server-host.js
 * Which address Blog-Doc listens on.
 *
 * Default: 127.0.0.1, so only this machine can connect. To show the live site
 * to other devices (a phone on the same Wi-Fi), start with --host 0.0.0.0 or set
 * HOST in .env. The admin stays available from this machine only either way
 * (see admin-guard.js), until Blog-Doc has a login.
 */

export const DEFAULT_HOST = "127.0.0.1"

/**
 * @param {string[]} argv  command-line arguments after the script (process.argv.slice(2))
 * @param {Record<string, string|undefined>} env
 * @returns {string}
 */
export function getHost(argv = [], env = {}) {
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--host" && argv[i + 1]) return argv[i + 1]
        if (argv[i].startsWith("--host=") && argv[i].length > 7) return argv[i].slice(7)
    }
    return env.HOST?.trim() || DEFAULT_HOST
}

/**
 * True for an address that only this machine can reach: 127.0.0.0/8, ::1,
 * their IPv4-mapped form (::ffff:127.0.0.1) and "localhost".
 * @param {string|undefined} address
 */
export function isLoopback(address) {
    if (!address) return false
    const a = address.toLowerCase().replace(/^\[|\]$/g, "")
    return a === "localhost" || a === "::1" || /^(::ffff:)?127(\.\d{1,3}){3}$/.test(a)
}
