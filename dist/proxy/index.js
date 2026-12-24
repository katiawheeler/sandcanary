/******/ (() => { // webpackBootstrap
/******/ 	"use strict";
/******/ 	// The require scope
/******/ 	var __nccwpck_require__ = {};
/******/ 	
/************************************************************************/
/******/ 	/* webpack/runtime/compat get default export */
/******/ 	(() => {
/******/ 		// getDefaultExport function for compatibility with non-harmony modules
/******/ 		__nccwpck_require__.n = (module) => {
/******/ 			var getter = module && module.__esModule ?
/******/ 				() => (module['default']) :
/******/ 				() => (module);
/******/ 			__nccwpck_require__.d(getter, { a: getter });
/******/ 			return getter;
/******/ 		};
/******/ 	})();
/******/ 	
/******/ 	/* webpack/runtime/define property getters */
/******/ 	(() => {
/******/ 		// define getter functions for harmony exports
/******/ 		__nccwpck_require__.d = (exports, definition) => {
/******/ 			for(var key in definition) {
/******/ 				if(__nccwpck_require__.o(definition, key) && !__nccwpck_require__.o(exports, key)) {
/******/ 					Object.defineProperty(exports, key, { enumerable: true, get: definition[key] });
/******/ 				}
/******/ 			}
/******/ 		};
/******/ 	})();
/******/ 	
/******/ 	/* webpack/runtime/hasOwnProperty shorthand */
/******/ 	(() => {
/******/ 		__nccwpck_require__.o = (obj, prop) => (Object.prototype.hasOwnProperty.call(obj, prop))
/******/ 	})();
/******/ 	
/************************************************************************/
var __webpack_exports__ = {};

;// CONCATENATED MODULE: external "node:fs"
const external_node_fs_namespaceObject = require("node:fs");
;// CONCATENATED MODULE: external "node:http"
const external_node_http_namespaceObject = require("node:http");
var external_node_http_default = /*#__PURE__*/__nccwpck_require__.n(external_node_http_namespaceObject);
;// CONCATENATED MODULE: external "node:net"
const external_node_net_namespaceObject = require("node:net");
var external_node_net_default = /*#__PURE__*/__nccwpck_require__.n(external_node_net_namespaceObject);
;// CONCATENATED MODULE: ./src/profiles/match.ts
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
function normalizeHost(host) {
    let value = host.trim().toLowerCase();
    if (value.startsWith("[")) {
        const end = value.indexOf("]");
        value = end >= 0 ? value.slice(1, end) : value;
    }
    if (value.endsWith("."))
        value = value.slice(0, -1);
    return value;
}
function isIp(host) {
    if (IPV4.test(host))
        return true;
    return host.includes(":") && /^[0-9a-f:]+$/i.test(host);
}
function parseEntry(raw) {
    let value = raw.trim();
    let scheme = null;
    const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value);
    if (schemeMatch?.[1]) {
        scheme = schemeMatch[1].toLowerCase();
        value = value.slice(schemeMatch[0].length);
    }
    const at = value.indexOf("@");
    if (at >= 0 && !value.startsWith("*."))
        value = value.slice(at + 1);
    let path = null;
    const slash = value.indexOf("/");
    if (slash >= 0) {
        path = value.slice(slash) || "/";
        if (path === "/")
            path = null;
        value = value.slice(0, slash);
    }
    let host = value;
    if (host.startsWith("[")) {
        const end = host.indexOf("]");
        host = end >= 0 ? host.slice(1, end) : host;
    }
    else {
        const colon = host.lastIndexOf(":");
        if (colon > 0 && /^\d+$/.test(host.slice(colon + 1)) && !host.slice(0, colon).includes(":")) {
            host = host.slice(0, colon);
        }
    }
    host = normalizeHost(host);
    if (host.startsWith("*.")) {
        return { raw, kind: "wildcard", host: host.slice(2), scheme, path };
    }
    if (isIp(host))
        return { raw, kind: "ip", host, scheme, path };
    if (path)
        return { raw, kind: "url", host, scheme, path };
    return { raw, kind: "domain", host, scheme, path: null };
}
function parseEntries(raw) {
    return raw.map((entry) => parseEntry(entry)).filter((entry) => entry.host.length > 0);
}
function hostMatchesDomain(host, domain) {
    const left = normalizeHost(host);
    const right = normalizeHost(domain);
    return left === right || left.endsWith(`.${right}`);
}
function decide(request, entries, mode, never = [], recommended = []) {
    const host = normalizeHost(request.host);
    const normalized = { ...request, host };
    if (mode === "record")
        return { allowed: true, matched: null, partial: false };
    const neverHit = never.find((entry) => entryMatches(normalized, entry) === "yes");
    const recommendedHit = recommended.some((entry) => entryMatches(normalized, entry) === "yes");
    if (neverHit && !recommendedHit) {
        return { allowed: false, matched: neverHit.raw, partial: false };
    }
    for (const entry of entries) {
        if (entryMatches(normalized, entry) === "yes") {
            return { allowed: true, matched: entry.raw, partial: false };
        }
    }
    const partial = entries.find((entry) => entry.kind === "url" && entry.path && hostMatchesDomain(host, entry.host) && request.method === "CONNECT");
    if (partial)
        return { allowed: false, matched: partial.raw, partial: true };
    return { allowed: false, matched: null, partial: false };
}
function entryCoversHost(host, entries) {
    const decision = decide({ host, port: 443, method: "CONNECT", scheme: "https", path: null }, entries, "enforce");
    return decision.allowed ? decision.matched : null;
}
function entryMatches(request, entry) {
    const host = request.host;
    if (entry.kind === "ip")
        return host === entry.host ? "yes" : "no";
    if (entry.kind === "wildcard") {
        if (host === entry.host || !host.endsWith(`.${entry.host}`))
            return "no";
        return schemeAndPath(request, entry);
    }
    if (!hostMatchesDomain(host, entry.host))
        return "no";
    return schemeAndPath(request, entry);
}
function schemeAndPath(request, entry) {
    if (entry.scheme && request.scheme && !schemeAgrees(entry.scheme, request))
        return "no";
    if (!entry.path)
        return "yes";
    if (request.method === "CONNECT" || !request.path)
        return "no";
    const wanted = entry.path.endsWith("/") ? entry.path : `${entry.path}/`;
    const path = request.path.startsWith("/") ? request.path : `/${request.path}`;
    const got = path.endsWith("/") ? path : `${path}/`;
    if (got.startsWith(wanted) || path === entry.path.replace(/\/$/, ""))
        return "yes";
    return "no";
}
function schemeAgrees(entryScheme, request) {
    if (entryScheme === request.scheme)
        return true;
    if ((entryScheme === "https" || entryScheme === "wss") && request.method === "CONNECT")
        return true;
    if (entryScheme === "http" && request.method === "HTTP" && request.scheme === "http")
        return true;
    return false;
}
function splitHostPort(target, fallbackPort) {
    if (target.startsWith("[")) {
        const end = target.indexOf("]");
        const host = end >= 0 ? target.slice(1, end) : target;
        const rest = end >= 0 ? target.slice(end + 1) : "";
        const port = rest.startsWith(":") ? Number(rest.slice(1)) : fallbackPort;
        return { host, port: Number.isFinite(port) ? port : fallbackPort };
    }
    const colon = target.lastIndexOf(":");
    if (colon > 0 && /^\d+$/.test(target.slice(colon + 1))) {
        return { host: target.slice(0, colon), port: Number(target.slice(colon + 1)) };
    }
    return { host: target, port: fallbackPort };
}
function parentDomain(host) {
    const normalized = normalizeHost(host);
    if (isIp(normalized))
        return null;
    const labels = normalized.split(".");
    if (labels.length < 3)
        return null;
    return labels.slice(1).join(".");
}

;// CONCATENATED MODULE: ./src/rehearse/proxy.ts



function startProxy(options) {
    const server = external_node_http_default().createServer((req, res) => {
        const target = absoluteTarget(req);
        const control = safeControl(options.readControl);
        const decision = decide({
            host: target.host,
            port: target.port,
            method: "HTTP",
            scheme: target.scheme,
            path: target.path,
        }, control.entries, control.mode, control.never, control.recommended);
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
        const decision = decide({ host: target.host, port: target.port, method: "CONNECT", scheme: "https", path: null }, control.entries, control.mode, control.never, control.recommended);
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
                close: () => new Promise((done, fail) => {
                    server.close((error) => (error ? fail(error) : done()));
                }),
            });
        });
    });
}
function safeControl(read) {
    try {
        const control = read();
        return {
            mode: control.mode === "record" ? "record" : "enforce",
            entries: parseEntries(control.entries ?? []),
            never: parseEntries(control.never ?? []),
            recommended: parseEntries(control.recommended ?? []),
            offlineStub: Boolean(control.offlineStub),
        };
    }
    catch {
        return { mode: "enforce", entries: [], never: [], recommended: [], offlineStub: false };
    }
}
function log(write, event) {
    try {
        write({ ts: new Date().toISOString(), ...event });
    }
    catch {
        // A log failure must not open the network.
    }
}
function absoluteTarget(req) {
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
function forwardHttp(req, res, target) {
    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    delete headers["proxy-authorization"];
    const upstream = external_node_http_default().request({
        host: target.host,
        port: target.port,
        method: req.method,
        path: target.path,
        headers,
    }, (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
    });
    upstream.on("error", () => {
        if (!res.headersSent)
            res.writeHead(502, { "content-type": "text/plain" });
        res.end("bad gateway\n");
    });
    req.pipe(upstream);
}
function tunnel(socket, head, host, port) {
    const upstream = external_node_net_default().connect(port, host, () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0)
            upstream.write(head);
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

;// CONCATENATED MODULE: ./src/rehearse/proxy-entry.ts


const controlPath = process.env.SANDCANARY_CONTROL ?? "/var/log/sandcanary/control.json";
const logPath = process.env.SANDCANARY_LOG ?? "/var/log/sandcanary/events.jsonl";
const port = Number(process.env.SANDCANARY_PORT ?? "8877");
function readControl() {
    try {
        return JSON.parse((0,external_node_fs_namespaceObject.readFileSync)(controlPath, "utf8"));
    }
    catch {
        return { mode: "enforce", entries: [], never: [], recommended: [], offlineStub: false };
    }
}
startProxy({
    host: "0.0.0.0",
    port,
    readControl,
    writeEvent: (event) => {
        (0,external_node_fs_namespaceObject.appendFileSync)(logPath, `${JSON.stringify(event)}\n`);
    },
})
    .then((handle) => {
    process.stdout.write(`sandcanary-proxy ${handle.port}\n`);
})
    .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
});

module.exports = __webpack_exports__;
/******/ })()
;