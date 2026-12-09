import { hammingDistance } from "@/lib/images/analysis";
import { scorePhotos } from "@/lib/souvenir/select";

/**
 * Groups of near-duplicates (a burst, the same shot twice), from the links the
 * analysis left: each photo points at the earliest one it repeats
 * (`duplicateOf`), so a group is a tree of links. Hidden photos are out of
 * every group: a group of one is no group.
 */
export interface GroupMember {
  id: string;
  duplicateOf: string | null;
  hash: string | null;
  createdAt: number;
  hidden: boolean;
  favorite: boolean;
  hearts: number;
  sharpness: number | null;
  guestId: string;
  spotId: string | null;
  /** Other flags on it (blurry, dark…): each costs it a place against the rest of its group. */
  flags: number;
}

export interface DuplicateGroup {
  /** Its earliest photo's id. */
  id: string;
  /** Oldest first. */
  members: string[];
  /** The one to keep: see `bestOfGroup`. */
  best: string;
}

/** Each group of two photos or more, and the group of each of their photos. */
export function duplicateGroups(photos: readonly GroupMember[]): { groups: DuplicateGroup[]; groupOf: Map<string, DuplicateGroup> } {
  const byId = new Map(photos.filter((p) => !p.hidden).map((p) => [p.id, p]));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    // Path compression: the next lookups of this chain are direct.
    for (let at = id; at !== root; ) {
      const next = parent.get(at)!;
      parent.set(at, root);
      at = next;
    }
    return root;
  };
  for (const p of byId.values()) parent.set(p.id, p.id);
  for (const p of byId.values()) {
    if (!p.duplicateOf || !byId.has(p.duplicateOf)) continue;
    const a = find(p.id);
    const b = find(p.duplicateOf);
    if (a !== b) parent.set(a, b);
  }
  const sets = new Map<string, GroupMember[]>();
  for (const p of byId.values()) {
    const root = find(p.id);
    sets.set(root, [...(sets.get(root) ?? []), p]);
  }
  const groups: DuplicateGroup[] = [];
  const groupOf = new Map<string, DuplicateGroup>();
  for (const members of sets.values()) {
    if (members.length < 2) continue;
    members.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const group = { id: members[0].id, members: members.map((m) => m.id), best: bestOfGroup(members) };
    groups.push(group);
    for (const m of members) groupOf.set(m.id, group);
  }
  return { groups, groupOf };
}

/**
 * The photo of a group to keep: the souvenir album's score (the hosts'
 * favorite, then the guests' hearts, then sharpness), minus a point per other
 * flag; the earliest on a tie.
 */
export function bestOfGroup(members: readonly GroupMember[]): string {
  const scores = scorePhotos(
    members.map((m) => ({ id: m.id, guestId: m.guestId, spotId: m.spotId, createdAt: m.createdAt, status: "visible" as const, favorite: m.favorite, hearts: m.hearts, sharpness: m.sharpness, duplicateOf: m.duplicateOf, video: false })),
  );
  let best = members[0];
  let top = -Infinity;
  for (const m of [...members].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))) {
    const score = scores.get(m.id)! - m.flags;
    if (score > top) {
      top = score;
      best = m;
    }
  }
  return best.id;
}

/** Bits between a photo and the closest other photo of its group (the confidence of "duplicate"), null outside one. */
export function distanceInGroup(id: string, group: DuplicateGroup | undefined, hashes: ReadonlyMap<string, string | null>): number | null {
  const own = hashes.get(id);
  if (!group || !own) return null;
  let closest: number | null = null;
  for (const other of group.members) {
    const hash = hashes.get(other);
    if (other === id || !hash) continue;
    const d = hammingDistance(own, hash);
    if (closest === null || d < closest) closest = d;
  }
  return closest;
}
