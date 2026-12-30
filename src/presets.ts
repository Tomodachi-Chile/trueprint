import type { RenderingIntentOption } from "./types";

const PRESETS_KEY = "trueprint.presets.v1";
const DEFAULT_PRESET_KEY = "trueprint.defaultPresetId.v1";

export interface PrintPreset {
  id: string;
  name: string;
  printerName: string;
  colorMode: "color" | "grayscale";
  printQuality: string;
  paperSizeId: string;
  mediaTypeId: string;
  paperBinId: string;
  duplex: "simplex" | "vertical" | "horizontal";
  orientation: "auto" | "portrait" | "landscape";
  scaleMode: "fit" | "fill" | "actual";
  borderless: boolean;
  marginMm: number;
  colorMgmtMode: "auto" | "paper-icc";
  sourceProfileOverride: string;
  targetIccPath: string;
  renderingIntent: RenderingIntentOption;
  blackPointCompensation: boolean;
}

export function loadPresets(): PrintPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePresets(presets: PrintPreset[]) {
  localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
}

export function getDefaultPresetId(): string | null {
  return localStorage.getItem(DEFAULT_PRESET_KEY);
}

export function setDefaultPresetId(id: string | null) {
  if (id) {
    localStorage.setItem(DEFAULT_PRESET_KEY, id);
  } else {
    localStorage.removeItem(DEFAULT_PRESET_KEY);
  }
}
