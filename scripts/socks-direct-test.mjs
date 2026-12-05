// OUTBOUND_PROXY=socks5://… : platform requests go straight through the SOCKS5 server (no HTTP proxy).
// Plain HTTP target here; set SOCKS_TLS_URL to also try an https URL through it (needs internet).
import http from "node:http";
import net from "node:net";
import assert from "node:assert/strict";
import { configureOutboundProxy, httpFetch } from "../dist/platforms/http.js";

const seen = [];
const socks = net.createServer((c) => {
  c.once("data", () => {
    c.write(Buffer.from([0x05, 0x00]));
    c.once("data", (req) => {
      let host, i;
      if (req[3] === 0x01) { host = [...req.subarray(4, 8)].join("."); i = 8; }
      else { const n = req[4]; host = req.subarray(5, 5 + n).toString(); i = 5 + n; }
      const port = req.readUInt16BE(i);
      seen.push(`${host}:${port}`);
      const up = net.connect(port, host, () => {
        c.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        c.pipe(up).pipe(c);
      });
      up.on("error", () => c.destroy());
    });
  });
});
await new Promise((r) => socks.listen(0, "127.0.0.1", r));
const target = http.createServer((_req, res) => res.end("hello"));
await new Promise((r) => target.listen(0, "127.0.0.1", r));

configureOutboundProxy(`socks5://127.0.0.1:${socks.address().port}`, ["bybit"]);
const res = await httpFetch(`http://127.0.0.1:${target.address().port}/`, { platform: "bybit" });
assert.equal(await res.text(), "hello");
assert.equal(seen.length, 1, "the bybit request went through SOCKS5");
await httpFetch(`http://127.0.0.1:${target.address().port}/`, { platform: "ig" });
assert.equal(seen.length, 1, "other platforms connect directly");
assert.throws(() => configureOutboundProxy("socks5://127.0.0.1:1", ["bybit"], "socks5://127.0.0.1:2"), /only applies/);

if (process.env.SOCKS_TLS_URL) {
  configureOutboundProxy(`socks5://127.0.0.1:${socks.address().port}`, ["bybit"]);
  const r = await httpFetch(process.env.SOCKS_TLS_URL, { platform: "bybit" });
  console.log("TLS through SOCKS5:", r.status, (await r.text()).trim().slice(0, 60));
  assert.ok(r.ok);
}
socks.close();
target.close();
console.log("socks-direct test ok");
