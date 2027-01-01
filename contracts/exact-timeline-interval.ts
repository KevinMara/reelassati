// Shared recognition of an exact time range for a single stand-alone edit.
const preserve = /(?:change nothing else|(?:keep|leave) (?:(?:everything|all) else|the rest) (?:as is|unchanged|the same|alone|untouched|intact)|preserve (?:(?:everything|all) else|the rest)|(?:don't|do not) (?:change|touch) anything else|no other (?:changes|edits)|nothing else|(?:lascia|mantieni|conserva) (?:invariato |intatto )?(?:tutto )?il resto(?: invariato| intatto| com'è)?|non (?:toccare|cambiare|modificare) (?:altro|nient'altro|null'altro|il resto)|nient'altro|senza (?:altre modifiche|cambiare altro|modificare altro))/;
export function isolateDirection(normalized: string) {
  return normalized
    .replace(new RegExp("^" + preserve.source + "[,.;: ]+(?:(?:and|e) )?"), "")
    .replace(new RegExp("[,.;: ]+(?:(?:and|e) )?" + preserve.source + "$"), "");
}

const units = /(?:seconds?|secs?|second[oi]|s)/;
const clock = /(?:\d{1,2}:)?\d{1,5}(?:[.,]\d{1,6})?/;
const point = new RegExp("(?:" + units.source + " )?(" + clock.source + ") *(?:" + units.source + ")?");
const interval = new RegExp("^(?:(?:from|between|da|dal|dai|tra|fra) )?" + point.source +
  " *(?:[-–—]|\\b(?:to|through|until|and|a|al|ai|fino a|fino al|e)\\b) *" + point.source + "$");

function seconds(value: string, reject: () => never) {
  const values = value.replace(",", ".").split(":").map(Number);
  if (values.length === 1) return values[0];
  if (values[1] >= 60) reject();
  return values[0] * 60 + values[1];
}

export function exactTimelineInterval(times: string, reject: () => never) {
  const match = interval.exec(times);
  if (/\b(?:and|e)\b/.test(times) && match && !/^(?:between|tra|fra) /.test(times)) reject();
  if (!match) {
    const words = times.replace(/(\d)([a-z])/g, "$1 $2");
    if (!times || /^[\d:.,;\s–—-]*$/.test(words.replace(/\b(?:s|secs?|seconds?|second[oi]|from|to|through|until|between|and|da|a|dal|al|tra|fra|e|or|o|fino|dai|ai)\b/g, ""))) reject();
    return;
  }
  const start = seconds(match[1], reject), end = seconds(match[2], reject);
  if (!(start >= 0 && start < end && end <= 86400)) reject();
  return { start, end };
}
