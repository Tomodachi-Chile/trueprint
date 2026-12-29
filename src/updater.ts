export const APP_VERSION = "0.2.8";
export const GITHUB_REPO = "Tomodachi-Chile/trueprint";
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const PRIVACY_URL = `${GITHUB_REPO_URL}/blob/main/PRIVACY.md`;

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  title: string;
  notes: string;
  downloadUrl: string;
  releaseUrl: string;
  publishedAt: string | null;
}

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubReleaseResponse {
  tag_name: string;
  name?: string;
  body?: string;
  html_url: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

function parseSemver(raw: string): [number, number, number] {
  const cleaned = raw.trim().replace(/^v/i, "").split("-")[0];
  const parts = cleaned.split(".").map((n) => parseInt(n, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const [lMaj, lMin, lPat] = parseSemver(latest);
  const [cMaj, cMin, cPat] = parseSemver(current);
  if (lMaj !== cMaj) return lMaj > cMaj;
  if (lMin !== cMin) return lMin > cMin;
  return lPat > cPat;
}

export async function checkForUpdates(): Promise<UpdateInfo | null> {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });

  if (res.status === 404) {
    // No published releases yet
    return null;
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const data = (await res.json()) as GitHubReleaseResponse;
  const latestVersion = data.tag_name.replace(/^v/i, "");
  if (!isNewerVersion(latestVersion, APP_VERSION)) {
    return null;
  }

  const setupAsset = data.assets?.find(
    (a) => a.name.toLowerCase().endsWith("-setup.exe") || a.name.toLowerCase().endsWith(".exe")
  );

  return {
    currentVersion: APP_VERSION,
    latestVersion,
    title: data.name?.trim() || `TruePrint v${latestVersion}`,
    notes: data.body?.trim() || "",
    downloadUrl: setupAsset?.browser_download_url ?? data.html_url,
    releaseUrl: data.html_url,
    publishedAt: data.published_at ?? null,
  };
}
