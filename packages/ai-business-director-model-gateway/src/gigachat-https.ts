import { request as httpsRequest, Agent } from "node:https";
import { GIGACHAT_ROOT_CA } from "./gigachat-root-ca";

// GigaChat uses the Russian Trusted Root CA, which is not included in Node's
// default Mozilla trust store. Scope this CA to the two fixed GigaChat hosts;
// keep certificate verification enabled and do not change global TLS settings.
const gigachatAgent = new Agent({ ca: GIGACHAT_ROOT_CA, keepAlive: true });
const ALLOWED_HOSTS = new Set(["ngw.devices.sberbank.ru", "api.giga.chat"]);

export const gigachatFetch: typeof fetch = async (input, init) => {
  const request = input instanceof Request ? new Request(input, init) : new Request(input, init);
  const url = new URL(request.url);
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error("gigachat_request_host_not_allowed");
  }

  const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
  const headers = Object.fromEntries(request.headers.entries());

  return new Promise<Response>((resolve, reject) => {
    const outgoing = httpsRequest(url, {
      method: request.method,
      headers,
      agent: gigachatAgent,
      signal: request.signal,
    }, incoming => {
      const chunks: Buffer[] = [];
      incoming.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      incoming.on("error", reject);
      incoming.on("end", () => {
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (typeof value === "string") responseHeaders.set(name, value);
          else if (Array.isArray(value)) responseHeaders.set(name, value.join(", "));
        }
        const status = incoming.statusCode ?? 502;
        resolve(new Response(Buffer.concat(chunks), { status, headers: responseHeaders }));
      });
    });

    outgoing.on("error", reject);
    if (body?.length) outgoing.write(body);
    outgoing.end();
  });
};
