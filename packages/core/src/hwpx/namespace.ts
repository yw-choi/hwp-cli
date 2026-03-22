/** HWPX XML namespace utilities */

/** Well-known HWPX namespace URIs */
export const NS = {
  HEAD: 'http://www.hancom.co.kr/hwpml/2011/head',
  PARA: 'http://www.hancom.co.kr/hwpml/2011/paragraph',
  CORE: 'http://www.hancom.co.kr/hwpml/2011/core',
  OPF: 'http://www.hancom.co.kr/hwpml/2011/opf',
  VERSION: 'http://www.hancom.co.kr/hwpml/2011/version',
  MANIFEST: 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0',
} as const;

/** Map from URI to a canonical short prefix for writing */
export const URI_TO_PREFIX: Record<string, string> = {
  [NS.HEAD]: 'hh',
  [NS.PARA]: 'hp',
  [NS.CORE]: 'hc',
  [NS.OPF]: 'opf',
  [NS.VERSION]: 'hv',
  [NS.MANIFEST]: 'manifest',
};

/**
 * Given a parsed XML node array (fast-xml-parser preserveOrder mode),
 * extract the namespace prefix → URI map from the root element's attributes.
 */
export function extractNamespaces(
  rootAttrs: Record<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(rootAttrs)) {
    if (key === 'xmlns') {
      map.set('', value);
    } else if (key.startsWith('xmlns:')) {
      map.set(key.slice(6), value);
    }
  }
  return map;
}

/**
 * Resolve a prefixed tag name to { uri, localName } using a prefix→URI map.
 */
export function resolveTag(
  tagName: string,
  prefixMap: Map<string, string>,
): { uri: string; localName: string } {
  const colonIdx = tagName.indexOf(':');
  if (colonIdx === -1) {
    return { uri: prefixMap.get('') ?? '', localName: tagName };
  }
  const prefix = tagName.slice(0, colonIdx);
  const localName = tagName.slice(colonIdx + 1);
  return { uri: prefixMap.get(prefix) ?? '', localName };
}

/**
 * Find the prefix used for a given namespace URI in a prefix map.
 */
export function findPrefix(
  uri: string,
  prefixMap: Map<string, string>,
): string | undefined {
  for (const [prefix, nsUri] of prefixMap) {
    if (nsUri === uri) return prefix;
  }
  return undefined;
}

/**
 * Build a qualified tag name from a namespace URI and local name,
 * using the provided prefix map. Falls back to canonical prefixes.
 */
export function qualifyTag(
  uri: string,
  localName: string,
  prefixMap: Map<string, string>,
): string {
  const prefix = findPrefix(uri, prefixMap) ?? URI_TO_PREFIX[uri];
  if (!prefix) return localName;
  return `${prefix}:${localName}`;
}
