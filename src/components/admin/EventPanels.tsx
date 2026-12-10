"use client";

import dynamic from "next/dynamic";

/*
 * The event page renders one tab at a time, but every client component a page
 * imports ships with it. Loaded through `next/dynamic`, each panel becomes its
 * own chunk, fetched for the tab on screen only. They still render on the
 * server: no flash, no layout shift.
 */
export const ModerationPanel = dynamic(() => import("./moderation/ModerationPanel").then((m) => m.ModerationPanel));
export const GuestbookPanel = dynamic(() => import("./GuestbookPanel").then((m) => m.GuestbookPanel));
export const StatsPanel = dynamic(() => import("./StatsPanel").then((m) => m.StatsPanel));
export const SharePanel = dynamic(() => import("./SharePanel").then((m) => m.SharePanel));
export const EventForm = dynamic(() => import("./event-form/EventForm").then((m) => m.EventForm));
export const SouvenirPanel = dynamic(() => import("./SouvenirPanel").then((m) => m.SouvenirPanel));
export const GamesPanel = dynamic(() => import("./GamesPanel").then((m) => m.GamesPanel));
export const FaceSearchSettings = dynamic(() => import("./FaceSearchSettings").then((m) => m.FaceSearchSettings));
export const GuestPagePanel = dynamic(() => import("./guestPage/GuestPagePanel").then((m) => m.GuestPagePanel));
