#!/usr/bin/env node

import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";

const bundled = JSON.parse(await readFile("src/domain/curriculum/bundled.json", "utf8"));
const requiredFiles = [
  "dist/index.html",
  "dist/manifest.webmanifest",
  "dist/sw.js",
  "dist/icons/icon-192.png",
  "dist/icons/icon-512.png",
  "dist/icons/maskable-512.png",
  "dist/icons/apple-touch-icon.png",
  "dist/legacy/math-trainer.html",
  "dist/curriculum-review.json",
  ...bundled.map(({ file }) => "dist/" + file),
];

await Promise.all(requiredFiles.map((path) => access(path)));

const [indexHtml, manifestSource, reviewPackageSource] = await Promise.all([
  readFile("dist/index.html", "utf8"),
  readFile("dist/manifest.webmanifest", "utf8"),
  readFile("dist/curriculum-review.json", "utf8"),
]);
const manifest = JSON.parse(manifestSource);
const reviewPackage = JSON.parse(reviewPackageSource);

if (reviewPackage.schemaVersion !== 1 || !reviewPackage.sourceFingerprint) {
  throw new Error("Curriculum review package has an unsupported schema or no source fingerprint");
}
if (!Array.isArray(reviewPackage.units) || reviewPackage.units.length === 0 || !Array.isArray(reviewPackage.proposals) || reviewPackage.proposals.length === 0) {
  throw new Error("Curriculum review package must contain units and proposals");
}
const proposalIds = new Set(reviewPackage.proposals.map(({ conceptId }) => conceptId));
const packagedConceptIds = reviewPackage.units.flatMap(({ conceptIds }) => conceptIds);
if (proposalIds.size !== reviewPackage.proposals.length || packagedConceptIds.length !== proposalIds.size || packagedConceptIds.some((id) => !proposalIds.has(id))) {
  throw new Error("Curriculum review package concept IDs are duplicated, missing, or unreferenced");
}
if (reviewPackage.units.some(({ reviewFingerprint }) => !reviewFingerprint)) {
  throw new Error("Every curriculum review unit must have a review fingerprint");
}

for (const field of ["id", "start_url", "scope"]) {
  if (!String(manifest[field]).startsWith("/utilities/")) {
    throw new Error(`manifest.${field} must be rooted at /utilities/: ${manifest[field]}`);
  }
}

for (const icon of manifest.icons ?? []) {
  if (!String(icon.src).startsWith("/utilities/")) {
    throw new Error(`Manifest icon escaped the GitHub Pages base: ${icon.src}`);
  }
}

const rootRelativeUrls = [...indexHtml.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]);
const escapedUrls = rootRelativeUrls.filter((url) => !url.startsWith("/utilities/"));
if (escapedUrls.length > 0) throw new Error(`Build contains URLs outside /utilities/: ${escapedUrls.join(", ")}`);

console.log(`Verified ${requiredFiles.length} required files, ${rootRelativeUrls.length} root-relative URLs, and ${proposalIds.size} curriculum proposals.`);

const audio = JSON.parse(await readFile("src/generated/englishAudio.json", "utf8"));
const worker = await readFile("dist/sw.js", "utf8");
const vocabulary = new Set(reviewPackage.proposals.map(({ en }) => en.trim().toLowerCase()));
for (const { id, file } of bundled) {
  const course = JSON.parse(await readFile("dist/" + file, "utf8"));
  if (course.curriculumId !== id || !worker.includes(file)) {
    throw new Error("Mismatched or unprecached curriculum: " + file);
  }
  for (const { en } of course.concepts) vocabulary.add(en.trim().toLowerCase());
}
async function verifyRecordings(audio, vocabulary, folder, prefix, sw) {
  for (const word of vocabulary) {
    if (!Object.hasOwn(audio.clips, word)) throw new Error("Missing recording: " + word);
  }
  const sizes = await Promise.all(audio.packs.map(async (name) => {
    const path = prefix + name;
    const bytes = await readFile(folder + path);
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    if (!name.endsWith("-" + hash + ".pack") || !sw.includes(path)) {
      throw new Error("Invalid or unprecached pronunciation pack: " + folder + path);
    }
    return bytes.length;
  }));
  for (const [word, [pack, offset, length]] of Object.entries(audio.clips)) {
    if (!Number.isInteger(pack) || sizes[pack] == null || !Number.isInteger(offset) || offset < 0 ||
        !Number.isInteger(length) || length <= 0 || offset + length > sizes[pack]) {
      throw new Error("Invalid clip bounds: " + word);
    }
  }
  console.log(`Verified ${vocabulary.size} recordings in ${sizes.length} precached packs under ${folder}${prefix}.`);
}

await verifyRecordings(audio, vocabulary, "dist/", "audio/en/", worker);
const russianAudio = JSON.parse(await readFile("src/generated/russianAudio.json", "utf8"));
const russianSentences = JSON.parse(await readFile("src/generated/russianSentences.json", "utf8"));
const { words } = JSON.parse(await readFile("src/subjects/russian-words.json", "utf8"));

for (const subject of ["russian", "multiplication"]) {
  const base = "/utilities/" + subject + "/";
  const folder = "dist/" + subject + "/";
  const subjectManifest = JSON.parse(await readFile(folder + "manifest.webmanifest", "utf8"));
  for (const field of ["id", "start_url", "scope"]) {
    if (subjectManifest[field] !== base) throw new Error(subject + " has an incorrect " + field);
  }
  const shell = await readFile(folder + "index.html", "utf8");
  const sw = await readFile(folder + "sw.js", "utf8");
  for (const [, url] of shell.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const pathname = new URL(url, "https://example.org" + base).pathname;
    if (!pathname.startsWith(base)) throw new Error("Unscoped subject asset: " + url);
    const path = pathname.slice(base.length);
    await access(folder + path);
    if (!sw.includes(path)) throw new Error("Missing subject precache entry: " + path);
  }
  if (sw.includes("audio/en/") || sw.includes("curriculum-review.json") || bundled.some(({ file }) => sw.includes(file))) {
    throw new Error("English assets leaked into " + subject);
  }
  if (subject === "russian") {
    await verifyRecordings(russianAudio, new Set(words.map(({ word }) => word)), folder, "audio/", sw);
    await verifyRecordings(russianSentences, new Set(words.map(({ context }) => context).filter(Boolean)), folder, "audio/", sw);
  } else if (sw.includes("audio/")) {
    throw new Error("Pronunciation packs leaked into multiplication");
  }
}
console.log("Verified both subject installs and their offline assets.");
