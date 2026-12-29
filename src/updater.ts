import { invoke } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export const APP_VERSION = "0.3.3";
export const GITHUB_REPO = "Tomodachi-Chile/trueprint";
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const PRIVACY_URL = `${GITHUB_REPO_URL}/blob/main/PRIVACY.md`;

export interface UpdateHandle {
  currentVersion: string;
  latestVersion: string;
  notes: string;
  releaseUrl: string;
  installAndRestart: (onProgress: (percent: number, phase: "downloading" | "installing") => void) => Promise<void>;
}

export async function isMicrosoftStoreBuild(): Promise<boolean> {
  try {
    return await invoke<boolean>("is_store_package");
  } catch {
    return false;
  }
}

export async function checkForUpdates(): Promise<UpdateHandle | null> {
  // Microsoft Store handles updates automatically for MSIX builds
  if (await isMicrosoftStoreBuild()) {
    return null;
  }

  const update: Update | null = await check();
  if (!update) {
    return null;
  }

  const latestVersion = update.version.replace(/^v/i, "");

  return {
    currentVersion: update.currentVersion || APP_VERSION,
    latestVersion,
    notes: update.body?.trim() || "",
    releaseUrl: `${GITHUB_REPO_URL}/releases/tag/v${latestVersion}`,
    installAndRestart: async (onProgress) => {
      let downloaded = 0;
      let total = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          onProgress(0, "downloading");
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          const pct = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 50;
          onProgress(pct, "downloading");
        } else if (event.event === "Finished") {
          onProgress(100, "installing");
        }
      });
      await relaunch();
    },
  };
}
