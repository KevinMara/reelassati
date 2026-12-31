import { assertLinkedEditTargets } from "./clip-groups";
import type { EditorChatAction, EditorChatMessage, EditorChatRequest } from "./editor-chat";
import { assertActionWithinRanges, readSelectionRanges } from "./editor-selection-ranges";
import type { EditProject } from "./workspace";

type Target = Pick<EditorChatRequest, "selectedClipIds" | "range" | "ranges" | "prompt">;
const changed = "Your edit changed. Please try again with the current timeline.";
export const clipSelectionConflict = "This change targets a clip outside your selection.";

// A highlight normally gives the planner context. Only an unambiguous,
// standalone instruction makes that selection the exclusive target. Avoid
// inferring permission from a quote, a clip name, a negative or an example.
const commands = [
  /^(?:mute|unmute|lower|raise|increase|reduce) (?:(?:the|my) )?selected (?:audio(?: clips?)?|sounds?|sound clips?)$/,
  /^(?:silenzia|disattiva|riattiva|attiva|abbassa|alza) (?:(?:l')?audio selezionato|(?:il )?suono selezionato|(?:i )?suoni selezionati|(?:(?:la|le) )?clip audio selezionat[ae])$/,
  /^(?:mute|unmute|silence|lower|raise|reduce|increase|brighten|darken|grade|trim|split|delete|remove|move|crop|zoom)(?: (?:the )?(?:volume|audio|sound|gain|brightness|color))?(?: on| of| in| for| to| from)? (?:(?:(?:the|my) )?(?:selected (?:clips?|shots?)|selection)|this (?:clip|shot)|these (?:clips|shots))$/,
  /^(?:silenzia|disattiva|attiva|riattiva|abbassa|alza|riduci|aumenta|schiarisci|scurisci|taglia|dividi|elimina|rimuovi|sposta|ritaglia)(?: (?:l'audio|il volume|il suono|la luminosità))?(?: del| della| delle| sulla| sulle| nella| nelle| in| su| di| per| da)? (?:(?:(?:la|le) )?clip selezionat[ae]|quest[ae] clip|(?:la )?selezione)$/,
  /^(?:silencia|desactiva|activa|baja|sube|reduce|aumenta|aclara|oscurece|recorta|divide|elimina|mueve)(?: (?:el audio|el volumen|el sonido))?(?: del| de| en)? (?:(?:(?:el|los) )?clips? seleccionados?|est(?:e clip|os clips)|(?:la )?selección)$/,
  /^(?:coupe|désactive|active|baisse|augmente|éclaircis|assombris|divise|supprime|déplace)(?: (?:le son|le volume|l'audio))?(?: du| des| de| sur)? (?:(?:(?:le|les) )?(?:clips?|plans?) sélectionnés?|ce (?:clip|plan)|ces (?:clips|plans)|(?:la )?sélection)$/,
  /^(?:schalte|stelle|mache|lösche|teile|verschiebe) (?:(?:den|die) (?:ausgewählten|markierten) clips?|diesen clip|diese clips|die auswahl)(?: stumm| lauter| leiser| heller| dunkler)?$/,
  /^(?:silencie|silencia|desative|desativa|ative|ativa|aumente|diminua|corte|divida|remova|exclua)(?: (?:o áudio|o volume|o som))?(?: do| dos| no| nos| de| em)? (?:(?:(?:o|os) )?clipes? selecionados?|est(?:e clipe|es clipes)|(?:a )?seleção)$/,
];
const exclusive = /(?:^| )(?:only|just|solo|soltanto|esclusivamente|unicamente|sólo|solamente|seulement|uniquement|nur|ausschließlich|apenas|somente|só)(?: |$)/u;

function restrictedCommand(prompt: string) {
  // Only an explicit correction can supersede an earlier sentence. Planner
  // notes, references and conversation history do not supply scope.
  const clean = prompt.normalize("NFC").toLowerCase().replace(/’/g, "'").trim()
    .split(/(?:^|[.!\n]\s*)(?:correction|correzione|corrección|korrektur|correção)\s*[:,–—-]\s*/u)
    .at(-1)!.replace(/\s+/g, " ").replace(/[.! ]+$/, "")
    .replace(/^(?:please|per favore|por favor|bitte)[, ]+/, "")
    .replace(/[,.;: ]+(?:change nothing else|leave everything else unchanged|lascia invariato tutto il resto)$/, "");
  const specific = exclusive.test(clean);
  const command = specific ? clean.replace(exclusive, " ").trim() : clean;
  if (!specific && !namedMute(command)) return;
  if (commands.some(re => re.test(command))) return command;
}

// Only an actual selection, not "this clip", a quoted label or the first
// item on the timeline, can resolve a named selection without a planner.
function namedMute(command: string) {
  return /^(?:mute |silenzia |disattiva (?=l'audio|il suono|i suoni))/.test(command) &&
    /(?:\bselected\b|\bselection\b|\bselezionat[aeio]\b|\bselezione\b)/.test(command);
}

export function muteSelectionOnly(prompt: string) {
  const command = restrictedCommand(prompt);
  return !!command && namedMute(command);
}

export function explicitlySelectedOnly(prompt: string) {
  return restrictedCommand(prompt) !== undefined;
}

export const missingClipSelection = "Select a clip on the timeline to adjust it.";

export function needsClipSelection(target: Target) {
  // "This clip" alone may refer to a source or a reference. A command naming
  // the selection requires a target, including after removing the last chip.
  if (target.selectedClipIds?.length || target.range || target.ranges?.length) return false;
  const command = restrictedCommand(target.prompt);
  return !!command &&
    /selected|selection|selezionat|selezione|seleccionad|selección|sélection|ausgewählt|markiert|auswahl|selecionad|seleção/u.test(command);
}

/** The saved request has the exact section union. Older rows may carry
 * only the envelope and selected IDs on the assistant message. */
export function savedChatTarget(message: EditorChatMessage): Target {
  const { request } = message;
  return {
    prompt: request?.prompt ?? "",
    selectedClipIds: request?.selectedClipIds ?? message.selectedClipIds,
    range: request?.range ?? message.range,
    ranges: request?.ranges,
  };
}

export function chatTargetIntervals(scope: Target) {
  const envelope = scope.range ? readSelectionRanges([scope.range]) : undefined;
  if (scope.ranges === undefined) return envelope;
  const intervals = readSelectionRanges(scope.ranges);
  if (envelope && intervals?.some(r => r.start < envelope[0].start || r.end > envelope[0].end))
    throw new Error(changed);
  return intervals;
}

/** Never rewrite an already attempted body. An older child with the gaps
 * or targets missing cannot be safely resumed under its existing ID. */
export function assertChatReplanTarget(message: EditorChatMessage, child: EditorChatRequest) {
  const target = savedChatTarget(message);
  const key = (scope: Target) => JSON.stringify([
    scope.prompt, [...new Set(scope.selectedClipIds)].sort(),
    chatTargetIntervals(scope)?.map(r => [r.start, r.end]),
  ]);
  if (message.request?.projectId !== child.projectId || key(target) !== key(child))
    throw new Error(changed);
}

export function assertChatTarget(
  project: EditProject,
  action: EditorChatAction,
  target: Target
) {
  if (needsClipSelection(target)) throw new Error(missingClipSelection);
  const areas = chatTargetIntervals(target);
  if (areas) {
    assertActionWithinRanges(action, areas, project);
    if (action.kind === "edit" &&
        !["style", "audio", "caption", "graphic", "broll", "split"].includes(action.operation.type))
      throw new Error(changed);
  }
  if (!target.selectedClipIds?.length || !explicitlySelectedOnly(target.prompt)) return;
  if (action.kind === "seek" || action.kind === "analyze" || action.kind === "replan") return;
  const ids = action.kind === "edit" ? action.operation.targetClipIds
    : action.kind === "speech-zoom" || action.kind === "beat-cuts" ? action.targetClipIds
    : action.kind === "adjacent-transition" ? [action.outgoingId, action.incomingId] : [];
  const allowed = new Set(target.selectedClipIds);
  if (!ids.length || ids.some(id => !allowed.has(id) || !project.clips.some(c => c.id === id && !c.locked)))
    throw new Error(clipSelectionConflict);
  if (action.kind === "edit") {
    const op = action.operation;
    if (!["style", "audio", "trim", "move", "pacing", "split", "delete"].includes(op.type) &&
        !(op.type === "graphic" && op.parameters?.graphicMode === "update"))
      throw new Error(clipSelectionConflict);
    // Groups are a selection convenience. Linked timing changes still need
    // every member explicitly present in both the request and the operation.
    assertLinkedEditTargets(project, op);
  }
}
