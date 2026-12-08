import { SOUVENIR_SIZE } from "./select";

/**
 * What the hosts send about the souvenir album, checked the same way in the
 * browser (the counter) and on the server (which enforces it).
 */

/** The hosts' message, in code points: a few lines at the top of the page and of the email. */
export const SOUVENIR_MESSAGE_MAX = 500;

// Controls (but the line feed), the BOM and the bidirectional controls: they can reorder what guests read.
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f؜​‎‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Plain text with its line breaks (three in a row at most), trimmed, NFC. Null when it isn't text or is too long. */
export function parseSouvenirMessage(value: unknown): string | null {
  if (typeof value !== "string" || value.length > SOUVENIR_MESSAGE_MAX * 8) return null;
  const text = value
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim()
    .normalize("NFC");
  return [...text].length > SOUVENIR_MESSAGE_MAX ? null : text;
}

export interface SouvenirSettingsInput {
  message?: string;
  autoSend?: boolean;
  size?: number;
  videos?: boolean;
}

/** The body's own fields only: nothing read through its prototype (`{"__proto__": …}`). */
function ownFields(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return {};
  return Object.fromEntries(Object.entries(body).filter(([key]) => key !== "__proto__" && key !== "constructor" && key !== "prototype"));
}

/** The settings a PATCH may change; any field left out stays as it is. */
export function parseSouvenirSettings(body: unknown): { ok: true; value: SouvenirSettingsInput } | { ok: false; errors: Record<string, string> } {
  const src = ownFields(body);
  const errors: Record<string, string> = {};
  const value: SouvenirSettingsInput = {};
  if (src.message !== undefined) {
    const message = parseSouvenirMessage(src.message);
    if (message === null) errors.message = "too_long";
    else value.message = message;
  }
  for (const key of ["autoSend", "videos"] as const) {
    if (src[key] === undefined) continue;
    if (typeof src[key] !== "boolean") errors[key] = "invalid";
    else value[key] = src[key];
  }
  if (src.size !== undefined) {
    if (typeof src.size !== "number" || !Number.isInteger(src.size) || src.size < SOUVENIR_SIZE.min || src.size > SOUVENIR_SIZE.max) errors.size = "invalid";
    else value.size = src.size;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

export interface PublishInput {
  /** Null: a password is generated. */
  password: string | null;
  /** The thank-you email carries the password; off, guests ask the hosts. */
  includePassword: boolean;
  allowDownload: boolean;
  /** 0: the link never expires. */
  expiresInDays: number;
  /** Email the guests who left their address. */
  sendEmails: boolean;
  /**
   * Email the link again to the guests who already had one: after the old link
   * was revoked or expired, they'd be left with a dead one. Once per link.
   */
  resendNewLink: boolean;
}

/** The publish form, each field defaulting to the event's gallery-link settings (`defaults`). */
export function parsePublishInput(body: unknown, defaults: Omit<PublishInput, "password" | "sendEmails" | "resendNewLink">): { ok: true; value: PublishInput } | { ok: false; errors: Record<string, string> } {
  const src = ownFields(body);
  const errors: Record<string, string> = {};
  let password: string | null = null;
  if (typeof src.password === "string" && src.password.length > 0) {
    if (src.password.length < 8 || src.password.length > 128) errors.password = "Between 8 and 128 characters";
    else password = src.password;
  } else if (src.password !== undefined && src.password !== null && src.password !== "") errors.password = "invalid";
  const flag = (key: "includePassword" | "allowDownload" | "sendEmails" | "resendNewLink", fallback: boolean) => {
    if (src[key] === undefined) return fallback;
    if (typeof src[key] !== "boolean") errors[key] = "invalid";
    return src[key] === true;
  };
  const includePassword = flag("includePassword", defaults.includePassword);
  const allowDownload = flag("allowDownload", defaults.allowDownload);
  const sendEmails = flag("sendEmails", true);
  const resendNewLink = flag("resendNewLink", false);
  const days = src.expiresInDays === undefined ? defaults.expiresInDays : src.expiresInDays;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 3650) errors.expiresInDays = "Expected an integer between 0 and 3650";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { password, includePassword, allowDownload, expiresInDays: days as number, sendEmails, resendNewLink } };
}
