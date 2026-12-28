/**
 * admin/functions/entities.js
 * Decodes the entities found in the HTML of a page.
 */

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0" }

/** &amp; → &, &#39; → ', &#x27; → '. Unknown entities are kept. */
export function decodeEntities(text) {
    return text.replace(/&(?:#(\d+)|#x([a-f\d]+)|(\w+));/gi, (entity, decimal, hex, name) => {
        if (name) return ENTITIES[name.toLowerCase()] ?? entity
        const code = decimal ? parseInt(decimal, 10) : parseInt(hex, 16)
        return code <= 0x10ffff ? String.fromCodePoint(code) : entity
    })
}
