/** Only Studio can hand the initial HTML cover to the entry animation.
 * A redirect (including expired sign-in) or a failed lazy load never
 * mounts that animation. Uncover the destination without marking it played. */
export function releaseEntryScreen(pendingPath?: string) {
  if (typeof document === "undefined" ||
      (pendingPath && /^\/dashboard(?:\/|$)/.test(pendingPath))) return;
  document.documentElement.classList.remove("entry-route-pending");
  document.getElementById("entry-boot-screen")?.remove();
}
