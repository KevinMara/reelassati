import { decodeReferenceBrief, editReference } from "../contracts/reference-brief";
import type { CatalogCandidateContext } from "./shared-media-catalog";
import type { SharedMediaCatalogItem } from "../contracts/shared-media-catalog";
import type { CatalogEvidence } from "../contracts/catalog-evidence";

type Kind = SharedMediaCatalogItem["kind"];
type Cue = {
  source: string;
  // Search hints only. These describe possible functions, never prescribe an edit.
  lut?: string;
  video?: string;
  image?: string;
  audio?: string;
};

// Cross-language concepts link the moment on screen to the function of a
// candidate. Do not copy a clip's topic into every search or treat the genre
// as evidence that a sound, image or particular color treatment belongs.
const cues: Cue[] = [
  {
    source:
      "mountain mountains valley nature forest trees river waterfall clouds wildlife paesaggio montagna montagne valle bosco foresta alberi fiume cascata nuvole natura paysage montanas bosque nubes",
    lut: "nature travel airy",
    video: "light lens glow",
    image: "landscape nature mountain",
    audio: "wind leaves river birds forest ambient",
  },
  {
    source:
      "beach ocean coast surf waves underwater spiaggia oceano onde costa subacqueo playa olas plage vagues",
    lut: "summer travel nature",
    video: "liquid lens",
    image: "beach ocean coast",
    audio: "waves water beach surf",
  },
  {
    source:
      "sunrise sunset dawn dusk daylight sunlight alba tramonto sole aurora atardecer amanecer soleil",
    lut: "warm summer airy",
    video: "light lens glow",
    image: "sunset sunrise sunlight",
    audio: "ambient breeze",
  },
  {
    source: "snow ice winter inverno neve ghiaccio nieve neige",
    lut: "cool nature airy",
    image: "snow winter",
    audio: "wind snow",
  },
  {
    source:
      "travel viaggio viaggi turismo vacanza trip voyage viaje vacation exploration",
    lut: "travel lifestyle nature",
    video: "analog viewfinder",
    image: "landscape architecture travel",
    audio: "ambience travel",
  },
  {
    source:
      "car cars cabriolet vehicle vehicles motorcycle automotive driving auto automobile automobili moto macchina coche voiture",
    lut: "street cinematic city",
    video: "motion streaks light",
    image: "car vehicle road",
    audio: "car tire engine traffic drive",
  },
  {
    source:
      "streets street pedestrian traffic architecture building buildings city skyline urban strada strade traffico pedoni edifici palazzi architettura citta ciudad calle ville",
    lut: "city street moody",
    video: "camera light",
    image: "architecture city urban",
    audio: "traffic street city crowd",
  },
  {
    source:
      "presenter interview podcast conversation speaker face faces talking portrait selfie host skin intervista viso volto pelle ritratto parla parlante interlocutore rostro entrevista habla visage",
    lut: "clean everyday lifestyle",
    video: "marker accents strokes",
    image: "portrait person",
    audio: "soft subtle accent",
  },
  {
    source:
      "product packaging unboxing demo demonstration commercial prodotto dimostrazione pubblicita producto produit",
    lut: "commercial clean everyday",
    video: "highlight marker glow",
    image: "detail product",
    audio: "click reveal soft",
  },
  {
    source:
      "tutorial diagram diagramma grafico spiegazione guida step steps instruction education educational explainer didattico didattica lezione confronto comparison comparing",
    lut: "clean everyday",
    video: "marker brush highlight strokes",
    image: "split diagram comparison",
    audio: "click tap tick pointer",
  },
  {
    source:
      "screen interface desktop smartphone app software laptop monitor schermata schermo computer interfaccia telefono pantalla ecran",
    lut: "clean commercial",
    video: "pointer cursor marker",
    image: "screen icon device",
    audio: "click typing keyboard notification",
  },
  {
    source:
      "food recipe cooking kitchen chef dish ricetta cucina piatto cibo ingredienti cutting chopping receta comida",
    lut: "warm lifestyle commercial",
    video: "brush marker",
    image: "food kitchen",
    audio: "kitchen chopping sizzle",
  },
  {
    source:
      "sports sport athlete race running workout gym fitness football match cycling competition gara corsa allenamento atleta calcio palestra deporte",
    lut: "sport contrast cinematic",
    video: "motion speed stroke",
    image: "sport split",
    audio: "hit impact whoosh movement",
  },
  {
    source:
      "romantic wedding bride fashion bridal matrimonio sposa nozze moda boda mariage",
    lut: "airy warm lifestyle",
    video: "light glow",
    image: "portrait wedding",
    audio: "gentle soft",
  },
  {
    source:
      "dance beat performance concert musicvideo dj club palco danza ballo concerto ritmo bailar",
    lut: "neon cinematic contrast",
    video: "glow electric motion",
    image: "stage concert",
    audio: "beat rhythmic bass",
  },
  {
    source:
      "night nighttime nightfall notte notturno notturna noche nuit neon nightlife",
    lut: "night moody neon",
    video: "neon glow light",
    image: "night neon",
    audio: "city ambient",
  },
  {
    source:
      "archive archival classic nostalgia nostalgic vintage retro epoca analog analogico pellicola analogica nostalgico ricordi analogique",
    lut: "retro film vintage",
    video: "grain analog cartridge",
    image: "film texture",
    audio: "analog vinyl tape",
  },
  {
    source:
      "cyberpunk cyber futuristic futuristico gaming videogame glitch videogiochi sintetico pixel gioco",
    lut: "cyber rgb neon",
    video: "glitch crt digital signal",
    image: "pixel screen",
    audio: "glitch digital electronic",
  },
  {
    source:
      "documentary narrative dramatic cinema cinematic film documentario cinematografico cinematografica drammatico",
    lut: "cinematic cinema film",
    video: "grain film",
    image: "film",
    audio: "cinematic atmosphere",
  },
  {
    source:
      "minimal clean restrained natural neutral realistic pulito pulita sobrio minimale naturale neutro realista neutre",
    lut: "clean everyday",
    audio: "subtle soft",
  },
  {
    source:
      "warm warmer warmth golden amber caldo calda caldi calore dorato dorata calido chaud",
    lut: "warm summer",
  },
  {
    source: "cool cooler cold icy freddo fredda freddi frio froid",
    lut: "cool",
  },
  {
    source:
      "vivid vibrant vivace contrast contrasty punchy crisp contrasto contrastato contraste",
    lut: "contrast",
  },
  {
    source: "monochrome grayscale greyscale monocromatico monocromatica",
    lut: "black white",
  },
  {
    source: "paper tearing page carta foglio strappo pagina papier",
    video: "torn paper punched",
    image: "paper texture",
    audio: "paper tear rustle",
  },
  {
    source:
      "drawing painting handdrawn pennello tratto dipinto vernice disegno disegnato matita",
    video: "paint brush marker",
    image: "illustration",
    audio: "scratch brush pencil",
  },
  {
    source:
      "camera shutter photography photographer fotografo foto fotografia scatto fotocamera fotografico",
    video: "viewfinder camera cartridge",
    image: "lens camera",
    audio: "shutter camera",
  },
  {
    source:
      "wipe swipe swiping transition transizione scorrimento svela svelare scoperta rivelazione",
    video: "wipes transitions swipe",
    audio: "whoosh reveal sweep",
  },
  {
    source:
      "breakthrough victory win success payoff results risultato risultati successo vittoria traguardo",
    video: "marker accent",
    audio: "confirmation chime success",
  },
];

const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const tokens = (s: string) => fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];
const phrase = (text: string) => " " + tokens(text).join(" ") + " ";
const ignore = new Set(
  tokens(
    "the and for with from this that these those into onto than then when where which what have has had are was were will would should could can not only also all any each every your their its our you they them use using used choose actual complete edit editing editor autonomous automatic style treatment footage source speech audience video image audio media clip clips sound color look looks motion visual visuals graphic graphics stock catalog supporting available existing supplied selected requested reference purpose result scene scenes beat beats timing timeline seconds content evidence observed request instruction parameters preserve keep make add apply build finish finished language name kind type true false null unknown none sourceIn sourceOut inPoint outPoint said here left into large about these some voice music static sequence silent provide says subject includes gentle scene playback review focus text shown frame frames background appears visible verified unverified text movement overlay overlays static shot shots video visible simple real details fixed central center top bottom right left" +
      " del dei della delle degli alla allo alle sulla sul con una uno che per dai tra nella nelle nel questo questa quello come sempre solo non piu senza presenza testo sfondo titolo alto basso evidente scena visibile visibili frame primo tipo stesse stesso sopra sotto verso destra sinistra altri questa tutto tutti contenuto video materiale appare ripresa inquadratura immagine forniti nessuno parte secondi voce parlato musica test tempo stacco taglio passa transizione assenza presente movimento suono silenzio"
  )
);
const lookup = new Map<string, Cue[]>();
for (const cue of cues)
  for (const word of new Set(cue.source.split(" ")))
    lookup.set(word, [...(lookup.get(word) ?? []), cue]);

const translations = new Map<string, string>([
  ["palloncino", "balloon"],
  ["palloncini", "balloons"],
  ["freccia", "arrow"],
  ["cerchio", "circle"],
  ["campana", "bell"],
  ["campanello", "bell"],
  ["vento", "wind"],
  ["tuono", "thunder"],
  ["esplosione", "explosion"],
  ["fuoco", "fire"],
  ["pioggia", "rain"],
  ["acqua", "water"],
  ["porta", "door"],
  ["vetro", "glass"],
  ["penna", "pen"],
  ["lampi", "lightning"],
  ["fulmine", "lightning"],
  ["applausi", "applause"],
  ["passi", "footsteps"],
  ["motore", "engine"],
  ["sorriso", "smile"],
  ["pennellata", "brush"],
  ["fotogramma", "frame"],
  ["grana", "grain"],
  ["pellicola", "film"],
  ["cornice", "frame"],
  ["luce", "light"],
  ["luci", "lights"],
  ["maschera", "mask"],
  ["tratto", "stroke"],
  ["neve", "snow"],
  ["folla", "crowd"],
  ["clic", "click"],
  ["sfocatura", "blur"],
  ["graffio", "scratch"],
  ["carta", "paper"],
  ["tastiera", "keyboard"],
  ["veloce", "fast"],
  ["elettronico", "electronic"],
  ["morbido", "soft"],
  ["leggero", "subtle"],
]);

// Read only complete sound requests. A scene description, brand, qualifier
// or exclusion must not become an instruction to add a traffic effect.
const roadWords = new Map<string, string>();
for (const [canonical, words] of Object.entries({
  car: "car cars auto automobile automobili macchina macchine vettura vetture",
  passing: "passing passes passaggio passaggi passa passano",
  street: "street streets strada strade",
  city: "city citta",
  tire: "tire tires tyre tyres gomma gomme pneumatico pneumatici",
  screech: "screech screeching sgommata sgommate stridio",
  horn: "horn horns clacson",
  "": "a an the by on of as in sound sounds audio sfx il lo le un una di del della dell delle degli al su sulla che suono suoni",
}))
  for (const word of words.split(" ")) roadWords.set(word, canonical);

export function roadSoundTerms(request: string) {
  const phrase = tokens(request)
    .join(" ")
    .replace(/\bpass by\b/g, "passing");
  const command = /^(?:please )?(?:add|use|aggiungi|usa) /;
  const words = phrase.replace(command, "").split(" ");
  if (words.length > 16 || words.some(word => !roadWords.has(word))) return;
  const terms = new Set(words.map(word => roadWords.get(word)!));
  const places = ["city", "street"].filter(word => terms.has(word));
  if (terms.has("screech") && terms.has("horn")) return;
  if (
    terms.has("screech") &&
    (terms.has("tire") || words.some(w => /^sgommat[ae]$/.test(w)))
  )
    return ["tire", "screech", ...places];
  if (terms.has("tire") || terms.has("screech")) return;
  if (terms.has("horn") && (terms.has("car") || words.includes("clacson")))
    return ["car", "horn", ...places];
  // “Add a passing car” could request footage. An imperative needs an
  // explicit sound cue before we favor an ordinary drive-by.
  if (
    command.test(phrase) &&
    !/\b(?:sounds?|suon[oi]|audio|sfx)\b/u.test(phrase)
  )
    return;
  if (terms.has("car") && terms.has("passing"))
    return ["car", "passing", ...places];
}

// Token votes saturate on generic city descriptions. Favor evidence that
// the requested object actually performs the action, once per candidate.
function roadSoundScore(terms: string[], text: string) {
  const match =
    terms[1] === "horn"
      ? /\bcars? horns?\b/u
      : terms[1] === "screech"
        ? /\bt[iy]res? screech(?:ing)?\b/u
        : /\b(?:cars? passing|passing cars?|cars? pass[ -]bys?)\b/u;
  if (!match.test(text)) return 0;
  // A horn in general traffic is weaker evidence for a distinct honk.
  // Conversely, an ordinary pass does not imply a racing sound effect.
  const role =
    terms[1] === "passing"
      ? /\bambience (?:subtle|moderate)\b/u
      : /\beffect (?:subtle|moderate|strong)\b/u;
  return role.test(text) ? 8 : 5;
}

// Aperture and side words also describe ordinary shots. Only interpret them as
// gate geometry when the request actually identifies a frame of film.
const gateTerms = new Map([
  ["pellicola", "film"],
  ["cornice", "gate"],
  ["mascherino", "gate"],
  ["perforazione", "perforation"],
  ["perforazioni", "perforation"],
  ["sinistra", "left"],
  ["sinistro", "left"],
  ["destra", "right"],
  ["destro", "right"],
  ["pulita", "clean"],
  ["pulito", "clean"],
  ["apertura", "aperture"],
  ["interna", "inset"],
  ["interno", "inset"],
  ["piccola", "small"],
  ["rettangolare", "rectangular"],
  ["analogica", "analog"],
]);

const gateFeatures = new Set([
  "perforation",
  "aperture",
  "inset",
  "clean",
  "small",
  "rectangular",
  "left",
  "right",
]);
export function filmGateTerms(words: string[]) {
  if (!words.includes("film") && !words.includes("pellicola")) return;
  const mapped = words.map(word => gateTerms.get(word) ?? word);
  const namedGate = mapped.some(
    (word, i) =>
      word === "gate" &&
      (mapped[i - 1] === "film" ||
        (words.includes("pellicola") && words[i] !== "gate"))
  );
  if (
    !namedGate &&
    !mapped.includes("perforation") &&
    !(
      mapped.includes("aperture") &&
      (mapped.includes("inset") || mapped.includes("rectangular"))
    )
  )
    return;
  return mapped;
}

// A different frame may replace a missing preview. A wipe cannot. If the
// request specifies geometry, keep distinct declared shapes separate too.
// These labels only narrow reserve eligibility. Preview checks still apply.
export function filmGateRefills(
  intent: CatalogIntent,
  items: SharedMediaCatalogItem[]
) {
  const request = intent.explicit.flatMap(
    phrase => filmGateTerms(tokens(phrase)) ?? []
  );
  if (!request.length) return;
  const specific = request.some(term => gateFeatures.has(term));
  const groups = new Map<string, string>();
  for (const item of items) {
    if (item.kind !== "video") continue;
    const terms = filmGateTerms(tokens([item.name, ...item.tags].join(" ")));
    if (!terms) continue;
    const shape = specific
      ? [...gateFeatures].filter(feature => terms.includes(feature))
      : [];
    groups.set(item.id, ["video", "film", "gate", ...shape].join(" "));
  }
  return groups;
}

type WeightMap = Map<string, number>;
function boost(map: WeightMap, word: string, weight: number) {
  map.set(word, Math.max(weight, map.get(word) ?? 0));
}
export type ColorIntent = {
  face: boolean;
  faithful: boolean;
  shadow: boolean;
  highlight: boolean;
  temperature: number;
};
const negation =
  /\b(?:no|never|avoid|without|exclude|not|non|nessun[ao]?|senza|evita|escludi|sin|sans)\b/;
const uncertainty =
  /\b(?:incert[ao]|sconosciut[ao]|unverified|unverifiable|unknown|uncertain|unavailable|indetermin\w*)\b/;
const clauses = (input: string) =>
  input
    .split(/[.!?:;\n]|\b(?:but|ma|pero|instead)\b/)
    .map(x => x.trim())
    .filter(Boolean);

/** A reference describes a treatment, not the subjects of the new shot.
 * Route only recognizable style features to the requested media family.
 * Keep metadata and free-form words out of the general search terms. */
function referenceHints(
  brief: string | undefined,
  omitted: string[],
  hints: Record<Kind, WeightMap>
) {
  const ref = editReference(brief);
  if (!ref) return 0;
  const data = decodeReferenceBrief(brief) as {
    summary?: unknown;
    observations?: unknown;
    audio?: { note?: unknown };
    observationSource?: unknown;
  };
  const denied = (pattern: RegExp) => omitted.some(s => pattern.test(s));
  const color = ref.aspects.includes("Framing and color") &&
    !denied(/\b(?:color|colour|grade|grading|lut|luts|colore|colori|filtri)\b/);
  const graphics = ref.aspects.includes("Transitions and graphics") &&
    !omitted.some(s =>
      /\b(?:graphics?|overlays?|transitions?|effects?|grafica|grafiche|transizion[ei]|effetti)\b/.test(
        s.replace(/\b(?:sound effects?|effetti sonori)\b/g, "")
      )
    );
  const audio = ref.aspects.includes("Music mood and sound placement") &&
    ref.audio?.presence !== "absent" && ref.audio?.reviewPresence !== "absent" &&
    !denied(/\b(?:music|sound|sounds|sfx|audio|musica|suon[oi]|sonor[oi])\b/);
  if (!color && !graphics && !audio) return 0;
  let warm = false, cool = false;
  const inspect = (value: unknown, channel: "mixed" | "audio") => {
    if (typeof value !== "string") return;
    for (const line of clauses(fold(value))) {
      if (uncertainty.test(line) || negation.test(line)) continue;
      if (channel !== "audio" && color) {
        const grade = /\b(?:grade|grading|color|colour|tones?|palette|tonalita|color[ei]|toni)\b/.test(line);
        if (grade && /\b(?:warm|warmth|cald[aoie])\b/.test(line) &&
            !denied(/\b(?:warm|warmth|cald[aoie])\b/)) warm = true;
        if (grade && /\b(?:cool|cold|fredd[aoie])\b/.test(line) &&
            !denied(/\b(?:cool|cold|fredd[aoie])\b/)) cool = true;
        if (/\b(?:monochrom(?:e|atic[ao]?)|black and white|bianco e nero)\b/.test(line) &&
            !denied(/\b(?:monochrom\w*|black|white|bianco|nero)\b/)) {
          boost(hints.lut, "black", 8);
          boost(hints.lut, "white", 8);
        }
      }
      if (channel !== "audio" && graphics) {
        const gate = filmGateTerms(tokens(line));
        if (gate && !denied(/\b(?:film|gate|gates|pellicola|cornice|mascherino)\b/)) {
          boost(hints.video, "gate", 8);
          for (const word of gate)
            if (gateFeatures.has(word)) boost(hints.video, word, 6);
        }
        if (/\b(?:film grain|grana (?:di |della )?pellicola)\b/.test(line) &&
            !denied(/\b(?:grain|grana)\b/)) boost(hints.video, "grain", 8);
        if (/\b(?:wipe|wipes|tendina)\b/.test(line) &&
            !denied(/\b(?:wipe|wipes|tendina)\b/)) boost(hints.video, "wipes", 8);
      }
      if (audio) {
        for (const word of tokens(line)) {
          const cue = translations.get(word) ?? word;
          if (/^(?:chime|whoosh|click|swish|beep|bell|bass|rhythmic|ambient)$/.test(cue) &&
              !omitted.some(s => s.includes(" " + word + " ") || s.includes(" " + cue + " ")))
            boost(hints.audio, cue, 8);
        }
      }
    }
  };
  inspect(data.summary, "mixed");
  if (data.observationSource === "insights" && Array.isArray(data.observations)) {
    for (const row of data.observations.slice(0, 120)) {
      if (!row || row.sourceAssetId !== ref.assetId ||
          !Number.isFinite(row.start) || !Number.isFinite(row.end) ||
          row.start < 0 || row.end <= row.start || row.end > ref.duration) continue;
      inspect(row.note, "mixed");
    }
  }
  if (audio) inspect(data.audio?.note, "audio");
  return Number(warm) - Number(cool);
}

export function catalogIntent(
  prompt: string,
  context?: CatalogCandidateContext
) {
  const lexical = new Map<string, number>();
  const hints: Record<Kind, WeightMap> = {
    lut: new Map(),
    video: new Map(),
    image: new Map(),
    audio: new Map(),
  };
  const concepts = new Map<Cue, number>();
  const explicit: string[] = [],
    omitted: string[] = [];
  const flags = new Set<string>();
  let warm = 0,
    cool = 0;
  const add = (text: string, weight: number, directed = false) => {
    for (const clause of clauses(fold(text))) {
      const match = negation.exec(clause);
      if (directed && match)
        omitted.push(phrase(clause.slice(match.index + match[0].length)));
      if (!directed && uncertainty.test(clause)) continue;
      const positive = match ? clause.slice(0, match.index) : clause;
      if (directed) explicit.push(phrase(positive));
      const words = tokens(
        positive
          .replace(/\bauto[- ]?edit(?:ing)?\b/g, "")
          .replace(/\b(?:sea|mare) (?:of |di )?(?:clouds|nuvole)\b/g, "clouds")
          .replace(
            /\b(?:black and white|bianco e nero|blanco y negro|noir et blanc)\b/g,
            "monochrome"
          )
          .replace(
            /\b(?:primo piano|piano medio|talking head|parla alla camera)\b/g,
            "portrait"
          )
          .replace(/\b(?:towards? (?:the )?camera|verso (?:la )?camera)\b/g, "")
      );
      if (directed) {
        const gate = filmGateTerms(words);
        if (gate) {
          // Prefer the requested shape over a generic grain or cartridge.
          // Keep this a hint, never a pinned label or a change to color intent.
          boost(hints.video, "gate", weight * 1.4);
          for (const word of gate)
            if (gateFeatures.has(word)) boost(hints.video, word, weight);
        }
      }
      for (const word of words) {
        if (word.length > 60 || /^\d+$/.test(word)) continue;
        flags.add(word);
        if (!ignore.has(word) && word.length >= 3) boost(lexical, word, weight);
        const translated = translations.get(word);
        if (translated) boost(lexical, translated, weight);
        for (const c of lookup.get(word) ?? []) {
          concepts.set(c, Math.max(weight, concepts.get(c) ?? 0));
          if (c.lut === "warm summer") warm = Math.max(warm, weight);
          if (c.lut === "cool") cool = Math.max(cool, weight);
        }
      }
    }
  };
  // Explicit requests beat selected style, then observations and finally
  // dialogue. Quoted UI labels and ASR words alone never pin a catalogue ID.
  add(prompt, 10, true);
  const roadSound = roadSoundTerms(prompt);
  for (const word of roadSound ?? []) boost(hints.audio, word, 10);
  // An observed look may inform ranking. Only the current request can
  // pin a catalog title or forbid a family.
  for (const s of context?.styleText ?? []) add(s, 8);
  for (const [i, s] of (context?.sourceText ?? []).entries()) {
    const n = context?.observationCount;
    add(s, n === undefined || i < n ? 5 : 2);
  }
  for (const [cue, weight] of concepts)
    for (const kind of ["lut", "audio", "image", "video"] as const)
      for (const word of cue[kind]?.split(" ") ?? [])
        boost(hints[kind], word, weight * 0.8);
  const referenceTemperature = referenceHints(context?.referenceBrief, omitted, hints);
  // A directed temperature outweighs the example. Keep the target's skin,
  // shadow and highlight checks independent of the reference subject.
  if (referenceTemperature && Math.max(warm, cool) < 8) {
    boost(hints.lut, referenceTemperature > 0 ? "warm" : "cool", 8);
    if (referenceTemperature > 0) warm = 8;
    else cool = 8;
  }
  const any = (words: string) => words.split(" ").some(w => flags.has(w));
  const color: ColorIntent = {
    face: any(
      "portrait presenter face faces skin interview volto viso pelle ritratto intervista parla talking speaker"
    ),
    faithful: any(
      "product commercial neutral natural clean prodotto naturale neutro pulito tutorial screen schermo"
    ),
    shadow: any(
      "night dark shadows underexposed notte buio ombre sottoesposto lowlight"
    ),
    highlight: any(
      "snow sun sky sunlight sunset white bright neve sole cielo tramonto luminoso highlights overexposed"
    ),
    temperature: Math.sign(warm - cool),
  };
  return { lexical, hints, explicit, omitted, color, roadSound };
}
export type CatalogIntent = ReturnType<typeof catalogIntent>;

/** Match the exact catalog label on word boundaries. Numbers and punctuation
 * are meaningful for e.g. "Film grain 023" and "Film grain 0230". */
export function labelMatch(intent: CatalogIntent, name: string, group: string) {
  const title = phrase(name),
    family = phrase(group);
  const hits = (clauses: string[], target: string) =>
    target.length >= 6 && clauses.some(s => s.includes(target));
  const named = hits(intent.explicit, title);
  const grouped = hits(intent.explicit, family);
  const avoided = hits(intent.omitted, title) || hits(intent.omitted, family);
  return { named, grouped, avoided };
}

export function candidateScore(
  intent: CatalogIntent,
  kind: Kind,
  name: string,
  group: string,
  index: string
) {
  const match = labelMatch(intent, name, group);
  let maximum = 0,
    sum = 0;
  // search_text already includes frame/listening descriptions on reviewed
  // items. Repeating a tag or supplying a verbose sidecar earns no extra votes.
  for (const word of new Set(tokens(index))) {
    const score = Math.max(
      intent.lexical.get(word) ?? 0,
      intent.hints[kind].get(word) ?? 0
    );
    maximum = Math.max(maximum, score);
    sum += score;
  }
  const action =
    kind === "audio" && intent.roadSound
      ? roadSoundScore(intent.roadSound, fold(index))
      : 0;
  // Favor the strongest match. Bound the contribution of supporting terms
  // so a long generic description can't outvote a requested treatment.
  return {
    priority: match.avoided
      ? -1
      : match.named
        ? 3
        : match.grouped
          ? 2
          : maximum > 0
            ? 1
            : 0,
    score:
      (match.grouped ? 14 : 0) +
      action +
      maximum +
      Math.min(maximum, (sum - maximum) * 0.35),
  };
}

// A LUT label cannot establish its actual effect. Recheck the *measured*
// neutral ramp and skin-like swatches at full strength. These are screening
// penalties, not claims about clipping or skin on a particular video.
export function colorPenalty(
  intent: ColorIntent,
  lut: NonNullable<CatalogEvidence["lut"]>
) {
  const channelMean = (rgb: number[]) => (rgb[0] + rgb[1] + rgb[2]) / 3;
  const mid = lut.neutralCurve[8];
  const warmth = mid[0] - mid[2];
  const limit = (v: number) => Math.min(1, Math.max(0, v));
  let penalty = 0;
  if (intent.face || intent.faithful) {
    const skinDeviation =
      lut.colorSamples
        .slice(0, 3)
        .reduce(
          (sum, { input, output }) =>
            sum + Math.max(...output.map((v, i) => Math.abs(v - input[i]))),
          0
        ) / 3;
    penalty += limit((skinDeviation - 0.04) * 3);
  }
  if (intent.shadow) {
    const toe =
      channelMean(lut.neutralCurve[3]) - channelMean(lut.neutralCurve[0]);
    penalty += limit((0.12 - toe) * 6);
  }
  if (intent.highlight) {
    const shoulder =
      channelMean(lut.neutralCurve[16]) - channelMean(lut.neutralCurve[13]);
    penalty += limit((0.12 - shoulder) * 6);
  }
  if (intent.temperature)
    penalty += limit((0.045 - warmth * intent.temperature) * 6);
  return penalty;
}
