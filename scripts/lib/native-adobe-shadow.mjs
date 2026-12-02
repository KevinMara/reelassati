import { adobeChunks } from "./native-adobe-chunks.mjs";
import { shadowDiagnostic } from "./native-adobe-controls.mjs";

export function restoreShadows(project, source, report) {
  const reported = report.losses.flatMap(loss =>
    loss.details.map(detail => shadowDiagnostic.exec(detail)).filter(Boolean)
  );
  if (!reported.length) return [];
  const bindings = [];
  function visit(nodes, layer) {
    for (const [index, node] of nodes.entries()) {
      if (node.tag === "Layr") {
        visit(
          node.children,
          node.children.find(n => n.tag === "Utf8")?.data.toString("utf8")
        );
        continue;
      }
      if (
        node.tag === "tdmn" &&
        node.data.toString("latin1").split("\0")[0] === "ADBE Drop Shadow-0002"
      ) {
        const prop = nodes[index + 1];
        const data = tag => prop?.children.find(n => n.tag === tag)?.data;
        const expression = data("Utf8")?.toString("utf8").trim();
        if (!expression) continue;
        const control =
          /^thisComp\.layer\("Control Layer"\)\.effect\("([^"]+)"\)\((\d+)\)$/.exec(
            expression
          );
        if (
          !layer ||
          !control ||
          prop.tag !== "tdbs" ||
          data("tduM")?.readDoubleBE() !== 255 ||
          data("tdum")?.readDoubleBE() !== 0 ||
          !data("cdat") ||
          prop.children.some(n => n.tag === "list")
        )
          throw Error("Unsupported shadow expression or source units");
        bindings.push({
          layer,
          expression,
          group: control[1],
          param: "param" + control[2],
          saved: data("cdat").readDoubleBE(),
        });
      }
      if (node.children.length) visit(node.children, layer);
    }
  }
  visit(adobeChunks(source));
  if (bindings.length !== reported.length)
    throw Error("Shadow expression count differs from source diagnostics");
  const repairs = reported.map(([, compName, layerName]) => {
    const comps = Object.values(project.items).filter(
      c => c.kind.type === "Comp" && c.name === compName
    );
    const layers =
      comps[0]?.kind.layers.filter(l => l.name === layerName) ?? [];
    const matching = bindings.filter(b => b.layer === layerName);
    if (comps.length !== 1 || layers.length !== 1 || matching.length !== 1)
      throw Error("Ambiguous shadow expression owner");
    const binding = matching[0];
    const effects = l =>
      l?.props.children.find(g => g.match === "effects")?.children ?? [];
    const controls = comps[0].kind.layers.filter(
      l => l.name === "Control Layer"
    );
    const params = effects(controls[0])
      .filter(g => g.name === binding.group)
      .flatMap(g => g.children.filter(p => p.match === binding.param));
    const shadows = effects(layers[0]).filter(
      g => g.match === "ec.perspective.dropshadow"
    );
    const opacity = shadows[0]?.children.find(p => p.match === "opacity");
    if (
      controls.length !== 1 ||
      params.length !== 1 ||
      params[0].value?.t !== "Scalar" ||
      shadows.length !== 1 ||
      opacity?.value?.t !== "Scalar" ||
      opacity.expr?.enabled ||
      opacity.keys?.length ||
      Math.abs(opacity.value.v - (binding.saved * 100) / 255) > 0.00001
    )
      throw Error("Imported shadow opacity differs from the original property");
    opacity.expr = {
      enabled: true,
      text: "(" + binding.expression + ") * 100 / 255",
    };
    return {
      kind: "source-shadow-opacity-expression",
      comp: comps[0].id,
      layer: layers[0].id,
      property: opacity.uid,
      source: binding.expression,
      sourceMax: 255,
      renderMax: 100,
    };
  });
  // The importer flattens pseudo-effect groups. Original match indices include
  // group headers; the expression host indexes only the surviving properties.
  for (const comp of Object.values(project.items).filter(
    c => c.kind.type === "Comp"
  )) {
    const ctl = comp.kind.layers.find(l => l.name === "Control Layer");
    const stylize = ctl?.props.children
      .find(g => g.match === "effects")
      ?.children.find(
        g => g.kind?.effect === "Pseudo/196832" && g.name === "Stylize"
      );
    if (!stylize) continue;
    const ordinal = new Map(stylize.children.map((p, i) => [p.match, i + 1]));
    function fix(group) {
      if (group.expr?.enabled) {
        const original = group.expr.text;
        const text = original.replace(
          /(thisComp\.layer\("Control Layer"\)\.effect\("Stylize"\))\((\d+)\)/g,
          (_, path, n) => {
            const index = ordinal.get("param" + n);
            if (!index) throw Error("Unknown Stylize controller index " + n);
            return path + "(" + index + ")";
          }
        );
        if (text !== original) {
          group.expr.text = text;
          repairs.push({
            kind: "source-stylize-index",
            property: group.uid,
            original,
            replacement: text,
          });
        }
      }
      group.children?.forEach(fix);
    }
    for (const layer of comp.kind.layers) fix(layer.props);
  }
  return repairs;
}
