import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A stand-in for an Immich server, following the parts of its REST API the
 * library sync uses, as documented for Immich 3.4 (the OpenAPI spec of
 * immich-app/immich): `x-api-key` on every call but the version,
 * `POST /api/assets` as multipart with `assetData`, `fileCreatedAt` and
 * `fileModifiedAt` required (plus `deviceAssetId` and `deviceId` before 3.0),
 * `201 { id, status: "created" }` or, for a file it already has (same SHA-1),
 * `200 { id, status: "duplicate" }`; albums listed, created, and filled with
 * `PUT /api/albums/{id}/assets` answering `[{ id, success, error? }]`.
 */

export interface FakeAsset {
  id: string;
  checksum: string;
  filename: string;
  size: number;
  fields: Record<string, string>;
}

export interface FakeImmich {
  url: string;
  apiKey: string;
  assets: Map<string, FakeAsset>;
  albums: Map<string, { albumName: string; assetIds: Set<string> }>;
  /** `POST /api/assets` calls, duplicates included. */
  uploads: number;
  requests: { method: string; path: string }[];
  /** The next `times` uploads answer `status` (a server down, a full disk). */
  failUploads(status: number, times: number): void;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Just enough multipart/form-data: named fields, and files with their name. */
export function parseMultipart(body: Buffer, contentType: string): { fields: Record<string, string>; files: Record<string, { filename: string; type: string; data: Buffer }> } {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  if (!boundary) throw new Error("no boundary");
  const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  const fields: Record<string, string> = {};
  const files: Record<string, { filename: string; type: string; data: Buffer }> = {};
  let start = body.indexOf(delimiter);
  while (start !== -1) {
    const next = body.indexOf(delimiter, start + delimiter.length);
    if (next === -1) break;
    const part = body.subarray(start + delimiter.length + 2, next - 2);
    const split = part.indexOf("\r\n\r\n");
    const headers = part.subarray(0, split).toString("utf8");
    const data = part.subarray(split + 4);
    const name = /name="([^"]*)"/.exec(headers)?.[1] ?? "";
    const filename = /filename="([^"]*)"/.exec(headers)?.[1];
    if (filename !== undefined) files[name] = { filename, type: /Content-Type: (.*)/i.exec(headers)?.[1]?.trim() ?? "", data };
    else fields[name] = data.toString("utf8");
    start = next;
  }
  return { fields, files };
}

export async function startFakeImmich({ apiKey = "immich-test-key", version = [3, 4, 2], port = 0 }: { apiKey?: string; version?: [number, number, number] | number[]; port?: number } = {}): Promise<FakeImmich> {
  const assets = new Map<string, FakeAsset>();
  const albums = new Map<string, { albumName: string; assetIds: Set<string> }>();
  const requests: { method: string; path: string }[] = [];
  let failing: { status: number; times: number } = { status: 0, times: 0 };
  let uploads = 0;

  const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const albumDto = (id: string) => {
    const a = albums.get(id)!;
    return { id, albumName: a.albumName, assetCount: a.assetIds.size, shared: false, description: "", albumUsers: [] };
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://immich");
    const path = url.pathname;
    requests.push({ method: req.method!, path });
    const body = await readBody(req);
    if (req.method === "GET" && path === "/api/server/version") return json(res, 200, { major: version[0], minor: version[1], patch: version[2] });
    if (req.headers["x-api-key"] !== apiKey) return json(res, 401, { message: "Invalid API key", statusCode: 401 });

    if (req.method === "GET" && path === "/api/users/me") return json(res, 200, { id: randomUUID(), name: "Léa", email: "lea@example.test" });

    if (req.method === "GET" && path === "/api/albums") {
      const name = url.searchParams.get("name");
      return json(res, 200, [...albums.keys()].filter((id) => !name || albums.get(id)!.albumName === name).map(albumDto));
    }
    if (req.method === "POST" && path === "/api/albums") {
      const { albumName } = JSON.parse(body.toString("utf8")) as { albumName?: string };
      if (!albumName) return json(res, 400, { message: ["albumName must be a string"] });
      const id = randomUUID();
      albums.set(id, { albumName, assetIds: new Set() });
      return json(res, 201, albumDto(id));
    }
    const albumAssets = /^\/api\/albums\/([^/]+)\/assets$/.exec(path);
    if (req.method === "PUT" && albumAssets) {
      const album = albums.get(decodeURIComponent(albumAssets[1]));
      if (!album) return json(res, 400, { message: "Not found or no album.read access" });
      const { ids } = JSON.parse(body.toString("utf8")) as { ids: string[] };
      return json(
        res,
        200,
        ids.map((id) => {
          if (!assets.has(id)) return { id, success: false, error: "not_found" };
          if (album.assetIds.has(id)) return { id, success: false, error: "duplicate" };
          album.assetIds.add(id);
          return { id, success: true };
        }),
      );
    }
    if (req.method === "POST" && path === "/api/assets") {
      uploads++;
      if (failing.times > 0) {
        failing.times--;
        return json(res, failing.status, { message: "Simulated failure" });
      }
      const { fields, files } = parseMultipart(body, String(req.headers["content-type"]));
      const required = ["fileCreatedAt", "fileModifiedAt", ...(version[0] < 3 ? ["deviceAssetId", "deviceId"] : [])];
      const missing = required.filter((f) => !fields[f]);
      if (!files.assetData || missing.length) return json(res, 400, { message: missing.map((f) => `${f} must be a string`) });
      if (Number(req.headers["content-length"]) !== body.length) return json(res, 400, { message: "Bad length" });
      const checksum = createHash("sha1").update(files.assetData.data).digest("base64");
      const existing = [...assets.values()].find((a) => a.checksum === checksum);
      if (existing) return json(res, 200, { id: existing.id, status: "duplicate" });
      const id = randomUUID();
      assets.set(id, { id, checksum, filename: files.assetData.filename, size: files.assetData.data.length, fields });
      return json(res, 201, { id, status: "created" });
    }
    json(res, 404, { message: "Not found" });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    apiKey,
    assets,
    albums,
    get uploads() {
      return uploads;
    },
    requests,
    failUploads(status, times) {
      failing = { status, times };
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
