import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const read = (path) =>
  readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim();
const texts = new Map();
const lines = [
  "MangQuant • Windows x64 dependency inventory",
  "Includes build dependencies. License identifiers are from package metadata.",
  "Numbers refer to the license and notice texts below.",
  "WebView2Loader.dll is part of the Microsoft Edge WebView2 SDK.",
  "https://www.nuget.org/packages/Microsoft.Web.WebView2/",
  "",
];
function add(dir, name, license) {
  const refs = [];
  for (const file of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (
      !file.isFile() ||
      !/^(license|licence|notice|copying|copyright|unlicense)([.-]|$)/i.test(
        file.name,
      )
    )
      continue;
    const text = read(join(dir, file.name));
    if (!text) continue;
    if (!texts.has(text)) texts.set(text, texts.size + 1);
    refs.push(texts.get(text));
  }
  lines.push(
    name + " | " + license + (refs.length ? " | " + refs.join(", ") : ""),
  );
}
const lock = JSON.parse(read("package-lock.json"));
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path || pkg.dev) continue;
  const info = JSON.parse(read(path + "/package.json"));
  add(path, info.name + " " + info.version, info.license);
}
const meta = JSON.parse(
  execFileSync(
    "cargo",
    [
      "metadata",
      "--locked",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--format-version",
      "1",
      "--filter-platform",
      "x86_64-pc-windows-gnu",
    ],
    { maxBuffer: 16000000 },
  ),
);
for (const pkg of meta.packages) {
  if (pkg.source)
    add(dirname(pkg.manifest_path), pkg.name + " " + pkg.version, pkg.license);
}
for (const [text, i] of texts) lines.push("\n===== " + i + " =====\n", text);
writeFileSync("THIRD-PARTY-NOTICES.txt", lines.join("\n") + "\n");
