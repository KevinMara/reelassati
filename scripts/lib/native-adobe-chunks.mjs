export function adobeChunks(bytes) {
  const groups = new Set([
    "Egg!",
    "Fold",
    "Item",
    "Sfdr",
    "Layr",
    "tdgp",
    "sspc",
    "tdbs",
    "list",
  ]);
  function chunks(start, end) {
    const nodes = [];
    for (let at = start; at < end;) {
      if (at + 8 > end) throw Error("Truncated Adobe chunk header");
      const tag = bytes.toString("latin1", at, at + 4);
      const size = bytes.readUInt32BE(at + 4);
      const from = at + 8,
        to = from + size;
      if (to > end) throw Error("Truncated Adobe chunk payload");
      const list = tag === "RIFX" || tag === "LIST";
      const type = list ? bytes.toString("latin1", from, from + 4) : tag;
      nodes.push({
        tag: type,
        data: bytes.subarray(from, to),
        children: list && groups.has(type) ? chunks(from + 4, to) : [],
      });
      at = to + (size % 2);
    }
    return nodes;
  }
  if (
    bytes.toString("latin1", 0, 4) !== "RIFX" ||
    bytes.toString("latin1", 8, 12) !== "Egg!"
  )
    throw Error("Unsupported Adobe project container");
  const end = 8 + bytes.readUInt32BE(4);
  if (end > bytes.length) throw Error("Truncated Adobe project");
  return chunks(12, end);
}
