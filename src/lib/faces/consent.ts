/**
 * What a search request must carry: the guest's explicit consent (`consent`
 * set to `yes`, from a box they ticked themselves: the page never pre-ticks
 * it) and the selfie. Anything else, a missing or false consent included, is
 * refused before the image is even read.
 */
export const CONSENT_FIELD = "consent";
export const CONSENT_VALUE = "yes";
export const SELFIE_FIELD = "selfie";

export type SearchForm = { ok: true; selfie: File } | { ok: false; field: typeof CONSENT_FIELD | typeof SELFIE_FIELD };

export function readSearchForm(form: FormData): SearchForm {
  if (form.getAll(CONSENT_FIELD).length !== 1 || form.get(CONSENT_FIELD) !== CONSENT_VALUE) return { ok: false, field: CONSENT_FIELD };
  const selfie = form.get(SELFIE_FIELD);
  if (!(selfie instanceof File) || selfie.size === 0) return { ok: false, field: SELFIE_FIELD };
  return { ok: true, selfie };
}
