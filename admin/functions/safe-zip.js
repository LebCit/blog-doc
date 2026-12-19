/**
 * admin/functions/safe-zip.js
 * A small, dependency-free ZIP reader and writer (Node.js >= 18).
 * Replaces adm-zip for theme installs and site downloads.
 *
 * Design rules:
 *  - Never trust sizes declared in the archive for allocation.
 *  - Decompressed output must match the declared size EXACTLY and pass CRC-32.
 *  - Validate the whole archive structure up front, and decompress and verify
 *    every entry before extraction writes anything.
 *  - Never follow symlinks while extracting; never create symlinks or devices.
 *  - Never apply setuid/setgid/sticky bits from an archive.
 *  - Be strict: ambiguous archives are rejected, not "best-effort" parsed.
 *
 * Not supported (rejected with a clear error): ZIP64, multi-disk, encryption,
 * compression methods other than store (0) and deflate (8).
 */

import fs from "fs"
import path from "path"
import zlib from "zlib"
import crypto from "crypto"

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50
const SIG_ZIP64_LOCATOR = 0x07064b50

const LOCAL_SIZE = 30
const CENTRAL_SIZE = 46
const EOCD_SIZE = 22
const MAX_COMMENT = 0xffff

const METHOD_STORE = 0
const METHOD_DEFLATE = 8

const FLAG_ENCRYPTED = 0x0001
const FLAG_STRONG_ENCRYPTION = 0x0040
const FLAG_UTF8 = 0x0800

const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

const MiB = 1024 * 1024

export const DEFAULT_LIMITS = Object.freeze({
    maxArchiveSize: 512 * MiB, // bytes of the .zip itself
    maxEntries: 10000, // number of entries
    maxEntrySize: 256 * MiB, // uncompressed size of one entry
    maxTotalSize: 1024 * MiB, // uncompressed size of all entries combined
    maxRatio: 200, // max uncompressed/compressed ratio...
    ratioMinSize: 1 * MiB, // ...applied to entries at least this big
    maxNameLength: 1024, // characters in an entry name
    maxDepth: 32, // path segments in an entry name
})

export class ZipError extends Error {
    constructor(code, message) {
        super(message)
        this.name = "ZipError"
        this.code = code
    }
}

// ── Helpers ────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
    const table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        table[n] = c
    }
    return table
})()

export function crc32(buf) {
    if (typeof zlib.crc32 === "function") return zlib.crc32(buf) >>> 0 // Node >= 20.15 / 22.2
    let c = -1
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ -1) >>> 0
}

function resolveLimits(user) {
    const out = { ...DEFAULT_LIMITS }
    if (user) {
        for (const key of Object.keys(user)) {
            if (!Object.prototype.hasOwnProperty.call(DEFAULT_LIMITS, key)) {
                throw new TypeError(`Unknown limit: ${key}`)
            }
            const value = user[key]
            if (!Number.isSafeInteger(value) || value <= 0) {
                throw new TypeError(`Limit "${key}" must be a positive integer`)
            }
            out[key] = value
        }
    }
    return Object.freeze(out)
}

const utf8Fatal = new TextDecoder("utf-8", { fatal: true })

function decodeName(bytes, flags) {
    try {
        return utf8Fatal.decode(bytes)
    } catch {
        if (flags & FLAG_UTF8) throw new ZipError("BAD_NAME", "Entry name is flagged UTF-8 but is not valid UTF-8")
        return Buffer.from(bytes).toString("latin1")
    }
}

const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i
const WIN_BAD_CHARS = /[<>:"|?*]/

/** Returns { name, parts, isDir } or throws. */
function validateEntryName(raw, limits) {
    if (typeof raw !== "string" || raw.length === 0) throw new ZipError("UNSAFE_PATH", "Empty entry name")
    if (raw.length > limits.maxNameLength) throw new ZipError("UNSAFE_PATH", "Entry name too long")
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f]/.test(raw)) throw new ZipError("UNSAFE_PATH", `Control character in entry name: ${JSON.stringify(raw)}`)

    const name = raw.replace(/\\/g, "/")
    if (name.startsWith("/")) throw new ZipError("UNSAFE_PATH", `Absolute path in archive: ${raw}`)
    if (/^[a-zA-Z]:/.test(name)) throw new ZipError("UNSAFE_PATH", `Drive-letter path in archive: ${raw}`)

    const isDir = name.endsWith("/")
    const parts = (isDir ? name.slice(0, -1) : name).split("/")
    if (parts.length > limits.maxDepth) throw new ZipError("UNSAFE_PATH", `Entry nested too deeply: ${raw}`)

    for (const part of parts) {
        if (part === "" || part === "." || part === "..") {
            throw new ZipError("UNSAFE_PATH", `Unsafe path segment in entry name: ${raw}`)
        }
        if (process.platform === "win32" && (WIN_BAD_CHARS.test(part) || WIN_RESERVED.test(part) || /[. ]$/.test(part))) {
            throw new ZipError("UNSAFE_PATH", `Entry name is unsafe on Windows: ${raw}`)
        }
    }
    return { name: parts.join("/") + (isDir ? "/" : ""), parts, isDir }
}

function dosToDate(date, time) {
    const d = new Date(
        ((date >>> 9) & 0x7f) + 1980,
        ((date >>> 5) & 0x0f) - 1,
        date & 0x1f,
        (time >>> 11) & 0x1f,
        (time >>> 5) & 0x3f,
        (time & 0x1f) * 2,
    )
    return Number.isNaN(d.getTime()) ? new Date(0) : d
}

function dateToDos(d) {
    let year = d.getFullYear()
    if (Number.isNaN(year) || year < 1980) return { date: (1 << 5) | 1, time: 0 }
    if (year > 2107) year = 2107
    return {
        date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
        time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >>> 1),
    }
}

// ── Parsing ────────────────────────────────────────────────────────────────

function findEocd(buf) {
    const minPos = Math.max(0, buf.length - EOCD_SIZE - MAX_COMMENT)
    for (let i = buf.length - EOCD_SIZE; i >= minPos; i--) {
        if (buf.readUInt32LE(i) === SIG_EOCD && i + EOCD_SIZE + buf.readUInt16LE(i + 20) === buf.length) {
            return i
        }
    }
    throw new ZipError("NOT_A_ZIP", "End of central directory not found (not a ZIP, or has trailing data)")
}

function parseArchive(buf, limits) {
    if (buf.length < EOCD_SIZE) throw new ZipError("NOT_A_ZIP", "Archive is too small to be a ZIP file")

    const eocd = findEocd(buf)
    if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === SIG_ZIP64_LOCATOR) {
        throw new ZipError("UNSUPPORTED", "ZIP64 archives are not supported")
    }

    const diskNumber = buf.readUInt16LE(eocd + 4)
    const cdDisk = buf.readUInt16LE(eocd + 6)
    const entriesOnDisk = buf.readUInt16LE(eocd + 8)
    const totalEntries = buf.readUInt16LE(eocd + 10)
    const cdSize = buf.readUInt32LE(eocd + 12)
    const cdOffset = buf.readUInt32LE(eocd + 16)

    if (diskNumber !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
        throw new ZipError("UNSUPPORTED", "Multi-disk archives are not supported")
    }
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        throw new ZipError("UNSUPPORTED", "ZIP64 archives are not supported")
    }
    if (totalEntries > limits.maxEntries) {
        throw new ZipError("TOO_MANY_ENTRIES", `Archive has ${totalEntries} entries (limit ${limits.maxEntries})`)
    }
    // Strict layout: central directory must end exactly where the EOCD starts.
    if (cdOffset + cdSize !== eocd || totalEntries * CENTRAL_SIZE > cdSize) {
        throw new ZipError("BAD_STRUCTURE", "Central directory bounds are inconsistent")
    }

    const records = []
    const seenFolded = new Set()
    let totalSize = 0
    let p = cdOffset
    const cdEnd = cdOffset + cdSize

    for (let i = 0; i < totalEntries; i++) {
        if (p + CENTRAL_SIZE > cdEnd || buf.readUInt32LE(p) !== SIG_CENTRAL) {
            throw new ZipError("BAD_STRUCTURE", `Bad central directory record #${i}`)
        }
        const versionMadeBy = buf.readUInt16LE(p + 4)
        const flags = buf.readUInt16LE(p + 8)
        const method = buf.readUInt16LE(p + 10)
        const time = buf.readUInt16LE(p + 12)
        const date = buf.readUInt16LE(p + 14)
        const crc = buf.readUInt32LE(p + 16)
        const compSize = buf.readUInt32LE(p + 20)
        const size = buf.readUInt32LE(p + 24)
        const nameLen = buf.readUInt16LE(p + 28)
        const extraLen = buf.readUInt16LE(p + 30)
        const commentLen = buf.readUInt16LE(p + 32)
        const diskStart = buf.readUInt16LE(p + 34)
        const extAttr = buf.readUInt32LE(p + 38)
        const localOffset = buf.readUInt32LE(p + 42)

        const nameStart = p + CENTRAL_SIZE
        const recEnd = nameStart + nameLen + extraLen + commentLen
        if (recEnd > cdEnd) throw new ZipError("BAD_STRUCTURE", `Central record #${i} overruns directory`)

        const nameBytes = buf.subarray(nameStart, nameStart + nameLen)
        const rawName = decodeName(nameBytes, flags)
        const v = validateEntryName(rawName, limits)

        const folded = v.name.normalize("NFC").toLowerCase()
        if (seenFolded.has(folded)) throw new ZipError("DUPLICATE_ENTRY", `Duplicate entry name: ${v.name}`)
        seenFolded.add(folded)

        if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff || diskStart === 0xffff) {
            throw new ZipError("UNSUPPORTED", "ZIP64 entries are not supported")
        }
        if (diskStart !== 0) throw new ZipError("UNSUPPORTED", "Multi-disk archives are not supported")
        if (flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) {
            throw new ZipError("UNSUPPORTED", `Encrypted entries are not supported: ${v.name}`)
        }
        if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
            throw new ZipError("UNSUPPORTED", `Unsupported compression method ${method}: ${v.name}`)
        }

        // Determine entry kind.
        const unixMode = versionMadeBy >>> 8 === 3 ? (extAttr >>> 16) & 0xffff : 0
        const fileType = unixMode & S_IFMT
        let kind
        if (fileType === S_IFLNK) kind = "symlink"
        else if (v.isDir) kind = "directory"
        else if (fileType === S_IFDIR) throw new ZipError("BAD_STRUCTURE", `Directory entry without trailing slash: ${v.name}`)
        else if (fileType === 0 || fileType === S_IFREG) kind = "file"
        else kind = "special"

        // Size checks (all against declared values; actual output is enforced at read time).
        if (kind === "directory" && size !== 0) throw new ZipError("BAD_STRUCTURE", `Directory entry has data: ${v.name}`)
        if (size > limits.maxEntrySize) {
            throw new ZipError("ENTRY_TOO_LARGE", `Entry ${v.name} declares ${size} bytes (limit ${limits.maxEntrySize})`)
        }
        if (method === METHOD_STORE && compSize !== size) {
            throw new ZipError("BAD_STRUCTURE", `Stored entry has mismatched sizes: ${v.name}`)
        }
        if (compSize === 0 && size > 0) throw new ZipError("BAD_STRUCTURE", `Entry claims data from nothing: ${v.name}`)
        if (size >= limits.ratioMinSize && size > compSize * limits.maxRatio) {
            throw new ZipError("RATIO_EXCEEDED", `Entry ${v.name} has suspicious compression ratio`)
        }
        totalSize += size
        if (totalSize > limits.maxTotalSize) {
            throw new ZipError("TOTAL_TOO_LARGE", `Archive expands beyond ${limits.maxTotalSize} bytes`)
        }

        // Cross-check the local header.
        if (localOffset + LOCAL_SIZE > cdOffset || buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
            throw new ZipError("BAD_STRUCTURE", `Bad local header for ${v.name}`)
        }
        const lFlags = buf.readUInt16LE(localOffset + 6)
        const lMethod = buf.readUInt16LE(localOffset + 8)
        const lNameLen = buf.readUInt16LE(localOffset + 26)
        const lExtraLen = buf.readUInt16LE(localOffset + 28)
        const dataStart = localOffset + LOCAL_SIZE + lNameLen + lExtraLen
        const dataEnd = dataStart + compSize
        if (dataEnd > cdOffset) throw new ZipError("BAD_STRUCTURE", `Entry data overruns archive: ${v.name}`)
        if (
            lMethod !== method ||
            lFlags & FLAG_ENCRYPTED ||
            lNameLen !== nameLen ||
            buf.compare(nameBytes, 0, nameLen, localOffset + LOCAL_SIZE, localOffset + LOCAL_SIZE + lNameLen) !== 0
        ) {
            throw new ZipError("BAD_STRUCTURE", `Local header disagrees with central directory: ${v.name}`)
        }

        const pub = Object.freeze({
            name: v.name,
            kind,
            isDirectory: kind === "directory",
            isSymlink: kind === "symlink",
            size,
            compressedSize: compSize,
            method: method === METHOD_DEFLATE ? "deflate" : "store",
            crc32: crc,
            mtime: dosToDate(date, time),
            mode: unixMode & 0o777,
        })

        records.push({
            pub,
            name: v.name,
            parts: v.parts,
            kind,
            method,
            crc,
            size,
            compSize,
            localOffset,
            dataStart,
            dataEnd,
            mode: unixMode & 0o777,
            mtime: pub.mtime,
        })
        p = recEnd
    }

    if (p !== cdEnd) throw new ZipError("BAD_STRUCTURE", "Unexpected bytes in central directory")

    // Reject overlapping entries (a classic zip-bomb amplification trick).
    const sorted = [...records].sort((a, b) => a.localOffset - b.localOffset)
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].localOffset < sorted[i - 1].dataEnd) {
            throw new ZipError("OVERLAPPING_ENTRIES", `Entries overlap: ${sorted[i - 1].name} / ${sorted[i].name}`)
        }
    }

    return records
}

function inflateEntry(buf, rec) {
    if (rec.kind !== "file") throw new ZipError("NOT_A_FILE", `Not a regular file: ${rec.name}`)
    const raw = buf.subarray(rec.dataStart, rec.dataEnd)
    let out

    if (rec.method === METHOD_STORE) {
        out = Buffer.from(raw) // copy, so callers can't mutate our archive
    } else if (rec.compSize === 0) {
        out = Buffer.alloc(0)
    } else {
        try {
            // Hard cap: never produce more than the declared size (a floor of 1, which zlib requires).
            out = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, rec.size) })
        } catch (err) {
            if (err && (err.code === "ERR_BUFFER_TOO_LARGE" || err instanceof RangeError)) {
                throw new ZipError("SIZE_MISMATCH", `Entry ${rec.name} inflates beyond its declared size`)
            }
            throw new ZipError("BAD_DATA", `Entry ${rec.name} has corrupt compressed data`)
        }
    }

    if (out.length !== rec.size) throw new ZipError("SIZE_MISMATCH", `Entry ${rec.name} size does not match header`)
    if (crc32(out) !== rec.crc) throw new ZipError("BAD_CRC", `CRC-32 mismatch for ${rec.name}`)
    return out
}

// ── Extraction helpers ─────────────────────────────────────────────────────

const O_NOFOLLOW = fs.constants.O_NOFOLLOW || 0
const CREATE_EXCL = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW

function ensureDirChain(root, parts) {
    let cur = root
    for (const part of parts) {
        cur = path.join(cur, part)
        let st = null
        try {
            st = fs.lstatSync(cur)
        } catch (err) {
            if (err.code !== "ENOENT") throw err
        }
        if (!st) {
            try {
                fs.mkdirSync(cur, { mode: 0o755 })
            } catch (err) {
                if (err.code !== "EEXIST") throw err
            }
            st = fs.lstatSync(cur)
        }
        if (st.isSymbolicLink()) throw new ZipError("SYMLINK_IN_PATH", `Refusing to traverse symlink: ${cur}`)
        if (!st.isDirectory()) throw new ZipError("NOT_A_DIRECTORY", `Path exists and is not a directory: ${cur}`)
    }
    return cur
}

function assertInside(root, target) {
    const rel = path.relative(root, target)
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new ZipError("UNSAFE_PATH", `Resolved path escapes destination: ${target}`)
    }
}

function writeAll(fd, data, mtime) {
    try {
        let off = 0
        while (off < data.length) off += fs.writeSync(fd, data, off, data.length - off)
        if (mtime) fs.futimesSync(fd, mtime, mtime) // fd-based: cannot be redirected by a symlink
    } finally {
        fs.closeSync(fd)
    }
}

function writeFileSafe(dest, data, mode, overwrite, mtime) {
    if (!overwrite) {
        // O_EXCL + O_NOFOLLOW: fails if anything (including a dangling symlink) already exists.
        const fd = fs.openSync(dest, CREATE_EXCL, mode)
        writeAll(fd, data, mtime)
        return
    }

    let existing = null
    try {
        existing = fs.lstatSync(dest)
    } catch (err) {
        if (err.code !== "ENOENT") throw err
    }
    if (existing && existing.isDirectory()) {
        throw new ZipError("NOT_A_FILE", `Refusing to replace a directory with a file: ${dest}`)
    }

    // Write to a fresh temp file, then rename over the target. rename() replaces a
    // symlink itself rather than writing through it.
    const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.${crypto.randomBytes(8).toString("hex")}.tmp`)
    const fd = fs.openSync(tmp, CREATE_EXCL, mode)
    try {
        writeAll(fd, data, mtime)
        fs.renameSync(tmp, dest)
    } catch (err) {
        try {
            fs.unlinkSync(tmp)
        } catch {
            // already gone
        }
        throw err
    }
}

// ── Public: reader ─────────────────────────────────────────────────────────

export class SafeZip {
    #buf
    #records
    #byName
    #entries

    /**
     * @param {Buffer|Uint8Array} input  ZIP bytes (copied, so later mutation can't bypass validation)
     * @param {{ limits?: Partial<typeof DEFAULT_LIMITS> }} [options]
     */
    constructor(input, options = {}) {
        if (!(input instanceof Uint8Array)) throw new TypeError("SafeZip expects a Buffer or Uint8Array")
        const limits = resolveLimits(options.limits)
        if (input.length > limits.maxArchiveSize) {
            throw new ZipError("ARCHIVE_TOO_LARGE", `Archive is ${input.length} bytes (limit ${limits.maxArchiveSize})`)
        }
        this.#buf = Buffer.from(input)
        this.#records = parseArchive(this.#buf, limits)
        this.#byName = new Map(this.#records.map((r) => [r.name, r]))
        this.#entries = Object.freeze(this.#records.map((r) => r.pub))
    }

    /** Read a ZIP from disk, checking its size before reading it. */
    static fromFile(file, options = {}) {
        const limits = resolveLimits(options.limits)
        const fd = fs.openSync(file, "r")
        let buf
        try {
            const st = fs.fstatSync(fd)
            if (!st.isFile()) throw new ZipError("NOT_A_FILE", `Not a regular file: ${file}`)
            if (st.size > limits.maxArchiveSize) {
                throw new ZipError("ARCHIVE_TOO_LARGE", `Archive is ${st.size} bytes (limit ${limits.maxArchiveSize})`)
            }
            buf = Buffer.allocUnsafe(st.size)
            let off = 0
            while (off < st.size) {
                const n = fs.readSync(fd, buf, off, st.size - off, off)
                if (n === 0) break
                off += n
            }
            if (off !== st.size) throw new ZipError("READ_ERROR", "File changed while being read")
        } finally {
            fs.closeSync(fd)
        }
        return new SafeZip(buf, options)
    }

    /** Frozen list of entry descriptors. */
    get entries() {
        return this.#entries
    }

    getEntry(name) {
        const rec = this.#byName.get(name)
        return rec ? rec.pub : null
    }

    /** Returns the decompressed, size- and CRC-verified contents of a file entry. */
    readFile(nameOrEntry) {
        const name = typeof nameOrEntry === "string" ? nameOrEntry : nameOrEntry && nameOrEntry.name
        const rec = this.#byName.get(name)
        if (!rec) throw new ZipError("NOT_FOUND", `No such entry: ${name}`)
        return inflateEntry(this.#buf, rec)
    }

    readAsText(nameOrEntry, encoding = "utf8") {
        return this.readFile(nameOrEntry).toString(encoding)
    }

    /**
     * Extract entries under targetDir. Every file is decompressed and verified
     * (size, CRC-32) before the first one is written, so a corrupt archive
     * leaves nothing behind.
     * Tip: extract into a directory that untrusted processes cannot write to.
     *
     * @param {string} targetDir
     * @param {object} [opts]
     * @param {boolean} [opts.overwrite=false]          replace existing files (never through symlinks)
     * @param {boolean} [opts.preserveExecutable=false] keep the owner-exec bit (0755), nothing more
     * @param {boolean} [opts.preserveMtime=true]       apply entry timestamps
     * @param {'error'|'skip'} [opts.symlinks='error']  symlink entries are never created
     * @param {string} [opts.stripPrefix='']            extract only entries under this folder
     *                                                   ("name/"), without it; others are skipped
     * @returns {string[]} the paths written
     */
    extractAllTo(targetDir, opts = {}) {
        const { overwrite = false, preserveExecutable = false, preserveMtime = true, symlinks = "error", stripPrefix = "" } = opts
        if (symlinks !== "error" && symlinks !== "skip") throw new TypeError('symlinks must be "error" or "skip"')
        if (typeof stripPrefix !== "string" || (stripPrefix && !stripPrefix.endsWith("/"))) {
            throw new TypeError('stripPrefix must be a folder name ending with "/"')
        }

        // Pre-flight: refuse the whole archive before touching the disk.
        const selected = []
        for (const rec of this.#records) {
            if (rec.kind === "symlink" && symlinks === "error") {
                throw new ZipError("SYMLINK_ENTRY", `Archive contains a symlink: ${rec.name}`)
            }
            if (rec.kind === "special") {
                throw new ZipError("SPECIAL_FILE", `Archive contains a device/fifo/socket entry: ${rec.name}`)
            }
            if (rec.kind === "symlink") continue // skipped by option
            if (!rec.name.startsWith(stripPrefix) || rec.name === stripPrefix) continue
            const parts = stripPrefix ? rec.parts.slice(stripPrefix.split("/").length - 1) : rec.parts
            const data = rec.kind === "file" ? inflateEntry(this.#buf, rec) : null
            selected.push({ rec, parts, data })
        }

        fs.mkdirSync(targetDir, { recursive: true, mode: 0o755 })
        const root = fs.realpathSync(targetDir)
        const written = []

        for (const { rec, parts, data } of selected) {
            const dirParts = rec.kind === "directory" ? parts : parts.slice(0, -1)
            const dir = ensureDirChain(root, dirParts)
            if (rec.kind === "directory") continue

            const dest = path.join(dir, parts[parts.length - 1])
            assertInside(root, dest)

            const mode = preserveExecutable && rec.mode & 0o100 ? 0o755 : 0o644 // never suid/sgid/sticky
            writeFileSafe(dest, data, mode, overwrite, preserveMtime ? rec.mtime : null)
            written.push(dest)
        }
        return written
    }
}

// ── Public: writer ─────────────────────────────────────────────────────────

export class ZipWriter {
    #items = []
    #seen = new Set()
    #limits = resolveLimits()

    #claim(name) {
        const folded = name.normalize("NFC").toLowerCase()
        if (this.#seen.has(folded)) throw new ZipError("DUPLICATE_ENTRY", `Duplicate entry name: ${name}`)
        this.#seen.add(folded)
    }

    /**
     * @param {string} name
     * @param {string|Buffer|Uint8Array} data
     * @param {{ compress?: boolean, level?: number, mtime?: Date, executable?: boolean }} [opts]
     */
    addFile(name, data, opts = {}) {
        const v = validateEntryName(name, this.#limits)
        if (v.isDir) throw new ZipError("UNSAFE_PATH", "Use addDirectory() for directory entries")

        let buf
        if (typeof data === "string") buf = Buffer.from(data, "utf8")
        else if (data instanceof Uint8Array) buf = Buffer.from(data)
        else throw new TypeError("data must be a string, Buffer or Uint8Array")
        if (buf.length >= 0xffffffff) throw new ZipError("UNSUPPORTED", "Entries of 4 GiB or more need ZIP64")

        this.#claim(v.name)

        let method = METHOD_STORE
        let payload = buf
        if (opts.compress !== false && buf.length > 0) {
            const deflated = zlib.deflateRawSync(buf, { level: opts.level ?? 6 })
            if (deflated.length < buf.length) {
                method = METHOD_DEFLATE
                payload = deflated
            }
        }

        this.#items.push({
            nameBytes: Buffer.from(v.name, "utf8"),
            method,
            crc: crc32(buf),
            size: buf.length,
            payload,
            mtime: opts.mtime instanceof Date ? opts.mtime : new Date(),
            unixMode: opts.executable ? S_IFREG | 0o755 : S_IFREG | 0o644,
            isDir: false,
        })
        return this
    }

    addDirectory(name, opts = {}) {
        const v = validateEntryName(name.endsWith("/") ? name : `${name}/`, this.#limits)
        this.#claim(v.name)
        this.#items.push({
            nameBytes: Buffer.from(v.name, "utf8"),
            method: METHOD_STORE,
            crc: 0,
            size: 0,
            payload: Buffer.alloc(0),
            mtime: opts.mtime instanceof Date ? opts.mtime : new Date(),
            unixMode: S_IFDIR | 0o755,
            isDir: true,
        })
        return this
    }

    toBuffer() {
        if (this.#items.length >= 0xffff) throw new ZipError("UNSUPPORTED", "Too many entries without ZIP64")

        const chunks = []
        const central = []
        let offset = 0

        for (const it of this.#items) {
            const { date, time } = dateToDos(it.mtime)

            const local = Buffer.alloc(LOCAL_SIZE)
            local.writeUInt32LE(SIG_LOCAL, 0)
            local.writeUInt16LE(20, 4) // version needed
            local.writeUInt16LE(FLAG_UTF8, 6)
            local.writeUInt16LE(it.method, 8)
            local.writeUInt16LE(time, 10)
            local.writeUInt16LE(date, 12)
            local.writeUInt32LE(it.crc, 14)
            local.writeUInt32LE(it.payload.length, 18)
            local.writeUInt32LE(it.size, 22)
            local.writeUInt16LE(it.nameBytes.length, 26)
            local.writeUInt16LE(0, 28) // extra length

            const cd = Buffer.alloc(CENTRAL_SIZE)
            cd.writeUInt32LE(SIG_CENTRAL, 0)
            cd.writeUInt16LE((3 << 8) | 20, 4) // made by: Unix, spec 2.0
            cd.writeUInt16LE(20, 6)
            cd.writeUInt16LE(FLAG_UTF8, 8)
            cd.writeUInt16LE(it.method, 10)
            cd.writeUInt16LE(time, 12)
            cd.writeUInt16LE(date, 14)
            cd.writeUInt32LE(it.crc, 16)
            cd.writeUInt32LE(it.payload.length, 20)
            cd.writeUInt32LE(it.size, 24)
            cd.writeUInt16LE(it.nameBytes.length, 28)
            // extra len, comment len, disk start, internal attrs stay 0
            cd.writeUInt32LE(((it.unixMode << 16) | (it.isDir ? 0x10 : 0)) >>> 0, 38) // >>> 0 last: | makes it a signed int32
            cd.writeUInt32LE(offset, 42)

            chunks.push(local, it.nameBytes, it.payload)
            central.push(cd, it.nameBytes)
            offset += LOCAL_SIZE + it.nameBytes.length + it.payload.length
            if (offset >= 0xffffffff) throw new ZipError("UNSUPPORTED", "Archive too large without ZIP64")
        }

        const cdBuf = Buffer.concat(central)
        const eocd = Buffer.alloc(EOCD_SIZE)
        eocd.writeUInt32LE(SIG_EOCD, 0)
        eocd.writeUInt16LE(this.#items.length, 8)
        eocd.writeUInt16LE(this.#items.length, 10)
        eocd.writeUInt32LE(cdBuf.length, 12)
        eocd.writeUInt32LE(offset, 16)

        return Buffer.concat([...chunks, cdBuf, eocd])
    }
}
