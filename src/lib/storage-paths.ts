const PUBLIC_IMAGES_MARKER = "/storage/v1/object/public/public_images/";
const PROXY_PUBLIC_IMAGES_PREFIX = "/storage/public_images/";

function normalizeBucketRelativePath(raw: string): string | null {
  let clean = raw.split("?")[0].split("#")[0].trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Keep original if percent-encoding is malformed
  }
  clean = clean.replace(/^\/+/, "");
  if (!clean) return null;
  const segments = clean.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) {
    return null;
  }
  return clean;
}

function getAllowedStorageHosts(explicitSupabaseUrl?: string | null): Set<string> {
  const hosts = new Set<string>(["dfeokmrfwgrufruieunh.supabase.co"]);
  const candidates = [
    explicitSupabaseUrl,
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_STORAGE_PUBLIC_BASE_URL,
    process.env.STORAGE_PUBLIC_BASE_URL,
  ];
  for (const envUrl of candidates) {
    if (!envUrl) continue;
    try {
      hosts.add(new URL(envUrl).hostname.toLowerCase());
    } catch {
      // Ignore malformed env URL
    }
  }
  return hosts;
}

/**
 * Extracts all unique relative storage paths inside the `public_images` bucket
 * found inside a single URL or an HTML/rich-text string (e.g. inline <img> tags).
 */
export function extractPublicImagePathsFromText(
  text: string | null | undefined,
  options?: { supabaseUrl?: string | null }
): string[] {
  if (!text || typeof text !== "string") return [];
  const trimmed = text.trim();
  if (!trimmed) return [];

  const found = new Set<string>();
  const allowedHosts = getAllowedStorageHosts(options?.supabaseUrl);

  const tryExtractFromUrlOrPath = (candidate: string) => {
    const raw = candidate.trim();
    if (!raw) return;

    if (raw.startsWith(PROXY_PUBLIC_IMAGES_PREFIX)) {
      const rel = normalizeBucketRelativePath(raw.slice(PROXY_PUBLIC_IMAGES_PREFIX.length));
      if (rel) found.add(rel);
      return;
    }

    if (raw.startsWith(PUBLIC_IMAGES_MARKER)) {
      const rel = normalizeBucketRelativePath(raw.slice(PUBLIC_IMAGES_MARKER.length));
      if (rel) found.add(rel);
      return;
    }

    if (/^https?:\/\//i.test(raw)) {
      const withoutHost = raw.replace(/^https?:\/\/[^/?#]+/i, "").split("?")[0].split("#")[0];
      let preNormPath = withoutHost;
      try {
        preNormPath = decodeURIComponent(withoutHost);
      } catch {
        // Ignore malformed percent-encoding
      }
      if (preNormPath.split("/").some((s) => s === "." || s === "..")) {
        return;
      }

      try {
        const parsed = new URL(raw);
        if (!allowedHosts.has(parsed.hostname.toLowerCase())) return;
        const idx = parsed.pathname.indexOf(PUBLIC_IMAGES_MARKER);
        if (idx >= 0) {
          const rel = normalizeBucketRelativePath(
            parsed.pathname.slice(idx + PUBLIC_IMAGES_MARKER.length)
          );
          if (rel) found.add(rel);
        }
      } catch {
        // Ignore malformed URLs
      }
    }
  };

  // Fast path if string itself is a single URL or proxy path
  tryExtractFromUrlOrPath(trimmed);

  // Also scan embedded URLs inside HTML attributes or rich text content
  const urlPattern =
    /(?:https?:\/\/[^\s"'<>)]+\/storage\/v1\/object\/public\/public_images\/[^\s"'<>)]+|\/storage\/(?:v1\/object\/public\/)?public_images\/[^\s"'<>)]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = urlPattern.exec(trimmed)) !== null) {
    tryExtractFromUrlOrPath(match[0]);
  }

  return Array.from(found);
}

/**
 * Recursively collects all `public_images` bucket relative paths from strings,
 * arrays, or nested objects (e.g., `gallery`, `form_schema`, `kabinet` JSON, `responses`).
 */
export function collectPublicImagePathsFromUnknown(
  input: unknown,
  options?: { supabaseUrl?: string | null },
  visited = new Set<unknown>(),
  out = new Set<string>()
): string[] {
  if (input === null || input === undefined) {
    return Array.from(out);
  }

  if (typeof input === "string") {
    for (const p of extractPublicImagePathsFromText(input, options)) {
      out.add(p);
    }
    return Array.from(out);
  }

  if (typeof input !== "object") {
    return Array.from(out);
  }

  if (visited.has(input)) {
    return Array.from(out);
  }
  visited.add(input);

  if (Array.isArray(input)) {
    for (const item of input) {
      collectPublicImagePathsFromUnknown(item, options, visited, out);
    }
  } else {
    for (const val of Object.values(input as Record<string, unknown>)) {
      collectPublicImagePathsFromUnknown(val, options, visited, out);
    }
  }

  return Array.from(out);
}

/**
 * Encodes each path segment of a relative storage key while preserving `/`.
 */
export function encodeStoragePath(relativePath: string): string {
  return relativePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Builds the domain-independent proxy URL (`/storage/public_images/<path>`)
 * served via `next.config.ts` rewrite so database records stay portable across
 * Supabase projects or external S3/R2 storage providers.
 */
export function toPublicStorageProxyUrl(relativePath: string): string {
  const normalized = normalizeBucketRelativePath(relativePath);
  if (!normalized) {
    throw new Error("Invalid storage relative path");
  }
  return `${PROXY_PUBLIC_IMAGES_PREFIX}${encodeStoragePath(normalized)}`;
}

/**
 * Normalizes an own `public_images` storage URL (full Supabase public URL or proxy path)
 * into `/storage/public_images/<relativePath>`. Leaves third-party URLs unchanged.
 */
export function normalizePublicImageUrlToProxy(
  urlString: string,
  options?: { supabaseUrl?: string | null }
): string {
  const trimmed = urlString.trim();
  if (!trimmed) return urlString;

  const paths = extractPublicImagePathsFromText(trimmed, options);
  if (paths.length === 1) {
    const allowedHosts = getAllowedStorageHosts(options?.supabaseUrl);
    if (
      trimmed.startsWith(PROXY_PUBLIC_IMAGES_PREFIX) ||
      trimmed.startsWith(PUBLIC_IMAGES_MARKER)
    ) {
      return toPublicStorageProxyUrl(paths[0]);
    }
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (
          allowedHosts.has(parsed.hostname.toLowerCase()) &&
          parsed.pathname.includes(PUBLIC_IMAGES_MARKER) &&
          !hasDotTraversalSegment(trimmed)
        ) {
          return toPublicStorageProxyUrl(paths[0]);
        }
      } catch {
        return urlString;
      }
    }
  }

  return urlString;
}

/**
 * Rewrites ONLY full Supabase URLs (direct or `/storage/v1/object/public/public_images/...`)
 * into canonical `/storage/public_images/<relativePath>` URLs inside strings or objects.
 */
export function normalizeLegacyPublicImageUrlsToProxyInUnknown<T>(
  input: T,
  pathMapOverride?: ReadonlyMap<string, string>,
  options?: { supabaseUrl?: string | null }
): { changed: boolean; value: T } {
  const allowedHosts = getAllowedStorageHosts(options?.supabaseUrl);
  const fullUrlPattern =
    /(https?:\/\/[^\s"'<>)]+\/storage\/v1\/object\/public\/public_images\/[^\s"'<>)]+|\/storage\/v1\/object\/public\/public_images\/[^\s"'<>)]+)/gi;

  const visit = (val: unknown): { changed: boolean; value: unknown } => {
    if (val === null || val === undefined) return { changed: false, value: val };
    if (typeof val === "string") {
      let changed = false;
      const rewritten = val.replace(fullUrlPattern, (match) => {
        if (hasDotTraversalSegment(match)) return match;
        if (/^https?:\/\//i.test(match)) {
          try {
            const parsed = new URL(match);
            if (!allowedHosts.has(parsed.hostname.toLowerCase())) return match;
          } catch {
            return match;
          }
        }
        const extracted = extractPublicImagePathsFromText(match, options);
        if (extracted.length !== 1) return match;
        const targetRel = pathMapOverride?.get(extracted[0]) || extracted[0];
        const nextUrl = toPublicStorageProxyUrl(targetRel);
        if (nextUrl !== match) changed = true;
        return nextUrl;
      });
      return { changed, value: rewritten };
    }
    if (typeof val !== "object") return { changed: false, value: val };
    if (Array.isArray(val)) {
      let anyChanged = false;
      const mapped = val.map((item) => {
        const res = visit(item);
        if (res.changed) anyChanged = true;
        return res.value;
      });
      return anyChanged ? { changed: true, value: mapped } : { changed: false, value: val };
    }
    let anyChanged = false;
    const nextObj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const res = visit(v);
      if (res.changed) anyChanged = true;
      nextObj[k] = res.value;
    }
    return anyChanged ? { changed: true, value: nextObj } : { changed: false, value: val };
  };

  const out = visit(input);
  return { changed: out.changed, value: out.value as T };
}

function hasDotTraversalSegment(rawUrlOrPath: string): boolean {
  const withoutSchemeAndQuery = rawUrlOrPath
    .replace(/^https?:\/\/[^/?#]+/i, "")
    .split("?")[0]
    .split("#")[0];
  let decoded = withoutSchemeAndQuery;
  try {
    decoded = decodeURIComponent(withoutSchemeAndQuery);
  } catch {
    // Keep raw value when percent-encoding is malformed
  }
  return decoded.split("/").some((segment) => segment === "." || segment === "..");
}

/**
 * Collects bucket-relative `public_images` paths that are currently referenced via
 * legacy full/direct storage URLs (not yet using `/storage/public_images/...`).
 */
export function collectLegacySupabasePublicImagePathsFromUnknown(
  input: unknown,
  options?: { supabaseUrl?: string | null },
  visited = new Set<unknown>(),
  out = new Set<string>()
): string[] {
  if (input === null || input === undefined) return Array.from(out);

  if (typeof input === "string") {
    const allowedHosts = getAllowedStorageHosts(options?.supabaseUrl);
    const legacyPattern =
      /(?:https?:\/\/[^\s"'<>)]+\/storage\/v1\/object\/public\/public_images\/[^\s"'<>)]+|\/storage\/v1\/object\/public\/public_images\/[^\s"'<>)]+)/gi;
    let match: RegExpExecArray | null;
    while ((match = legacyPattern.exec(input)) !== null) {
      const candidate = match[0];
      if (hasDotTraversalSegment(candidate)) continue;
      if (/^https?:\/\//i.test(candidate)) {
        try {
          if (!allowedHosts.has(new URL(candidate).hostname.toLowerCase())) continue;
        } catch {
          continue;
        }
      }
      for (const p of extractPublicImagePathsFromText(candidate, options)) {
        out.add(p);
      }
    }
    return Array.from(out);
  }

  if (typeof input !== "object" || visited.has(input)) {
    return Array.from(out);
  }
  visited.add(input);

  if (Array.isArray(input)) {
    for (const item of input) {
      collectLegacySupabasePublicImagePathsFromUnknown(item, options, visited, out);
    }
  } else {
    for (const val of Object.values(input as Record<string, unknown>)) {
      collectLegacySupabasePublicImagePathsFromUnknown(val, options, visited, out);
    }
  }

  return Array.from(out);
}

/**
 * Rewrites bucket-relative paths of `public_images` URLs inside a string
 * (direct Supabase public URLs, proxy URLs, or inline HTML `<img>` tags).
 */
export function replacePublicImagePathsInText(
  text: string,
  pathMap: ReadonlyMap<string, string>,
  options?: { supabaseUrl?: string | null; preferProxy?: boolean }
): { changed: boolean; value: string } {
  if (!text || pathMap.size === 0) {
    return { changed: false, value: text };
  }

  const allowedHosts = getAllowedStorageHosts(options?.supabaseUrl);
  const rewritePattern = options?.preferProxy
    ? /(https?:\/\/[^\s"'<>)]+\/storage\/v1\/object\/public\/public_images\/|\/storage\/(?:v1\/object\/public\/)?public_images\/)([^\s"'<>)?#]+)(?:[?#][^\s"'<>)]*)?/gi
    : /(https?:\/\/[^\s"'<>)]+\/storage\/v1\/object\/public\/public_images\/|\/storage\/(?:v1\/object\/public\/)?public_images\/)([^\s"'<>)?#]+)/gi;

  let changed = false;
  const nextValue = text.replace(rewritePattern, (fullMatch, prefix: string, rawRel: string) => {
    if (hasDotTraversalSegment(fullMatch)) {
      return fullMatch;
    }

    if (/^https?:\/\//i.test(prefix)) {
      try {
        const parsedPrefix = new URL(prefix);
        if (!allowedHosts.has(parsedPrefix.hostname.toLowerCase())) {
          return fullMatch;
        }
      } catch {
        return fullMatch;
      }
    }

    const normalizedRel = normalizeBucketRelativePath(rawRel);
    if (!normalizedRel) return fullMatch;

    const replacementRel = pathMap.get(normalizedRel);
    if (!replacementRel) {
      return fullMatch;
    }

    const nextUrl = options?.preferProxy
      ? toPublicStorageProxyUrl(replacementRel)
      : `${prefix}${encodeStoragePath(replacementRel)}`;

    if (nextUrl === fullMatch) {
      return fullMatch;
    }

    changed = true;
    return nextUrl;
  });

  return { changed, value: nextValue };
}

/**
 * Recursively rewrites `public_images` storage paths across strings, arrays, and plain objects.
 */
export function replacePublicImagePathsInUnknown<T>(
  input: T,
  pathMap: ReadonlyMap<string, string>,
  options?: { supabaseUrl?: string | null; preferProxy?: boolean }
): { changed: boolean; value: T } {
  if (input === null || input === undefined || pathMap.size === 0) {
    return { changed: false, value: input };
  }

  if (typeof input === "string") {
    const res = replacePublicImagePathsInText(input, pathMap, options);
    return { changed: res.changed, value: res.value as unknown as T };
  }

  if (typeof input !== "object") {
    return { changed: false, value: input };
  }

  if (Array.isArray(input)) {
    let anyChanged = false;
    const mapped = input.map((item) => {
      const child = replacePublicImagePathsInUnknown(item, pathMap, options);
      if (child.changed) anyChanged = true;
      return child.value;
    });
    return anyChanged
      ? { changed: true, value: mapped as unknown as T }
      : { changed: false, value: input };
  }

  const record = input as Record<string, unknown>;
  let anyChanged = false;
  const nextRecord: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(record)) {
    const child = replacePublicImagePathsInUnknown(val, pathMap, options);
    if (child.changed) anyChanged = true;
    nextRecord[key] = child.value;
  }

  return anyChanged
    ? { changed: true, value: nextRecord as T }
    : { changed: false, value: input };
}
