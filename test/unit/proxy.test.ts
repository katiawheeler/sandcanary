import http from "node:http";
import net from "node:net";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { startProxy, type ProxyControl, type ProxyEvent } from "../../src/rehearse/proxy.js";

async function withProxy(control: ProxyControl, fn: (port: number, events: ProxyEvent[]) => Promise<void>): Promise<void> {
  const events: ProxyEvent[] = [];
  const proxy = await startProxy({
    host: "127.0.0.1",
    port: 0,
    readControl: () => control,
    writeEvent: (event) => events.push(event),
  });
  try {
    await fn(proxy.port, events);
  } finally {
    await proxy.close();
  }
}

function connectStatus(port: number, host: string, payload?: string): Promise<{ status: string; echoed: string }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`);
      if (payload) socket.write(payload);
    });
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.includes("\r\n\r\n") && (!payload || buffer.includes("ECHO"))) {
        const status = buffer.split("\r\n")[0] ?? "";
        socket.end();
        resolve({ status, echoed: buffer });
      }
    });
    socket.setTimeout(3000, () => {
      socket.destroy();
      reject(new Error(`timeout: ${buffer}`));
    });
    socket.on("error", reject);
  });
}

describe("proxy", () => {
  it("tunnels CONNECT without reading the payload", async () => {
    const upstream = net.createServer((socket) => {
      socket.on("data", (chunk) => {
        expect(chunk.toString("utf8")).toBe("CLIENTHELLO");
        socket.write("ECHO");
      });
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    const address = upstream.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const control: ProxyControl = { mode: "record", entries: [], offlineStub: false };
    try {
      await withProxy(control, async (port) => {
        const socket = net.connect(port, "127.0.0.1");
        await once(socket, "connect");
        socket.write(`CONNECT 127.0.0.1:${address.port} HTTP/1.1\r\nHost: 127.0.0.1:${address.port}\r\n\r\n`);
        const header = await once(socket, "data");
        expect(header[0].toString("utf8")).toContain("200");
        socket.write("CLIENTHELLO");
        const body = await once(socket, "data");
        expect(body[0].toString("utf8")).toContain("ECHO");
        socket.end();
      });
    } finally {
      upstream.close();
    }
  });

  it("denies CONNECT that is not allowed and logs host, port, and time", async () => {
    await withProxy({ mode: "enforce", entries: ["allowed.example"], offlineStub: false }, async (port, events) => {
      const denied = await connectStatus(port, "blocked.example");
      expect(denied.status).toContain("403");
      const allowed = await connectStatus(port, "api.allowed.example");
      expect(allowed.status).toMatch(/200|502/);
      const denial = events.find((event) => event.host === "blocked.example");
      expect(denial?.decision).toBe("denied");
      expect(denial?.port).toBe(443);
      expect(denial?.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(denial?.method).toBe("CONNECT");
    });
  });

  it("answers 502 for allowed hosts in the offline stub and does not open upstream", async () => {
    let accepted = 0;
    const upstream = net.createServer(() => {
      accepted += 1;
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    try {
      await withProxy({ mode: "record", entries: [], offlineStub: true }, async (port, events) => {
        const result = await connectStatus(port, "registry.npmjs.org");
        expect(result.status).toContain("502");
        expect(events[0]?.decision).toBe("allowed");
        expect(accepted).toBe(0);
      });
    } finally {
      upstream.close();
    }
  });

  it("forwards and denies plain HTTP without TLS interception", async () => {
    const origin = http.createServer((req, res) => {
      res.end(`path:${req.url}`);
    });
    origin.listen(0, "127.0.0.1");
    await once(origin, "listening");
    const address = origin.address();
    if (!address || typeof address === "string") throw new Error("no port");
    try {
      await withProxy({ mode: "enforce", entries: ["127.0.0.1"], offlineStub: false }, async (port) => {
        const ok = await new Promise<string>((resolve, reject) => {
          const req = http.request(
            {
              host: "127.0.0.1",
              port,
              method: "GET",
              path: `http://127.0.0.1:${address.port}/files/a`,
              headers: { host: `127.0.0.1:${address.port}` },
            },
            (res) => {
              let body = "";
              res.on("data", (chunk) => {
                body += chunk;
              });
              res.on("end", () => resolve(`${res.statusCode}:${body}`));
            },
          );
          req.on("error", reject);
          req.end();
        });
        expect(ok).toContain("path:/files/a");
        const denied = await new Promise<number>((resolve, reject) => {
          const req = http.request(
            { host: "127.0.0.1", port, method: "GET", path: "http://nope.test/secret", headers: { host: "nope.test" } },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.on("error", reject);
          req.end();
        });
        expect(denied).toBe(403);
      });
    } finally {
      origin.close();
    }
  });
});
