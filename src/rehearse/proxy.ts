import http from "node:http";
import net from "node:net";
import { Duplex } from "node:stream";
import { decide, parseEntries, splitHostPort, type AllowEntry } from "../profiles/match.js";

export interface ProxyControl {
  mode: "record" | "enforce";
  entries: string[];
  never?: string[];
  recommended?: string[];
  offlineStub: boolean;
}

export interface ProxyEvent {
  ts: string;
  host: string;
  port: number;
  decision: "allowed" | "denied";
  method: string;
  path: string | null;
  matched: string | null;
}

export interface ProxyHandle {
  port: number;
  close: () => Promise<void>;
}

export function startProxy(options: {
  host?: string;
  port?: number;
  readControl: () => ProxyControl;
  writeEvent: (event: ProxyEvent) => void;
}): Promise<ProxyHandle> {
  const server = http.createServer((req, res) => {
    const target = absoluteTarget(req);
    const control = safeControl(options.readControl);
    const decision = decide(
      {
        host: target.host,
        port: target.port,
        method: "HTTP",
        scheme: target.scheme,
        path: target.path,
      },
      control.entries,
      control.mode,
      control.never,
      control.recommended,
    );
    log(options.writeEvent, {
      host: target.host,
      port: target.port,
      decision: decision.allowed ? "allowed" : "denied",
      method: req.method ?? "GET",
      path: target.path,
      matched: decision.matched,
    });
    if (!decision.allowed) {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("denied by sandcanary proxy\n");
      return;
    }
    if (control.offlineStub) {
      res.writeHead(502, { "content-type": "text/plain" });
      res.end("sandcanary offline stub\n");
      return;
    }
    forwardHttp(req, res, target);
  });

  server.on("clientError", (_error, socket) => {
    socket.destroy();
  });

  server.on("connect", (req, socket, head) => {
    socket.on("error", () => {
      socket.destroy();
    });
    const target = splitHostPort(req.url ?? "", 443);
    const control = safeControl(options.readControl);
    const decision = decide(
      { host: target.host, port: target.port, method: "CONNECT", scheme: "https", path: null },
      control.entries,
      control.mode,
      control.never,
      control.recommended,
    );
    log(options.writeEvent, {
      host: target.host,
      port: target.port,
      decision: decision.allowed ? "allowed" : "denied",
      method: "CONNECT",
      path: null,
      matched: decision.matched,
    });
    if (!decision.allowed) {
      socket.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      socket.end();
      return;
    }
    if (control.offlineStub) {
      socket.write("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
      socket.end();
      return;
    }
    tunnel(socket, head, target.host, target.port);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("sandcanary proxy did not bind a TCP port"));
        return;
      }
      resolve({
        port: address.port,
        close: () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

function safeControl(read: () => ProxyControl): {
  mode: "record" | "enforce";
  entries: AllowEntry[];
  never: AllowEntry[];
  recommended: AllowEntry[];
  offlineStub: boolean;
} {
  try {
    const control = read();
    return {
      mode: control.mode === "record" ? "record" : "enforce",
      entries: parseEntries(control.entries ?? []),
      never: parseEntries(control.never ?? []),
      recommended: parseEntries(control.recommended ?? []),
      offlineStub: Boolean(control.offlineStub),
    };
  } catch {
    return { mode: "enforce", entries: [], never: [], recommended: [], offlineStub: false };
  }
}

function log(write: (event: ProxyEvent) => void, event: Omit<ProxyEvent, "ts">): void {
  try {
    write({ ts: new Date().toISOString(), ...event });
  } catch {
    // A log failure must not open the network.
  }
}

function absoluteTarget(req: http.IncomingMessage): { host: string; port: number; path: string; scheme: string } {
  const raw = req.url ?? "/";
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    const url = new URL(raw);
    return {
      host: url.hostname,
      port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      scheme: url.protocol.replace(":", ""),
    };
  }
  const hostHeader = req.headers.host ?? "localhost";
  const parsed = splitHostPort(hostHeader, 80);
  return { host: parsed.host, port: parsed.port, path: raw, scheme: "http" };
}

function forwardHttp(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  target: { host: string; port: number; path: string },
): void {
  const headers = { ...req.headers };
  delete headers["proxy-connection"];
  delete headers["proxy-authorization"];
  const upstream = http.request(
    {
      host: target.host,
      port: target.port,
      method: req.method,
      path: target.path,
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
    res.end("bad gateway\n");
  });
  req.pipe(upstream);
}

function tunnel(socket: Duplex, head: Buffer, host: string, port: number): void {
  const upstream = net.connect(port, host, () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => {
    if (!socket.destroyed) {
      socket.write("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
      socket.end();
    }
  });
  socket.on("error", () => upstream.destroy());
}
