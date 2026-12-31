import { describe, expect, it } from "vitest";
import { encodeReferenceBrief } from "../contracts/reference-brief";
import { DatabaseSync } from "node:sqlite";
import type { EditProject } from "../contracts/workspace";
import type { SharedMediaCatalogItem } from "../contracts/shared-media-catalog";
import {
  catalogCandidateContext,
  sharedCatalogPool,
  type CatalogEnvironment,
} from "./shared-media-catalog";
import { catalogVisualEvidence } from "./catalog-visual-evidence";
import {
  catalogIntent,
  candidateScore,
  colorPenalty,
} from "./catalog-retrieval";

const context = (source: string, style = "") => ({
  sourceText: [source],
  styleText: [style],
  aspectRatio: "9:16",
});
const luts = [
  "Night color",
  "Sport color",
  "Travel",
  "Nature color",
  "Cool color",
  "Clean commercial looks",
  "Cinematic contrast",
  "Warm",
  "Street color",
  "Retro tones",
  "Black and white",
];
function ranked(source: string, style = "", direction = "") {
  const intent = catalogIntent(direction, context(source, style));
  return luts
    .map(group => ({
      group,
      ...candidateScore(
        intent,
        "lut",
        group + " 001",
        group,
        group + " 001 color lut"
      ),
    }))
    .filter(a => a.priority >= 0)
    .sort((a, b) => b.score - a.score)
    .map(a => a.group);
}
describe("creative intent", () => {
  it("finds the requested film gate geometry in English and Italian without pinning a description", () => {
    const left = "clean left film gate perforation analog frame";
    const inset =
      "inset film gate small rectangular aperture left perforation analog frame";
    const grain = "analog light film grain old cartridge frame";
    const score = (request: string, index: string) =>
      candidateScore(
        catalogIntent(request),
        "video",
        "Texture 002",
        "Film textures",
        index
      );
    for (const [request, expected, other] of [
      ["Inset film gate with a small rectangular aperture", inset, left],
      ["Cornice di pellicola con apertura rettangolare interna", inset, left],
      ["Analog film gate with a clean perforation on the left", left, grain],
      ["Pellicola analogica con perforazione pulita a sinistra", left, grain],
    ]) {
      const pick = score(request, expected);
      expect(pick.priority).toBe(1);
      expect(pick.score).toBeGreaterThan(score(request, other).score);
    }
    for (const prompt of [
      "Film the airport gate",
      "Apertura interna a sinistra",
      "Film di apertura",
      "Senza cornice di pellicola",
    ])
      expect(catalogIntent(prompt).hints.video.has("gate")).toBe(false);
    expect(
      catalogIntent("", context("Film gate on a sign")).hints.video.has("gate")
    ).toBe(false);
  });
  it("uses a directly requested street sound ahead of generic traffic, without pinning a recording", () => {
    const score = (request: string, index: string) =>
      candidateScore(
        catalogIntent(request, context("Traffic on a city street")),
        "audio",
        "Clip",
        "Sounds",
        index
      );
    const pass = "urban street ambience with a car passing and distant traffic";
    const general = "urban car traffic street engine tire noise on a city road";
    const skid =
      "street car engine city traffic tire screech strong acceleration";
    const horn = "city street car horn traffic warning";
    for (const prompt of [
      "A car passing by on a city street",
      "Passing cars",
      "Car pass-by",
      "Un’auto di passaggio su una strada di città",
      "Automobili che passano",
      "Add the sound of cars passing",
      "Aggiungi il suono delle auto che passano",
      "Usa il suono del passaggio delle auto",
      "Please add a passing car sound",
      "Passaggio di un'auto",
      "Macchine di passaggio",
      "Il suono delle auto che passano",
    ]) {
      const match = score(prompt, pass);
      expect(match.priority).toBe(1);
      expect(match.score, prompt).toBeGreaterThan(score(prompt, general).score);
      expect(match.score, prompt).toBeGreaterThan(score(prompt, skid).score);
      expect(match.score, prompt).toBeGreaterThan(score(prompt, horn).score);
      expect(score(prompt, [pass, pass, pass, pass].join(" ")).score).toBe(
        match.score
      );
    }
    const race =
      "race car passing traffic city street engine noise effect strong";
    const ordinary =
      "car passing traffic city street engine noise ambience moderate";
    expect(score("cars passing by", ordinary).score).toBeGreaterThan(
      score("cars passing by", race).score
    );
    expect(score("clacson", horn + " effect moderate").score).toBeGreaterThan(
      score("clacson", horn + " ambience moderate").score
    );
    for (const prompt of [
      "tire screech",
      "tires screeching",
      "sgommata",
      "stridio delle gomme",
      "Add the sound of tyres screeching",
      "Aggiungi una sgommata",
    ])
      expect(score(prompt, skid).score, prompt).toBeGreaterThan(
        score(prompt, pass).score
      );
    for (const prompt of [
      "car horn",
      "clacson",
      "Clacson al passaggio di un'auto",
      "Add a car horn",
      "Aggiungi il clacson di una macchina",
    ])
      expect(score(prompt, horn).score, prompt).toBeGreaterThan(
        score(prompt, pass).score
      );
  });
  it("leaves ambiguous sound requests, names and the other media families alone", () => {
    const ordinary = "car passing city street noise";
    const loose = "noise city passing street car";
    for (const prompt of [
      "",
      "car",
      "Auto-edit",
      "Traffic",
      "car passing a test",
      "Passaggio a livello",
      "No cars passing",
      "Auto di passaggio senza suoni",
      "Tieni solo il suono originale",
      "Cars passing, no effects",
      "racing car passing by",
      "car passing with siren",
      "Add a passing car",
      "Aggiungi una macchina di passaggio",
      "Add a passing car sound, keep it restrained",
      "Aggiungi il suono di una macchina XY che passa",
      "Do not add a car horn",
      "Non usare il suono delle auto che passano",
      "car passing 029",
      "Il passaggio di un'auto XY",
      "Cars and a passing train",
    ]) {
      const input = catalogIntent(
        prompt,
        context("Passing cars", "Cars passing")
      );
      expect(input.roadSound, prompt).toBeUndefined();
      const assess = (index: string) =>
        candidateScore(input, "audio", "Sample 001", "Sounds", index);
      expect(assess(ordinary), prompt).toEqual(assess(loose));
    }
    const input = catalogIntent("Cars passing");
    for (const kind of ["image", "video", "lut"] as const) {
      const score = (index: string) =>
        candidateScore(input, kind, "Scene", "Scenes", index);
      expect(score(ordinary)).toEqual(score(loose));
    }
    expect(
      candidateScore(
        catalogIntent("Use Sample 019 for passing cars"),
        "audio",
        "Sample 019",
        "Sounds",
        ""
      ).priority
    ).toBe(3);
    expect(
      candidateScore(
        catalogIntent("Avoid Sample 019"),
        "audio",
        "Sample 019",
        "Sounds",
        ordinary
      ).priority
    ).toBe(-1);
  });
  it("finds scene-specific treatments despite language, without inferring denied objects", () => {
    for (const text of [
      "montagne in mezzo alle nuvole; nessun testo, volto o dimostrazione.",
      "mountains surrounded by clouds, no faces or demonstration",
      "montañas con nubes",
    ]) {
      const picks = ranked(text);
      expect(picks.slice(0, 2)).toContain("Nature color");
      expect(picks.slice(0, 2)).not.toContain("Clean commercial looks");
      expect(catalogIntent("", context(text)).color.face).toBe(false);
    }
    expect(
      ranked("Intervista in primo piano con un volto ben illuminato")[0]
    ).toBe("Clean commercial looks");
    expect(ranked("Tre auto d'epoca in strada").slice(0, 3)).toEqual(
      expect.arrayContaining(["Street color", "Retro tones"])
    );
    expect(ranked("A running athlete in a stadium").slice(0, 2)).toContain(
      "Sport color"
    );
    expect(ranked("Fresh snow falling at night").slice(0, 4)).toContain(
      "Cool color"
    );
    expect(ranked("")).toEqual(
      ranked("Source footage. Audio not verified. No mountain, night or face.")
    );
  });
  it("prioritizes actual instructions and style over scene hints, names and denials use token boundaries", () => {
    expect(ranked("Interview", "bianco e nero")[0]).toBe("Black and white");
    expect(ranked("sunny mountain", "cool", "Warm 001")[0]).toBe("Warm");
    expect(
      ranked("night", "", "Avoid Night color; use Cool color")
    ).not.toContain("Night color");
    expect(
      candidateScore(
        catalogIntent("Film grain 0230"),
        "video",
        "Film grain 023",
        "Film grain",
        "grain"
      ).priority
    ).not.toBe(3);
    const intent = catalogIntent("", context("Intervista", "warm"));
    expect(intent.color.temperature).toBe(1);
    expect(
      candidateScore(intent, "lut", "Warmth 001", "Warmth", "warmth").priority
    ).toBe(0);
  });
  it("uses bilingual preview and listening evidence, even late in a long project", () => {
    const intent = catalogIntent(
      "",
      context("clip ".repeat(1200) + "palloncino. Suona un campanello.")
    );
    for (const [kind, text] of [
      ["image", "blue balloon diagram"],
      ["audio", "soft bell ring"],
    ] as const) {
      const hit = candidateScore(intent, kind, "Variant", "Examples", text);
      expect(hit.score).toBeGreaterThan(
        candidateScore(intent, kind, "Variant", "Examples", "loud impact").score
      );
      expect(hit.score).toBe(
        candidateScore(
          intent,
          kind,
          "Variant",
          "Examples",
          (text + " ").repeat(20)
        ).score
      );
    }
  });
  it("ignores unobserved, cut, muted and hidden content separately and honors the selected timeline range", () => {
    const obs = (
      start: number,
      end: number,
      visualEvidence: string,
      audioEvidence: string,
      confidence: number | null = 0.9
    ) => ({ start, end, visualEvidence, audioEvidence, confidence });
    const clip = {
      id: "cut",
      track: "video",
      assetId: "a",
      start: 0,
      duration: 3,
      inPoint: 4,
      outPoint: 10,
      speed: 2,
      muted: true,
    };
    const p = {
      clips: [
        clip,
        { ...clip, id: "b", assetId: "b", hidden: true, muted: false, lane: 2 },
      ],
      duration: 3,
      aspectRatio: "9:16",
      sourceReviews: [
        {
          assetId: "a",
          reviewedAt: "2026-01",
          observations: [obs(6, 8, "old", "")],
        },
        {
          assetId: "a",
          reviewedAt: "2026-02",
          observations: [
            obs(0, 4, "out", ""),
            obs(4, 6, "early", ""),
            obs(6, 8, "picture", "muted", null),
            obs(6, 8, "guess", "", 0.1),
            obs(8, 10, "late", ""),
          ],
        },
        {
          assetId: "b",
          reviewedAt: "2026-02",
          observations: [obs(6, 8, "hidden", "heard")],
        },
        {
          assetId: "deleted",
          reviewedAt: "2026-02",
          observations: [obs(6, 8, "detached", "")],
        },
      ],
      sourceSpeech: [
        {
          assetId: "b",
          segments: [
            {
              start: 4,
              end: 10,
              text: "before voice after",
              words: [
                { text: "before", start: 4, end: 5 },
                { text: "voice", start: 6, end: 7 },
                { text: "after", start: 8, end: 9 },
              ],
            },
          ],
        },
      ],
      transcript: [
        { id: "t", start: 1, end: 2, sourceClipId: "cut", text: "muted words" },
      ],
    } as unknown as EditProject;
    const window = { start: 1, end: 2 };
    expect(catalogCandidateContext(p, window).sourceText).toEqual([
      "picture",
      "heard",
      "voice",
    ]);
    p.trackSettings = [{ kind: "video", number: 2, gain: 0 }];
    expect(catalogCandidateContext(p, window).sourceText).toEqual(["picture"]);
    p.trackSettings = [
      { kind: "video", number: 2, soloPicture: true },
      { kind: "video", number: 1, soloSound: true },
    ];
    expect(catalogCandidateContext(p, window).sourceText).toEqual([]);
  });
});

const makeLook = (id: number, group: string) => {
  const h = id.toString(16).padStart(24, "0").padEnd(64, "0");
  return {
    id: "stock-" + h.slice(0, 24),
    name: group + " " + String(id).padStart(3, "0"),
    designId: "design-" + id,
    group,
    tags: ["lut"],
    kind: "lut",
    variant: "3D",
    duration: 0,
    media: {
      file: "media/" + h + ".cube",
      sha256: h,
      bytes: 8,
      contentType: "application/x-cube",
    },
    lut: { dimension: 3, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1] },
    license: "platform-licensed",
    credits: 0,
  } as SharedMediaCatalogItem;
};
function measured(l: SharedMediaCatalogItem, extreme: boolean) {
  const lut = {
    neutralCurve: Array.from({ length: 17 }, (_, i) => [
      i / 16,
      i / 16,
      i / 16,
    ]),
    colorSamples: Array.from({ length: 9 }, () => ({
      input: [0.72, 0.48, 0.35],
      output: extreme ? [0.01, 0.1, 0.9] : [0.72, 0.48, 0.35],
    })),
    clippedSamples: 0,
    gridSamples: 8,
    coverage: "measured-lut" as const,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
  };
  return {
    schemaVersion: 1,
    catalogId: l.id,
    mediaSha256: l.media.sha256,
    kind: l.kind,
    duration: 0,
    lut,
  };
}
describe("verified catalog choices", () => {
  it("retains a precise request while avoiding an extreme measured skin shift in automatic mode", () => {
    const c = catalogIntent("", context("A presenter")).color;
    const bad = measured(makeLook(1, "Natural"), true).lut;
    const ok = measured(makeLook(2, "Warm"), false).lut;
    expect(colorPenalty(c, bad)).toBeGreaterThan(colorPenalty(c, ok));
    expect(colorPenalty(catalogIntent("").color, bad)).toBe(0);
  });
  it("refills failed evidence from the same ranked family and excludes invalid IDs from model input", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(
        "CREATE TABLE shared_media_catalog(id TEXT PRIMARY KEY,name,group_name,design_id,kind,search_text,payload,status); CREATE TABLE shared_catalog_evidence(id TEXT PRIMARY KEY,media_sha,sample_sha,evidence_ready,sound_reviewed)"
      );
      const insert = db.prepare(
        "INSERT INTO shared_media_catalog VALUES(?,?,?,?,?,?,?,'ready')"
      );
      for (let i = 1; i <= 86; i++) {
        const l = makeLook(i, luts[i % luts.length]);
        insert.run(
          l.id,
          l.name,
          l.group,
          l.designId,
          l.kind,
          l.name.toLowerCase(),
          JSON.stringify(l)
        );
      }
      const objects = new Map<string, string>();
      const env = {
        DB: {
          prepare: (query: string) => ({
            bind: (...args: string[]) => ({
              all: async () => ({ results: db.prepare(query).all(...args) }),
            }),
          }),
        },
        BUCKET: {
          get: async (key: string) => {
            const s = objects.get(key);
            return s ? { size: s.length, body: new Response(s).body } : null;
          },
        },
      } as unknown as CatalogEnvironment;
      const pool = await sharedCatalogPool(
        env,
        "",
        [],
        context("Intervista a un atleta")
      );
      expect(pool.candidates).toHaveLength(60);
      expect(pool.reserve).toHaveLength(12);
      const put = (item: SharedMediaCatalogItem, extreme = false) =>
        objects.set(
          "catalog-evidence/v1/" + item.media.sha256 + ".json",
          JSON.stringify(measured(item, extreme))
        );
      for (const [i, l] of pool.candidates.entries())
        if (i !== 3) put(l, i === 0);
      put(pool.reserve[1]);
      const result = await catalogVisualEvidence(
        env,
        pool,
        new AbortController().signal
      );
      expect(result.items).toHaveLength(60);
      expect(result.items[0].id).toBe(pool.candidates[1].id);
      expect(result.retrieval.unavailable).toEqual([
        pool.candidates[3].id,
        pool.reserve[0].id,
      ]);
      expect(result.retrieval.replacements).toEqual([
        { rejected: pool.candidates[3].id, selected: pool.reserve[1].id },
      ]);
      expect(result.retrieval.considered).toHaveLength(62);
      expect(JSON.stringify(result.parts)).not.toContain(pool.candidates[3].id);
      expect(JSON.stringify(result.parts)).not.toContain(pool.reserve[0].id);
      expect(JSON.stringify(result.parts)).toContain(pool.reserve[1].id);
      const named = await sharedCatalogPool(
        env,
        pool.candidates[0].name,
        [],
        context("Intervista")
      );
      const selected = await catalogVisualEvidence(
        env,
        named,
        new AbortController().signal
      );
      expect(selected.items[0].id).toBe(pool.candidates[0].id);
      const family = await sharedCatalogPool(env, pool.candidates[0].group);
      expect(family.pinned.size).toBe(0);
      expect(named.pinned.has(pool.candidates[0].id)).toBe(true);
      const off = await sharedCatalogPool(env, "", [pool.candidates[3].id], {
        ...context(""),
        includeCatalogMedia: false,
      });
      expect(off.reserve).toHaveLength(0);
      expect(
        (await catalogVisualEvidence(env, off, new AbortController().signal))
          .items
      ).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});

describe("stock direction belongs to the current request", () => {
  const title = "Clean left film gate · sustained";
  const family = "Film gates";
  const base = { aspectRatio: "9:16", clips: [], duration: 5 };
  const lookup = (project: unknown, request = "") =>
    catalogIntent(request, catalogCandidateContext(project as EditProject));
  const score = (intent: ReturnType<typeof catalogIntent>) =>
    candidateScore(intent, "video", title, family, title);
  const saved = (name: string) => ({
    ...base,
    editStyleTemplate: { name, profile: { traits: { color: "warm" } } },
  });
  const direction = (...selectedAspects: string[]) => ({
    ...base,
    referenceStyleBrief: encodeReferenceBrief({
      version: 1,
      source: { assetId: "donor", clock: "source", duration: 12 },
      selectedAspects,
      summary: "Car and engine. " + title,
    }),
  });
  it("uses the color trait, independent of title or vehicle words in the display name", () => {
    const target = lookup(saved("Archive"));
    expect(target.color.temperature).toBe(1);
    expect(lookup(saved("Auto " + title))).toEqual(target);
    expect(lookup(saved("No " + title), title)).toEqual(lookup(saved("Archive"), title));
  });
  it("keeps a pacing or captions reference out of stock search", () => {
    const neutral = lookup(base);
    for (const keys of [["Cut pacing"], ["Caption treatment"], ["Cut pacing", "Caption treatment"]])
      expect(lookup(direction(...keys))).toEqual(neutral);
  });
  it("uses selected graphic examples as hints without making their labels into instructions", () => {
    const project = direction("Transitions and graphics");
    expect(score(lookup(project)).priority).toBe(1);
    expect(score(lookup(project, title)).priority).toBe(3);
    expect(score(lookup(project, "Avoid " + title)).priority).toBe(-1);
    expect(lookup({ ...project, ...saved("Archive") })).toEqual(lookup(saved("Archive")));
  });
});

describe("stock hints stay within selected reference aspects", () => {
  const color = "Framing and color";
  const effects = "Transitions and graphics";
  const sound = "Music mood and sound placement";
  const summary = "Car, traffic, night, skin and sunset. Warm grade. Clean left film gate. Short chime.";
  function selected(aspects: string[], prompt = "", override = {}) {
    const project: EditProject = {
      id: "target", title: "", template: "", status: "draft", platform: "instagram",
      playhead: 0, createdAt: "", updatedAt: "", transcript: [], proposedChanges: [],
      qualitySignals: [], revisions: [],
      aspectRatio: "9:16", clips: [], duration: 5,
      referenceStyleBrief: encodeReferenceBrief({
        version: 1, source: { assetId: "donor", clock: "source", duration: 12 },
        selectedAspects: aspects, summary, audio: { presence: "present" }, ...override,
      }),
    };
    return catalogIntent(prompt, catalogCandidateContext(project));
  }
  const clean = selected(["Cut pacing"]);
  for (const [aspect, lane, target] of [
    [color, "lut", "warm"], [effects, "video", "gate"], [sound, "audio", "chime"],
  ] as const) {
    it("keeps other searches intact when selecting " + aspect, () => {
      const row = selected([aspect]);
      expect(row.hints[lane].has(target)).toBe(true);
      for (const other of ["lut", "image", "video", "audio"] as const)
        if (lane !== other) expect(row.hints[other]).toEqual(clean.hints[other]);
      expect(row.lexical).toEqual(clean.lexical);
      expect(row.color).toEqual({ ...clean.color, temperature: aspect === color ? 1 : 0 });
      expect(row.explicit).toEqual(clean.explicit);
      expect(row.omitted).toEqual(clean.omitted);
    });
  }
  it("uses each selected feature once without importing the donor's topic", () => {
    const row = selected([color, effects, sound]);
    expect(row.hints.lut).toEqual(selected([color]).hints.lut);
    expect(row.hints.video).toEqual(selected([effects]).hints.video);
    expect(row.hints.audio).toEqual(selected([sound]).hints.audio);
    expect(row.hints.audio.has("engine")).toBe(false);
    expect(row.lexical).toEqual(clean.lexical);
    expect(selected([color], "Use a cool grade").color.temperature).toBe(-1);
  });
  it("honors exclusions and absent audio without changing target evidence", () => {
    for (const prompt of ["Avoid warm color. No film gate. No chime.", "Senza colori. Evita la pellicola. Senza suoni."])
      expect(selected([color, effects, sound], prompt)).toEqual(selected(["Cut pacing"], prompt));
    expect(selected([sound], "", { audio: { presence: "absent" } })).toEqual(clean);
    expect(selected([sound], "", { audio: { reviewPresence: "absent" } })).toEqual(clean);
    expect(selected([effects], "", { summary: "No film gate." })).toEqual(clean);
    expect(selected([sound], "", { summary: "Uncertain chime." })).toEqual(clean);
  });
  it("rejects foreign, invalid and unselected observations and honors real timed cues", () => {
    const observation = { sourceAssetId: "donor", start: 5, end: 6, note: "Toni caldi. Clic." };
    const observed = (changes = {}) => selected([color, sound], "", { summary: "",
      observationSource: "insights", observations: [{ ...observation, ...changes }] });
    expect(observed().color.temperature).toBe(1);
    expect(observed().hints.audio.has("click")).toBe(true);
    for (const patch of [{ sourceAssetId: "other" }, { start: -1 }, { end: 13 }, { end: 4 }])
      expect(observed(patch)).toEqual(clean);
    expect(selected([color], "", { summary: "A warm voice and cool car." })).toEqual(clean);
    expect(selected([color, effects], "", { summary: "", audio: { note: summary } })).toEqual(clean);
    expect(selected(["Unrecognized aspect"])).toEqual(clean);
  });
  it("isolates sound-effect exclusions from visual effects, in either language", () => {
    for (const prompt of ["No sound effects", "Senza effetti sonori"])
      expect(selected([effects, sound], prompt)).toEqual(selected([effects], prompt, {
        summary: "Clean left film gate.",
      }));
    expect(selected([effects], "No sound effects").hints.video.has("gate")).toBe(true);
    expect(selected([effects], "Senza effetti sonori").hints.video.has("gate")).toBe(true);
    expect(selected([effects, sound], "No visual effects").hints.audio.has("chime")).toBe(true);
  });
});
