const repo = "luizgdemarchi/pata-desktop";
const releasesUrl = "https://github.com/" + repo + "/releases";

// pata-desktop publishes numeric versions and numbered betas. Stable sorts after beta.
function parts(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(version);
  if (!match) return null;
  const numbers = match.slice(1).map(v => v === undefined ? Infinity : Number(v));
  return numbers.every((n,i) => Number.isSafeInteger(n) || (i === 3 && match[4] === undefined)) ? numbers : null;
}
function newer(a, b) {
  const index = a.findIndex((value, i) => value !== b[i]);
  return index !== -1 && a[index] > b[index];
}

async function checkUpdates({ version, autoLocal, platform = process.platform, arch = process.arch, request = fetch }) {
  const current = parts(version);
  const system = { win32:"Windows", linux:"Linux", darwin:"macOS" }[platform];
  const ext = { win32:"exe", linux:"AppImage", darwin:"dmg" }[platform];
  if (!current || !system || !["arm64","x64"].includes(arch)) throw Error("Unsupported build");
  const response = await request("https://api.github.com/repos/" + repo + "/releases?per_page=100", {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "pata-desktop/" + version },
    signal: AbortSignal.timeout(12000), redirect: "error",
  });
  if (!response.ok) throw Error("GitHub " + response.status);
  const releases = await response.json();
  const prefix = autoLocal ? "pata-local-" : "pata-";
  let best;
  for (const release of releases) {
    if (release.draft || typeof release.tag_name !== "string") continue;
    const tag = release.tag_name;
    const next = tag.startsWith(prefix) ? tag.slice(prefix.length)
      : tag.startsWith("v") ? tag.slice(1) : "";
    const numbers = parts(next);
    if (!numbers || (current[3] === Infinity && (release.prerelease || numbers[3] !== Infinity))) continue;
    const name = (autoLocal && !tag.startsWith("v") ? "Pata-Local-" : "Pata-") + next + "-" + system + "-" + arch + "." + ext;
    const asset = release.assets?.find(asset => asset.state === "uploaded" && asset.name === name);
    if (!asset) continue;
    const manualOnly = !tag.startsWith("v") || numbers[3] !== Infinity;
    if (!best || newer(numbers, best.numbers) ||
        (best.manualOnly && !manualOnly && !newer(best.numbers, numbers))) {
      best = { numbers, manualOnly, digest: asset.digest, size: asset.size, version: next, name, url: releasesUrl + "/tag/" + tag };
    }
  }
  if (!best) throw Error("No matching releases");
  return newer(best.numbers, current) ? best : null;
}
module.exports = { checkUpdates, releasesUrl };
