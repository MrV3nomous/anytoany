function decodeXmlAttribute(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function resolvePackageTarget(target: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(decodeXmlAttribute(target));
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("\0") || decoded.includes("\\")) return null;
  const segments = (decoded.startsWith("/") ? decoded.slice(1) : `ppt/${decoded}`).split("/");
  const resolved: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!resolved.length) return null;
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  if (resolved[0]?.toLowerCase() !== "ppt") return null;
  return resolved.join("/");
}

export function getPresentationSlideOrder(
  presentationXml: string,
  relationshipsXml: string,
  availablePaths: string[],
): string[] {
  const available = new Set(availablePaths);
  const relationships = new Map<string, string>();
  for (const match of relationshipsXml.matchAll(/<Relationship\b([^>]*)\/?>/gi)) {
    const attributes = match[1];
    const id = attributes.match(/\bId=["']([^"']+)["']/i)?.[1];
    const target = attributes.match(/\bTarget=["']([^"']+)["']/i)?.[1];
    const type = attributes.match(/\bType=["']([^"']+)["']/i)?.[1] ?? "";
    const mode = attributes.match(/\bTargetMode=["']([^"']+)["']/i)?.[1] ?? "";
    if (!id || !target || mode.toLowerCase() === "external" || !type.endsWith("/slide")) continue;
    const resolved = resolvePackageTarget(target);
    if (resolved) relationships.set(id, resolved);
  }

  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const match of presentationXml.matchAll(/<p:sldId\b([^>]*)\/?>/gi)) {
    const relationshipId = match[1].match(/\br:id=["']([^"']+)["']/i)?.[1];
    const name = relationshipId ? relationships.get(relationshipId) : undefined;
    if (name && available.has(name) && !seen.has(name)) {
      seen.add(name);
      ordered.push(name);
    }
  }
  if (ordered.length) return ordered;

  return availablePaths
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort(
      (a, b) => Number(a.match(/slide(\d+)/i)?.[1] ?? 0) - Number(b.match(/slide(\d+)/i)?.[1] ?? 0),
    );
}
