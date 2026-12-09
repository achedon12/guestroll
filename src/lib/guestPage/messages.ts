import type { CaptureMode } from "@/lib/constants";
import type { Messages } from "@/lib/i18n/messages";

/**
 * The hosts' label for the page's main button, swapped into the messages the
 * page already sends: the capture components read it like any other string, so
 * nothing changes in their code (or in what a guest's phone downloads). The
 * main button is the shutter, or the library picker for an event without one.
 */
export function withButtonText(messages: Messages, text: string, captureMode: CaptureMode): Messages {
  const guest = captureMode === "picker" ? { ...messages.guest, pickPhotos: text, pickMedia: text } : { ...messages.guest, takePhoto: text };
  return { ...messages, guest };
}
