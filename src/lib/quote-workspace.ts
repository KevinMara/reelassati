import { selectedBrand } from "./workspace-scope";

/** Bind a displayed quote to the active editor, independently of any later
 * authentication refresh, brand change or pending local media preparation. */
export function quoteWorkspace(email: string) {
  const ownerEmail = email.toLowerCase();
  return { ownerEmail, brandId: selectedBrand(ownerEmail) };
}
