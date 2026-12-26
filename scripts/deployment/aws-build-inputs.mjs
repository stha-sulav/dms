import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";

const inputs = resolve(".build-inputs");
const fontDirectory = resolve(inputs, "fonts");
const mirror = "http://127.0.0.1:5817";
const fontQueries = [
  "Instrument+Sans:wght@400;500;600",
  "Plus+Jakarta+Sans:wght@600;700",
  "Red+Hat+Mono:wght@500;600",
];
const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/104.0.0.0 Safari/537.36";

async function download(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": userAgent },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Public build input download failed (${response.status}): ${url}`);
  return response;
}

async function downloadInputs() {
  await mkdir(fontDirectory, { recursive: true });
  const cssByUrl = {};
  for (const query of fontQueries) {
    const stylesheetUrl = `https://fonts.googleapis.com/css2?family=${query}&display=swap`;
    let css = await (await download(stylesheetUrl)).text();
    const urls = [...new Set([...css.matchAll(/url\(([^)]+)\)/g)].map((match) => match[1]))];
    if (urls.length === 0) throw new Error("Google Fonts stylesheet contains no font URLs.");
    for (const url of urls) {
      if (new URL(url).origin !== "https://fonts.gstatic.com") {
        throw new Error("Unexpected Google Fonts asset origin.");
      }
      const name = `${createHash("sha256").update(url).digest("hex")}.woff2`;
      const bytes = Buffer.from(await (await download(url)).arrayBuffer());
      if (bytes.toString("ascii", 0, 4) !== "wOF2") throw new Error("Invalid Google Fonts WOFF2 asset.");
      await writeFile(resolve(fontDirectory, name), bytes);
      css = css.replaceAll(`url(${url})`, `url(${mirror}/${name})`);
    }
    cssByUrl[stylesheetUrl] = css;
  }
  await writeFile(resolve(inputs, "google-fonts.cjs"), `module.exports = ${JSON.stringify(cssByUrl)};\n`);

  const ca = await download("https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem");
  await writeFile(resolve(inputs, "us-east-1-bundle.pem"), await ca.text());
}

async function buildOffline() {
  // Turbopack can replay the public stylesheets and fetch their real font files over loopback.
  const server = createServer(async (request, response) => {
    if (!/^\/[a-f0-9]{64}\.woff2$/.test(request.url ?? "")) {
      response.writeHead(404).end();
      return;
    }
    try {
      const bytes = await readFile(resolve(fontDirectory, request.url.slice(1)));
      response.writeHead(200, { "Content-Type": "font/woff2" }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(5817, "127.0.0.1");
  await once(server, "listening");
  try {
    const child = spawn("npm", ["run", "build"], {
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://dms_build_only_marker@127.0.0.1:1/dms_build_only_marker",
        NEXT_FONT_GOOGLE_MOCKED_RESPONSES: resolve(inputs, "google-fonts.cjs"),
        NO_PROXY: "127.0.0.1,localhost",
        no_proxy: "127.0.0.1,localhost",
      },
      stdio: "inherit",
    });
    const [code] = await once(child, "exit");
    if (code !== 0) throw new Error("Next.js production build failed.");
  } finally {
    server.close();
  }
}

async function bundleRetainedFontUrls() {
  // With replayed Google Fonts CSS, Turbopack can leave loopback URLs in
  // compiled stylesheets instead of emitting the font assets.
  const staticRoot = resolve(".next/static");
  const media = resolve(staticRoot, "media");
  const fontUrl = /http:\/\/127\.0\.0\.1:5817\/([a-f0-9]{64}\.woff2)/g;
  await mkdir(media, { recursive: true });
  for (const file of await readdir(staticRoot, { recursive: true })) {
    if (!file.endsWith(".css")) continue;
    const path = resolve(staticRoot, file);
    const css = await readFile(path, "utf8");
    const urls = [...css.matchAll(fontUrl)];
    if (urls.length === 0) continue;
    for (const name of new Set(urls.map((match) => match[1]))) {
      const font = await readFile(resolve(fontDirectory, name));
      if (font.toString("ascii", 0, 4) !== "wOF2")
        throw new Error(`Invalid retained font asset: ${name}`);
      await writeFile(resolve(media, name), font);
    }
    await writeFile(path, css.replaceAll(fontUrl, "/_next/static/media/$1"));
  }
}

if (process.argv[2] === "download") await downloadInputs();
else if (process.argv[2] === "build") await buildOffline();
else if (process.argv[2] === "build-standard-report") {
  await buildOffline();
  await bundleRetainedFontUrls();
} else throw new Error("Expected download, build or build-standard-report.");
