import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Just enough WebDAV, answering like a Nextcloud: Basic auth, PROPFIND (207),
 * MKCOL (201, or 405 when the folder exists), PUT (201, or 204 over an
 * existing file). Files are kept in memory by their decoded path.
 */
export interface FakeWebdav {
  /** The WebDAV root to configure, with its trailing slash. */
  url: string;
  user: string;
  password: string;
  files: Map<string, Buffer>;
  folders: Set<string>;
  /** PUT calls, overwrites included. */
  puts: number;
  failPuts(status: number, times: number): void;
  close(): Promise<void>;
}

export async function startFakeWebdav({ user = "lea", password = "app-password", port = 0 }: { user?: string; password?: string; port?: number } = {}): Promise<FakeWebdav> {
  const files = new Map<string, Buffer>();
  const folders = new Set<string>();
  let failing = { status: 0, times: 0 };
  let puts = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      if (req.headers.authorization !== `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`) return res.writeHead(401).end();
      const path = decodeURIComponent(new URL(req.url!, "http://dav").pathname);
      if (req.method === "PROPFIND") return res.writeHead(207, { "Content-Type": "application/xml" }).end("<d:multistatus xmlns:d='DAV:'/>");
      if (req.method === "MKCOL") {
        if (folders.has(path)) return res.writeHead(405).end();
        folders.add(path);
        return res.writeHead(201).end();
      }
      if (req.method === "PUT") {
        puts++;
        if (failing.times > 0) {
          failing.times--;
          return res.writeHead(failing.status).end();
        }
        const existed = files.has(path);
        files.set(path, Buffer.concat(chunks));
        return res.writeHead(existed ? 204 : 201).end();
      }
      res.writeHead(405).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/remote.php/dav/files/${user}/`,
    user,
    password,
    files,
    folders,
    get puts() {
      return puts;
    },
    failPuts(status, times) {
      failing = { status, times };
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
