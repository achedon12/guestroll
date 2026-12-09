/** Shared by the server and the admin's forms: no server-only imports here. */

export const LIBRARY_DESTINATIONS = ["immich", "webdav"] as const;
export type LibraryDestination = (typeof LIBRARY_DESTINATIONS)[number];

export const isLibraryDestination = (value: unknown): value is LibraryDestination => (LIBRARY_DESTINATIONS as readonly unknown[]).includes(value);

/** What the settings form may show of a destination: never its secret, only whether one is saved. */
export interface ImmichForm {
  url: string;
  hasApiKey: boolean;
}

export interface WebdavForm {
  url: string;
  user: string;
  folder: string;
  hasPassword: boolean;
}

export interface LibrarySettingsDto {
  immich: ImmichForm | null;
  webdav: WebdavForm | null;
}

/** One event's sync to one destination, with where it stands. */
export interface LibraryTargetDto {
  destination: LibraryDestination;
  /** The owners set this destination up in the settings. */
  configured: boolean;
  enabled: boolean;
  auto: boolean;
  scope: "visible" | "favorites";
  videos: boolean;
  /** Immich album or Nextcloud folder of the event. */
  album: string;
  sent: number;
  pending: number;
  failed: number;
  /** The most recent error of a photo not sent yet, readable as is. */
  lastError: string | null;
  lastSentAt: number | null;
}
