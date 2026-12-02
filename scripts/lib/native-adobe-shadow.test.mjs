import test from "node:test";
import assert from "node:assert/strict";
import { restoreShadows } from "./native-adobe-shadow.mjs";

const diagnostic =
  "Card: 'Box' effect 'Drop Shadow' (ADBE Drop Shadow): the expression on parameter Opacity (ADBE Drop Shadow-0002) is not imported (the value is converted here)";
const report = { losses: [{ details: [diagnostic] }] };
const expression = 'thisComp.layer("Control Layer").effect("Stylize")(4)';
function chunk(tag, data) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([
    Buffer.from(tag),
    size,
    data,
    Buffer.alloc(data.length % 2),
  ]);
}
function container(type, ...children) {
  return chunk(
    type === "Egg!" ? "RIFX" : "LIST",
    Buffer.concat([Buffer.from(type), ...children])
  );
}
function scalar(tag, value) {
  const b = Buffer.alloc(8);
  b.writeDoubleBE(value);
  return chunk(tag, b);
}
function source(max) {
  return container(
    "Egg!",
    container(
      "Layr",
      chunk("Utf8", Buffer.from("Box")),
      chunk("tdmn", Buffer.from("ADBE Drop Shadow-0002\0")),
      container(
        "tdbs",
        scalar("tdum", 0),
        scalar("tduM", max),
        scalar("cdat", 60),
        chunk("Utf8", Buffer.from(expression))
      )
    )
  );
}
function graph() {
  const opacity = {
    uid: 12,
    match: "opacity",
    value: { t: "Scalar", v: (60 * 100) / 255 },
  };
  const layer = (name, group) => ({
    name,
    props: { children: [{ match: "effects", children: [group] }] },
  });
  const project = {
    items: {
      1: {
        id: 1,
        name: "Card",
        kind: {
          type: "Comp",
          layers: [
            layer("Box", {
              match: "ec.perspective.dropshadow",
              children: [opacity],
            }),
            layer("Control Layer", {
              name: "Stylize",
              kind: { effect: "Pseudo/196832" },
              children: [
                { match: "param2", value: { t: "Bool" } },
                { match: "param3", value: { t: "Color" } },
                { match: "param4", value: { t: "Scalar", v: 24 } },
              ],
            }),
          ],
        },
      },
    },
  };
  return { opacity, project };
}
test("restores the original shadow binding and maps its source index past the group header", () => {
  const { opacity, project } = graph();
  assert.equal(restoreShadows(project, source(255), report).length, 2);
  assert.equal(
    opacity.expr.text,
    '(thisComp.layer("Control Layer").effect("Stylize")(3)) * 100 / 255'
  );
});
test("rejects a shadow with different source units or unreported control ownership", () => {
  assert.throws(
    () => restoreShadows(graph().project, source(100), report),
    /source units/
  );
  const { project } = graph();
  project.items[1].kind.layers[0].name = "Other";
  assert.throws(
    () => restoreShadows(project, source(255), report),
    /Ambiguous/
  );
});
