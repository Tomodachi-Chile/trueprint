import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { detectInitialLang, saveLang, TRANSLATIONS, type Lang } from "./i18n";
import { syncAllCustomSelects, upgradeAllSelects } from "./custom-select";
import {
  checkForUpdates,
  GITHUB_REPO_URL,
  isMicrosoftStoreBuild,
  PRIVACY_URL,
  type UpdateHandle,
} from "./updater";
import type {
  IccProfileInfo,
  ImageInfoDto,
  PreviewRequest,
  PrinterCapabilities,
  PrinterInfo,
  PrintJobSettings,
  PrintResult,
  RenderingIntentOption,
} from "./types";

// State
let currentLang: Lang = detectInitialLang();
let currentImage: ImageInfoDto | null = null;
let currentCaps: PrinterCapabilities | null = null;
let iccProfiles: IccProfileInfo[] = [];
let previewRequestSeq = 0;
let availableUpdate: UpdateHandle | null = null;
let pendingIncomingPath: string | null = null;

function t(key: string): string {
  return TRANSLATIONS[currentLang][key] ?? TRANSLATIONS.es[key] ?? key;
}

// DOM Elements
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const dropZone = $<HTMLElement>("drop-zone");
const emptyState = $<HTMLDivElement>("empty-state");
const paperWrapper = $<HTMLDivElement>("paper-wrapper");
const paperSheet = $<HTMLDivElement>("paper-sheet");
const printableBox = $<HTMLDivElement>("printable-box");
const marginGuide = $<HTMLDivElement>("margin-guide");
const previewImg = $<HTMLImageElement>("preview-img");
const paperMeta = $<HTMLDivElement>("paper-meta");
const embeddedIccBadge = $<HTMLSpanElement>("embedded-icc-badge");
const fileDims = $<HTMLDivElement>("file-dims");
const pdfPager = $<HTMLDivElement>("pdf-pager");
const btnPagePrev = $<HTMLButtonElement>("btn-page-prev");
const btnPageNext = $<HTMLButtonElement>("btn-page-next");
const pdfPageIndicator = $<HTMLSpanElement>("pdf-page-indicator");

const btnOpenImage = $<HTMLButtonElement>("btn-open-image");
const btnClearImage = $<HTMLButtonElement>("btn-clear-image");
const btnOpenEmpty = $<HTMLButtonElement>("btn-open-empty");
const btnLangEs = $<HTMLButtonElement>("btn-lang-es");
const btnLangEn = $<HTMLButtonElement>("btn-lang-en");
const btnAbout = $<HTMLButtonElement>("btn-about");
const aboutModal = $<HTMLDivElement>("about-modal");
const btnCloseAbout = $<HTMLButtonElement>("btn-close-about");
const btnLinkTomodachi = $<HTMLButtonElement>("btn-link-tomodachi");
const btnLinkPrivacy = $<HTMLButtonElement>("btn-link-privacy");
const btnLinkGithub = $<HTMLButtonElement>("btn-link-github");
const btnCheckUpdates = $<HTMLButtonElement>("btn-check-updates");
const aboutUpdateMsg = $<HTMLDivElement>("about-update-msg");
const btnUpdatePill = $<HTMLButtonElement>("btn-update-pill");
const updatePillText = $<HTMLSpanElement>("update-pill-text");
const updateModal = $<HTMLDivElement>("update-modal");
const updateVersionBadge = $<HTMLDivElement>("update-version-badge");
const updateNotesBody = $<HTMLDivElement>("update-notes-body");
const updateProgressWrap = $<HTMLDivElement>("update-progress-wrap");
const updateProgressFill = $<HTMLDivElement>("update-progress-fill");
const updateProgressText = $<HTMLDivElement>("update-progress-text");
const btnUpdateLater = $<HTMLButtonElement>("btn-update-later");
const btnUpdateGithub = $<HTMLButtonElement>("btn-update-github");
const btnUpdateDownload = $<HTMLButtonElement>("btn-update-download");
const confirmPrintModal = $<HTMLDivElement>("confirm-print-modal");
const cfPrinter = $<HTMLElement>("cf-printer");
const cfCopies = $<HTMLElement>("cf-copies");
const cfPaper = $<HTMLElement>("cf-paper");
const cfBorders = $<HTMLElement>("cf-borders");
const cfQuality = $<HTMLElement>("cf-quality");
const cfIcc = $<HTMLElement>("cf-icc");
const cfBorderlessHint = $<HTMLDivElement>("cf-borderless-hint");
const btnConfirmCancel = $<HTMLButtonElement>("btn-confirm-cancel");
const btnConfirmGo = $<HTMLButtonElement>("btn-confirm-go");
const incomingFileModal = $<HTMLDivElement>("incoming-file-modal");
const incomingFileName = $<HTMLElement>("incoming-file-name");
const btnIncomingCancel = $<HTMLButtonElement>("btn-incoming-cancel");
const btnIncomingNewWin = $<HTMLButtonElement>("btn-incoming-new-win");
const btnIncomingReplace = $<HTMLButtonElement>("btn-incoming-replace");
const btnRefreshPrinters = $<HTMLButtonElement>("btn-refresh-printers");
const btnDriverProps = $<HTMLButtonElement>("btn-driver-props");
const btnLoadIcc = $<HTMLButtonElement>("btn-load-icc");
const btnPrint = $<HTMLButtonElement>("btn-print");

const selPrinter = $<HTMLSelectElement>("sel-printer");
const inpCopies = $<HTMLInputElement>("inp-copies");
const btnCopiesDec = $<HTMLButtonElement>("btn-copies-dec");
const btnCopiesInc = $<HTMLButtonElement>("btn-copies-inc");
const selColorMode = $<HTMLSelectElement>("sel-color-mode");
const selQuality = $<HTMLSelectElement>("sel-quality");
const selPaperSize = $<HTMLSelectElement>("sel-paper-size");
const selMediaType = $<HTMLSelectElement>("sel-media-type");
const binField = $<HTMLLabelElement>("bin-field");
const selPaperBin = $<HTMLSelectElement>("sel-paper-bin");
const duplexField = $<HTMLLabelElement>("duplex-field");
const selDuplex = $<HTMLSelectElement>("sel-duplex");
const selOrientation = $<HTMLSelectElement>("sel-orientation");
const selScaleMode = $<HTMLSelectElement>("sel-scale-mode");
const chkBorderless = $<HTMLInputElement>("chk-borderless");
const inpMargin = $<HTMLInputElement>("inp-margin");
const marginValLabel = $<HTMLSpanElement>("margin-val-label");
const marginField = $<HTMLLabelElement>("margin-field");

const selColorMgmt = $<HTMLSelectElement>("sel-color-mgmt");
const targetIccField = $<HTMLLabelElement>("target-icc-field");
const selSourceProfile = $<HTMLSelectElement>("sel-source-profile");
const selTargetIcc = $<HTMLSelectElement>("sel-target-icc");
const selIntent = $<HTMLSelectElement>("sel-intent");
const chkBpc = $<HTMLInputElement>("chk-bpc");

const chkSoftProof = $<HTMLInputElement>("chk-soft-proof");
const softProofChip = $<HTMLLabelElement>("soft-proof-chip");
const chkGamutWarning = $<HTMLInputElement>("chk-gamut-warning");
const gamutChip = $<HTMLLabelElement>("gamut-chip");
const chkContextMenu = $<HTMLInputElement>("chk-context-menu");
const statusBanner = $<HTMLDivElement>("status-banner");

function applyLanguage(lang: Lang, persist = false) {
  currentLang = lang;
  if (persist) saveLang(lang);
  document.documentElement.lang = lang;
  document.title = t("pageTitle");

  btnLangEs.classList.toggle("active", lang === "es");
  btnLangEn.classList.toggle("active", lang === "en");
  softProofChip.title = t("softProofTip");
  gamutChip.title = t("gamutWarningTip");

  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (key) {
      el.textContent = t(key);
    }
  });

  if (currentImage) {
    if (currentImage.hasEmbeddedIcc || currentImage.embeddedIccName) {
      embeddedIccBadge.textContent = currentImage.hasEmbeddedIcc
        ? `ICC: ${currentImage.embeddedIccName ?? "Embedded"}`
        : currentImage.embeddedIccName ?? t("noEmbeddedIcc");
    } else {
      embeddedIccBadge.textContent = t("noEmbeddedIcc");
    }
    if (currentImage.pageCount > 1) {
      pdfPageIndicator.textContent = `${t("pageLabel")} ${currentImage.currentPage} / ${currentImage.pageCount}`;
    }
    updatePaperLayoutPreview();
  }
  if (iccProfiles.length > 0 && selTargetIcc.options.length > 0) {
    selTargetIcc.options[0].textContent = t("srgbDefaultIcc");
  }
  if (selMediaType.options.length > 0) {
    selMediaType.options[0].textContent = t("driverDefaultMedia");
  }
  if (selPaperBin.options.length > 0) {
    selPaperBin.options[0].textContent = t("autoBin");
  }
  if (availableUpdate) {
    updatePillText.textContent = `${t("updateAvailablePill")} v${availableUpdate.latestVersion}`;
  }
  syncAllCustomSelects();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatInlineMarkdown(line: string): string {
  return escapeHtml(line)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function renderReleaseNotesHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      const title = line.replace(/^#{1,3}\s+/, "");
      out.push(`<h4>${formatInlineMarkdown(title)}</h4>`);
    } else if (/^[-*•]\s+/.test(line)) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      const item = line.replace(/^[-*•]\s+/, "");
      out.push(`<li>${formatInlineMarkdown(item)}</li>`);
    } else {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<p>${formatInlineMarkdown(line)}</p>`);
    }
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

function openUpdateModal(info: UpdateHandle) {
  updateVersionBadge.textContent = `v${info.currentVersion} → v${info.latestVersion}`;
  updateNotesBody.innerHTML = renderReleaseNotesHtml(info.notes || t("updateNoNotes"));
  updateProgressWrap.classList.add("hidden");
  updateProgressFill.style.width = "0%";
  btnUpdateDownload.disabled = false;
  btnUpdateLater.disabled = false;
  updateModal.classList.remove("hidden");
}

async function runUpdateCheck(manual: boolean) {
  if (manual) {
    aboutUpdateMsg.textContent = t("updateChecking");
    aboutUpdateMsg.classList.remove("hidden");
  }
  try {
    const info = await checkForUpdates();
    if (info) {
      availableUpdate = info;
      updatePillText.textContent = `${t("updateAvailablePill")} v${info.latestVersion}`;
      btnUpdatePill.classList.remove("hidden");
      if (manual) {
        aboutModal.classList.add("hidden");
        aboutUpdateMsg.classList.add("hidden");
        openUpdateModal(info);
      }
    } else if (manual) {
      aboutUpdateMsg.textContent = t("updateUpToDate");
      aboutUpdateMsg.classList.remove("hidden");
    }
  } catch {
    if (manual) {
      aboutUpdateMsg.textContent = t("updateError");
      aboutUpdateMsg.classList.remove("hidden");
    }
  }
}

function showStatus(msg: string, kind: "info" | "success" | "error") {
  statusBanner.textContent = msg;
  statusBanner.className = `status-banner ${kind}`;
}

function clearStatus() {
  statusBanner.className = "status-banner hidden";
}

function getSelectedPaperDimensionsMm(): { w: number; h: number; label: string } {
  const selectedId = Number(selPaperSize.value);
  const found = currentCaps?.paperSizes.find((p) => p.id === selectedId);
  let w = found?.widthMm ?? currentCaps?.physicalWidthMm ?? 210;
  let h = found?.heightMm ?? currentCaps?.physicalHeightMm ?? 297;
  const label = found?.name ?? "A4";

  const orient = selOrientation.value;
  const wantLandscape =
    orient === "landscape" ||
    (orient === "auto" && currentImage !== null && currentImage.width > currentImage.height);

  if (wantLandscape && w < h) {
    [w, h] = [h, w];
  } else if (!wantLandscape && w > h) {
    [w, h] = [h, w];
  }

  return { w, h, label };
}

function updatePaperLayoutPreview() {
  if (!currentImage) return;

  const { w: paperW, h: paperH, label } = getSelectedPaperDimensionsMm();
  const viewport = document.querySelector(".canvas-viewport") as HTMLElement;
  const maxW = Math.max(240, viewport.clientWidth - 64);
  const maxH = Math.max(240, viewport.clientHeight - 86);

  const scale = Math.min(maxW / paperW, maxH / paperH);
  const sheetW = Math.round(paperW * scale);
  const sheetH = Math.round(paperH * scale);

  paperSheet.style.width = `${sheetW}px`;
  paperSheet.style.height = `${sheetH}px`;

  const borderless = chkBorderless.checked;
  const marginMm = borderless ? 0 : Number(inpMargin.value);
  const marginPx = Math.round(marginMm * scale);

  const boxW = Math.max(10, sheetW - marginPx * 2);
  const boxH = Math.max(10, sheetH - marginPx * 2);

  printableBox.style.left = `${marginPx}px`;
  printableBox.style.top = `${marginPx}px`;
  printableBox.style.width = `${boxW}px`;
  printableBox.style.height = `${boxH}px`;

  if (borderless || marginPx === 0) {
    marginGuide.classList.add("hidden");
  } else {
    marginGuide.classList.remove("hidden");
    marginGuide.style.left = `${marginPx}px`;
    marginGuide.style.top = `${marginPx}px`;
    marginGuide.style.width = `${boxW}px`;
    marginGuide.style.height = `${boxH}px`;
  }

  // Image sizing inside printableBox
  const scaleMode = selScaleMode.value;
  if (scaleMode === "fill") {
    previewImg.style.width = "100%";
    previewImg.style.height = "100%";
    previewImg.style.objectFit = "cover";
  } else if (scaleMode === "actual") {
    const imgPhysWmm = (currentImage.width / 300) * 25.4;
    const imgPhysHmm = (currentImage.height / 300) * 25.4;
    const targetW = Math.min(boxW, Math.round(imgPhysWmm * scale));
    const targetH = Math.min(boxH, Math.round(imgPhysHmm * scale));
    previewImg.style.width = `${targetW}px`;
    previewImg.style.height = `${targetH}px`;
    previewImg.style.objectFit = "contain";
  } else {
    previewImg.style.width = "100%";
    previewImg.style.height = "100%";
    previewImg.style.objectFit = "contain";
  }

  const modeTag = borderless ? t("borderlessTag") : `${t("marginTag")} ${marginMm} mm`;
  paperMeta.textContent = `${label} · ${Math.round(paperW)} × ${Math.round(paperH)} mm · ${modeTag}`;
}

async function refreshColorPreview() {
  if (!currentImage) return;
  const seq = ++previewRequestSeq;

  const isPaperIccMode = selColorMgmt.value === "paper-icc";
  const targetIcc = isPaperIccMode ? (selTargetIcc.value || null) : null;
  const req: PreviewRequest = {
    sourceProfileOverride: selSourceProfile.value,
    targetIccPath: targetIcc,
    renderingIntent: selIntent.value as RenderingIntentOption,
    blackPointCompensation: chkBpc.checked,
    softProof: chkSoftProof.checked && isPaperIccMode,
    gamutWarning: chkGamutWarning.checked && chkSoftProof.checked && isPaperIccMode,
    grayscale: selColorMode.value === "grayscale",
  };

  try {
    const dataUrl = await invoke<string>("render_preview", { req });
    if (seq === previewRequestSeq) {
      previewImg.src = dataUrl;
      updatePaperLayoutPreview();
    }
  } catch (err) {
    showStatus(String(err), "error");
  }
}

async function loadImagePath(path: string, page?: number) {
  clearStatus();
  try {
    const info = await invoke<ImageInfoDto>("load_image", { path, page: page ?? null });
    currentImage = info;

    emptyState.classList.add("hidden");
    paperWrapper.classList.remove("hidden");
    btnClearImage.classList.remove("hidden");
    btnPrint.disabled = selPrinter.options.length === 0;

    if (info.hasEmbeddedIcc) {
      embeddedIccBadge.textContent = `ICC: ${info.embeddedIccName ?? "Embedded"}`;
      embeddedIccBadge.classList.add("has-icc");
    } else if (info.embeddedIccName) {
      embeddedIccBadge.textContent = info.embeddedIccName;
      embeddedIccBadge.classList.add("has-icc");
    } else {
      embeddedIccBadge.textContent = t("noEmbeddedIcc");
      embeddedIccBadge.classList.remove("has-icc");
    }

    if (info.pageCount > 1) {
      pdfPager.classList.remove("hidden");
      pdfPageIndicator.textContent = `${t("pageLabel")} ${info.currentPage} / ${info.pageCount}`;
      btnPagePrev.disabled = info.currentPage <= 1;
      btnPageNext.disabled = info.currentPage >= info.pageCount;
    } else {
      pdfPager.classList.add("hidden");
    }

    const cmW = ((info.width / 300) * 2.54).toFixed(1);
    const cmH = ((info.height / 300) * 2.54).toFixed(1);
    fileDims.textContent = `${info.fileName} · ${info.width}×${info.height} px (${cmW}×${cmH} cm @ 300 DPI)`;

    await refreshColorPreview();
  } catch (err) {
    showStatus(`No se pudo cargar el archivo: ${err}`, "error");
  }
}

async function clearCurrentImage() {
  await invoke("clear_image").catch(() => {});
  currentImage = null;
  previewImg.removeAttribute("src");
  paperWrapper.classList.add("hidden");
  pdfPager.classList.add("hidden");
  emptyState.classList.remove("hidden");
  btnClearImage.classList.add("hidden");
  btnPrint.disabled = true;
  embeddedIccBadge.textContent = t("noImage");
  embeddedIccBadge.classList.remove("has-icc");
  fileDims.textContent = "";
  clearStatus();
}

function populateIccSelect(profiles: IccProfileInfo[], keepValue?: string) {
  iccProfiles = profiles;
  selTargetIcc.innerHTML = "";

  const defaultOpt = document.createElement("option");
  defaultOpt.value = "";
  defaultOpt.textContent = t("srgbDefaultIcc");
  selTargetIcc.appendChild(defaultOpt);

  for (const p of profiles) {
    const opt = document.createElement("option");
    opt.value = p.path;
    const prefix = p.printerAssociated ? "★ " : "";
    opt.textContent = `${prefix}${p.name} [${p.colorSpace}]`;
    selTargetIcc.appendChild(opt);
  }

  if (keepValue && profiles.some((p) => p.path === keepValue)) {
    selTargetIcc.value = keepValue;
  } else {
    // Auto-select first printer-associated RGB profile if available
    const assocRgb = profiles.find((p) => p.printerAssociated && p.colorSpace === "RGB");
    if (assocRgb) {
      selTargetIcc.value = assocRgb.path;
    }
  }
}

async function loadPrinterCapabilities(printerName: string) {
  try {
    const caps = await invoke<PrinterCapabilities>("get_printer_capabilities", { printerName });
    currentCaps = caps;

    // Paper sizes
    selPaperSize.innerHTML = "";
    if (caps.paperSizes.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Tamaño por defecto del driver";
      selPaperSize.appendChild(opt);
    } else {
      for (const ps of caps.paperSizes) {
        const opt = document.createElement("option");
        opt.value = String(ps.id);
        const hasMmAlready = /\bmm\b/i.test(ps.name);
        opt.textContent = hasMmAlready
          ? ps.name
          : `${ps.name} (${Math.round(ps.widthMm)}×${Math.round(ps.heightMm)} mm)`;
        selPaperSize.appendChild(opt);
      }
      // Prefer A4 or Letter if present
      const preferred =
        caps.paperSizes.find((p) => p.id === 9 || p.name.toUpperCase().includes("A4")) ??
        caps.paperSizes.find((p) => p.id === 1 || p.name.toUpperCase().includes("LETTER"));
      if (preferred) {
        selPaperSize.value = String(preferred.id);
      }
    }

    // Media types
    selMediaType.innerHTML = "";
    const autoMedia = document.createElement("option");
    autoMedia.value = "";
    autoMedia.textContent = "Según preferencias del driver";
    selMediaType.appendChild(autoMedia);

    for (const mt of caps.mediaTypes) {
      const opt = document.createElement("option");
      opt.value = String(mt.id);
      opt.textContent = mt.name;
      selMediaType.appendChild(opt);
    }

    // Paper bins / trays
    selPaperBin.innerHTML = "";
    const autoBin = document.createElement("option");
    autoBin.value = "";
    autoBin.textContent = "Automática (driver)";
    selPaperBin.appendChild(autoBin);
    if (caps.paperBins.length > 0) {
      binField.classList.remove("hidden");
      for (const bin of caps.paperBins) {
        const opt = document.createElement("option");
        opt.value = String(bin.id);
        opt.textContent = bin.name;
        selPaperBin.appendChild(opt);
      }
    } else {
      binField.classList.add("hidden");
    }

    // Duplex support
    duplexField.classList.toggle("hidden", !caps.supportsDuplex);
    if (!caps.supportsDuplex) {
      selDuplex.value = "simplex";
    }

    // Quality presets + exact printer DPIs (default: High for art/illustrations)
    const prevQuality = selQuality.value || "high";
    selQuality.innerHTML = "";
    const presets: Array<[string, string]> = [
      ["high", t("qualityHigh")],
      ["medium", t("qualityMedium")],
      ["draft", t("qualityDraft")],
    ];
    for (const [val, label] of presets) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      selQuality.appendChild(opt);
    }
    for (const dpi of caps.resolutionsDpi) {
      const opt = document.createElement("option");
      opt.value = String(dpi);
      opt.textContent = `${dpi} DPI (nativo)`;
      selQuality.appendChild(opt);
    }
    selQuality.value = Array.from(selQuality.options).some((o) => o.value === prevQuality)
      ? prevQuality
      : "high";

    // Default margin
    const defMargin = Math.min(30, Math.max(0, Math.round(caps.defaultMarginMm)));
    inpMargin.value = String(defMargin);
    marginValLabel.textContent = `${defMargin} mm`;

    // ICC profiles associated with this printer
    const profiles = await invoke<IccProfileInfo[]>("list_icc_profiles", {
      associatedPaths: caps.associatedIccProfiles,
    });
    populateIccSelect(profiles);

    updatePaperLayoutPreview();
    if (currentImage) {
      await refreshColorPreview();
    }
  } catch (err) {
    showStatus(`Error leyendo capacidades de la impresora: ${err}`, "error");
  }
}

async function loadPrinters() {
  try {
    const printers = await invoke<PrinterInfo[]>("list_printers");
    selPrinter.innerHTML = "";

    if (printers.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No se detectaron impresoras";
      selPrinter.appendChild(opt);
      btnPrint.disabled = true;
      return;
    }

    for (const pr of printers) {
      const opt = document.createElement("option");
      opt.value = pr.name;
      opt.textContent = pr.isDefault ? `${pr.name} (Predeterminada)` : pr.name;
      selPrinter.appendChild(opt);
    }

    btnPrint.disabled = !currentImage;
    await loadPrinterCapabilities(printers[0].name);
  } catch (err) {
    showStatus(`Error al listar impresoras: ${err}`, "error");
  }
}

async function pickImageFile() {
  const selected = await open({
    multiple: false,
    filters: [
      {
        name: "Imágenes, SVG, PDF y PSD",
        extensions: ["png", "jpg", "jpeg", "tif", "tiff", "webp", "bmp", "svg", "pdf", "psd"],
      },
    ],
  });
  if (typeof selected === "string") {
    await loadImagePath(selected);
  }
}

async function pickCustomIccFile() {
  const selected = await open({
    multiple: false,
    filters: [{ name: "Perfiles de color ICC / ICM", extensions: ["icc", "icm"] }],
  });
  if (typeof selected === "string") {
    try {
      const info = await invoke<IccProfileInfo>("inspect_custom_icc", { path: selected });
      const updated = [info, ...iccProfiles.filter((p) => p.path !== info.path)];
      populateIccSelect(updated, info.path);
      showStatus(`Perfil cargado: ${info.name} [${info.colorSpace}]`, "info");
      await refreshColorPreview();
    } catch (err) {
      showStatus(String(err), "error");
    }
  }
}

function selectedOptionText(sel: HTMLSelectElement): string {
  return sel.options[sel.selectedIndex]?.textContent?.trim() ?? "";
}

function openConfirmPrintModal() {
  if (!currentImage || !selPrinter.value) return;

  const copies = Math.max(1, Math.min(99, Number(inpCopies.value) || 1));
  const paperText = `${selectedOptionText(selPaperSize)} · ${selectedOptionText(selMediaType)}`;
  const borderText = chkBorderless.checked
    ? `${t("borderlessTag")} · ${selectedOptionText(selScaleMode)}`
    : `${t("marginTag")} ${inpMargin.value} mm · ${selectedOptionText(selScaleMode)}`;
  const qualityText = `${selectedOptionText(selQuality)} · ${selectedOptionText(selColorMode)}`;
  const isPaperIccMode = selColorMgmt.value === "paper-icc";
  const iccText = isPaperIccMode
    ? `${selectedOptionText(selTargetIcc)} (${selectedOptionText(selIntent).split(" ")[0]})`
    : t("confirmIccDriver");

  cfPrinter.textContent = selPrinter.value;
  cfCopies.textContent = String(copies);
  cfPaper.textContent = paperText;
  cfBorders.textContent = borderText;
  cfQuality.textContent = qualityText;
  cfIcc.textContent = iccText;
  cfBorderlessHint.classList.toggle("hidden", !chkBorderless.checked);

  confirmPrintModal.classList.remove("hidden");
}

async function handlePrint() {
  if (!currentImage || !selPrinter.value) return;
  confirmPrintModal.classList.add("hidden");

  btnPrint.disabled = true;
  btnPrint.textContent = t("printingBtn");
  showStatus(t("printingStatus"), "info");

  const isPaperIccMode = selColorMgmt.value === "paper-icc";
  const settings: PrintJobSettings = {
    printerName: selPrinter.value,
    paperSizeId: selPaperSize.value ? Number(selPaperSize.value) : null,
    mediaTypeId: selMediaType.value ? Number(selMediaType.value) : null,
    paperBinId: selPaperBin.value ? Number(selPaperBin.value) : null,
    printQuality: selQuality.value || "high",
    colorMode: selColorMode.value as "color" | "grayscale",
    duplex: selDuplex.value as "simplex" | "vertical" | "horizontal",
    orientation: selOrientation.value as "auto" | "portrait" | "landscape",
    borderless: chkBorderless.checked,
    marginMm: chkBorderless.checked ? 0 : Number(inpMargin.value),
    scaleMode: selScaleMode.value as "fit" | "fill" | "actual",
    copies: Math.max(1, Math.min(99, Number(inpCopies.value) || 1)),
    colorManagedByApp: true,
    disableDriverColorMgmt: isPaperIccMode && Boolean(selTargetIcc.value),
    sourceProfileOverride: selSourceProfile.value,
    targetIccPath: isPaperIccMode ? (selTargetIcc.value || null) : null,
    renderingIntent: selIntent.value as RenderingIntentOption,
    blackPointCompensation: chkBpc.checked,
  };

  try {
    const res = await invoke<PrintResult>("print_current_image", { settings });
    showStatus(res.message, "success");
  } catch (err) {
    showStatus(`Error al imprimir: ${err}`, "error");
  } finally {
    btnPrint.disabled = false;
    btnPrint.textContent = t("printBtn");
  }
}

function bindEvents() {
  btnOpenImage.addEventListener("click", pickImageFile);
  btnClearImage.addEventListener("click", clearCurrentImage);
  btnOpenEmpty.addEventListener("click", pickImageFile);
  btnPagePrev.addEventListener("click", () => {
    if (currentImage && currentImage.currentPage > 1) {
      loadImagePath(currentImage.path, currentImage.currentPage - 1);
    }
  });
  btnPageNext.addEventListener("click", () => {
    if (currentImage && currentImage.currentPage < currentImage.pageCount) {
      loadImagePath(currentImage.path, currentImage.currentPage + 1);
    }
  });
  btnLangEs.addEventListener("click", () => applyLanguage("es", true));
  btnLangEn.addEventListener("click", () => applyLanguage("en", true));
  btnAbout.addEventListener("click", () => aboutModal.classList.remove("hidden"));
  btnCloseAbout.addEventListener("click", () => aboutModal.classList.add("hidden"));
  aboutModal.addEventListener("click", (e) => {
    if (e.target === aboutModal) aboutModal.classList.add("hidden");
  });
  btnLinkTomodachi.addEventListener("click", () =>
    invoke("open_external_url", { url: "https://www.tomodachi.cl" })
  );
  btnLinkPrivacy.addEventListener("click", () =>
    invoke("open_external_url", { url: PRIVACY_URL })
  );
  btnLinkGithub.addEventListener("click", () =>
    invoke("open_external_url", { url: GITHUB_REPO_URL })
  );
  btnCheckUpdates.addEventListener("click", () => runUpdateCheck(true));
  btnUpdatePill.addEventListener("click", () => {
    if (availableUpdate) openUpdateModal(availableUpdate);
  });
  btnUpdateLater.addEventListener("click", () => updateModal.classList.add("hidden"));
  updateModal.addEventListener("click", (e) => {
    if (e.target === updateModal) updateModal.classList.add("hidden");
  });
  btnUpdateGithub.addEventListener("click", () => {
    if (availableUpdate) invoke("open_external_url", { url: availableUpdate.releaseUrl });
  });
  btnUpdateDownload.addEventListener("click", async () => {
    if (!availableUpdate) return;
    btnUpdateDownload.disabled = true;
    btnUpdateLater.disabled = true;
    updateProgressWrap.classList.remove("hidden");
    updateProgressText.textContent = `${t("updateDownloading")} 0%`;
    try {
      await availableUpdate.installAndRestart((pct, phase) => {
        updateProgressFill.style.width = `${pct}%`;
        updateProgressText.textContent =
          phase === "installing" ? t("updateInstalling") : `${t("updateDownloading")} ${pct}%`;
      });
    } catch (err) {
      updateProgressText.textContent = `${t("updateError")} (${err})`;
      btnUpdateDownload.disabled = false;
      btnUpdateLater.disabled = false;
    }
  });
  btnRefreshPrinters.addEventListener("click", loadPrinters);
  btnLoadIcc.addEventListener("click", pickCustomIccFile);
  btnPrint.addEventListener("click", openConfirmPrintModal);
  btnConfirmCancel.addEventListener("click", () => confirmPrintModal.classList.add("hidden"));
  confirmPrintModal.addEventListener("click", (e) => {
    if (e.target === confirmPrintModal) confirmPrintModal.classList.add("hidden");
  });
  btnConfirmGo.addEventListener("click", handlePrint);

  btnIncomingCancel.addEventListener("click", () => {
    pendingIncomingPath = null;
    incomingFileModal.classList.add("hidden");
  });
  incomingFileModal.addEventListener("click", (e) => {
    if (e.target === incomingFileModal) {
      pendingIncomingPath = null;
      incomingFileModal.classList.add("hidden");
    }
  });
  btnIncomingReplace.addEventListener("click", () => {
    const p = pendingIncomingPath;
    pendingIncomingPath = null;
    incomingFileModal.classList.add("hidden");
    if (p) loadImagePath(p);
  });
  btnIncomingNewWin.addEventListener("click", async () => {
    const p = pendingIncomingPath;
    pendingIncomingPath = null;
    incomingFileModal.classList.add("hidden");
    if (p) {
      try {
        await invoke("open_in_new_window", { path: p });
      } catch (err) {
        showStatus(String(err), "error");
      }
    }
  });

  // Listen for right-click "Print with TruePrint" when an instance is already running
  listen<string>("incoming-file", (event) => {
    const newPath = event.payload;
    if (!newPath) return;
    if (!currentImage) {
      loadImagePath(newPath);
    } else {
      pendingIncomingPath = newPath;
      const baseName = newPath.split(/[\\/]/).pop() ?? newPath;
      incomingFileName.textContent = baseName;
      incomingFileModal.classList.remove("hidden");
    }
  });

  btnCopiesDec.addEventListener("click", () => {
    const val = Math.max(1, (Number(inpCopies.value) || 1) - 1);
    inpCopies.value = String(val);
  });
  btnCopiesInc.addEventListener("click", () => {
    const val = Math.min(99, (Number(inpCopies.value) || 1) + 1);
    inpCopies.value = String(val);
  });
  selColorMode.addEventListener("change", refreshColorPreview);

  selPrinter.addEventListener("change", () => {
    if (selPrinter.value) {
      loadPrinterCapabilities(selPrinter.value);
    }
  });

  btnDriverProps.addEventListener("click", async () => {
    if (!selPrinter.value) return;
    try {
      const saved = await invoke<boolean>("open_driver_properties", {
        printerName: selPrinter.value,
      });
      if (saved) {
        showStatus("Preferencias nativas del driver guardadas para esta impresión.", "info");
      }
    } catch (err) {
      showStatus(String(err), "error");
    }
  });

  selPaperSize.addEventListener("change", updatePaperLayoutPreview);
  selOrientation.addEventListener("change", updatePaperLayoutPreview);
  selScaleMode.addEventListener("change", updatePaperLayoutPreview);

  chkBorderless.addEventListener("change", () => {
    marginField.classList.toggle("disabled-block", chkBorderless.checked);
    updatePaperLayoutPreview();
  });

  inpMargin.addEventListener("input", () => {
    marginValLabel.textContent = `${inpMargin.value} mm`;
    updatePaperLayoutPreview();
  });

  selColorMgmt.addEventListener("change", () => {
    const isPaperIccMode = selColorMgmt.value === "paper-icc";
    targetIccField.classList.toggle("hidden", !isPaperIccMode);
    refreshColorPreview();
  });

  selSourceProfile.addEventListener("change", refreshColorPreview);
  selTargetIcc.addEventListener("change", refreshColorPreview);
  selIntent.addEventListener("change", refreshColorPreview);
  chkBpc.addEventListener("change", refreshColorPreview);

  chkSoftProof.addEventListener("change", () => {
    softProofChip.classList.toggle("active", chkSoftProof.checked);
    chkGamutWarning.disabled = !chkSoftProof.checked;
    gamutChip.classList.toggle("disabled", !chkSoftProof.checked);
    if (!chkSoftProof.checked) {
      chkGamutWarning.checked = false;
      gamutChip.classList.remove("active");
    }
    refreshColorPreview();
  });
  chkGamutWarning.addEventListener("change", () => {
    gamutChip.classList.toggle("active", chkGamutWarning.checked);
    refreshColorPreview();
  });

  chkContextMenu.addEventListener("change", async () => {
    try {
      const state = await invoke<boolean>("set_context_menu_status", {
        enabled: chkContextMenu.checked,
      });
      chkContextMenu.checked = state;
      showStatus(
        state
          ? 'Agregado "Imprimir con TruePrint" al menú click derecho de Windows.'
          : "Opción removida del menú click derecho.",
        "success"
      );
    } catch (err) {
      showStatus(String(err), "error");
    }
  });

  window.addEventListener("resize", updatePaperLayoutPreview);

  // Tauri v2 official native drag & drop API
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => e.preventDefault());

  getCurrentWebview().onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "enter" || payload.type === "over") {
      dropZone.classList.add("drag-over");
    } else if (payload.type === "leave") {
      dropZone.classList.remove("drag-over");
    } else if (payload.type === "drop") {
      dropZone.classList.remove("drag-over");
      const first = payload.paths?.[0];
      if (first) {
        loadImagePath(first);
      }
    }
  });
}

async function init() {
  upgradeAllSelects();
  bindEvents();
  applyLanguage(currentLang, false);
  gamutChip.classList.add("disabled");

  const [ctxStatus, initialFile] = await Promise.all([
    invoke<boolean>("get_context_menu_status").catch(() => false),
    invoke<string | null>("get_initial_file").catch(() => null),
  ]);
  chkContextMenu.checked = ctxStatus;

  await loadPrinters();

  if (initialFile) {
    await loadImagePath(initialFile);
  }

  // Hide self-updater when running as a Microsoft Store MSIX build
  if (await isMicrosoftStoreBuild()) {
    btnCheckUpdates.classList.add("hidden");
  } else {
    void runUpdateCheck(false);
  }
}

init();
