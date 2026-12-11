export default function rehypeImageBase({ base = "/" } = {}) {
  const prefix = base.replace(/\/$/, "");
  return function visit(node) {
    const src = node.properties?.src;
    if (node.tagName === "img" && typeof src === "string" && src.startsWith("/") && !src.startsWith("//")) {
      node.properties.src = prefix + src;
    }
    node.children?.forEach(visit);
  };
}
