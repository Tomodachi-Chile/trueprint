import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { detectInitialLang, saveLang, TRANSLATIONS, type Lang } from "./i18n";
import { syncAllCustomSelects, upgradeAllSelects } from "./custom-select";
import {
  getDefaultPresetId,
  loadPresets,
  savePresets,
  setDefaultPresetId,
  type PrintPreset,
} from "./presets";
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

const MAX_QUEUE_ITEMS = 10;

interface QueueItem {
  id: string;
  info: ImageInfoDto;
  copies: number;
  thumbUrl: string | null;
}

// State
let currentLang: Lang = detectInitialLang();
let queue: QueueItem[] = [];
let activeItemId: string | null = null;
let nextItemSeq = 1;
let currentCaps: PrinterCapabilities | null = null;
let iccProfiles: IccProfileInfo[] = [];
let previewRequestSeq = 0;
let availableUpdate: UpdateHandle | null = null;
let pendingIncomingPath: string | null = null;
let savedPresets: PrintPreset[] = loadPresets();
let defaultPresetId: string | null = getDefaultPresetId();

function t(key: string): string {
  return TRANSLATIONS[currentLang][key] ?? TRANSLATIONS.es[key] ?? key;
}

function getActiveItem(): QueueItem | null {
  if (!activeItemId) return null;
  return queue.find((item) => item.id === activeItemId) ?? null;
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

const queueStrip = $<HTMLDivElement>("queue-strip");
const queueList = $<HTMLDivElement>("queue-list");
const btnQueueAdd = $<HTMLButtonElement>("btn-queue-add");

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
const cfPresetRow = $<HTMLDivElement>("cf-preset-row");
const cfPreset = $<HTMLElement>("cf-preset");
const cfFiles = $<HTMLElement>("cf-files");
const cfCopies = $<HTMLElement>("cf-copies");
const cfPaper = $<HTMLElement>("cf-paper");
const cfBorders = $<HTMLElement>("cf-borders");
const cfQuality = $<HTMLElement>("cf-quality");
const cfIcc = $<HTMLElement>("cf-icc");
const cfBatchList = $<HTMLDivElement>("cf-batch-list");
const cfBorderlessHint = $<HTMLDivElement>("cf-borderless-hint");
const btnConfirmCancel = $<HTMLButtonElement>("btn-confirm-cancel");
const btnConfirmGo = $<HTMLButtonElement>("btn-confirm-go");

const incomingFileModal = $<HTMLDivElement>("incoming-file-modal");
const incomingFileName = $<HTMLElement>("incoming-file-name");
const btnIncomingCancel = $<HTMLButtonElement>("btn-incoming-cancel");
const btnIncomingNewWin = $<HTMLButtonElement>("btn-incoming-new-win");
const btnIncomingReplace = $<HTMLButtonElement>("btn-incoming-replace");
const btnIncomingAdd = $<HTMLButtonElement>("btn-incoming-add");

const selPreset = $<HTMLSelectElement>("sel-preset");
const btnPresetSave = $<HTMLButtonElement>("btn-preset-save");
const btnPresetDefault = $<HTMLButtonElement>("btn-preset-default");
const btnPresetDelete = $<HTMLButtonElement>("btn-preset-delete");
const presetModal = $<HTMLDivElement>("preset-modal");
const inpPresetName = $<HTMLInputElement>("inp-preset-name");
const chkPresetDefault = $<HTMLInputElement>("chk-preset-default");
const btnPresetCancel = $<HTMLButtonElement>("btn-preset-cancel");
const btnPresetConfirm = $<HTMLButtonElement>("btn-preset-confirm");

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
  btnPresetDefault.title = t("presetDefaultTitle");
  btnPresetDelete.title = t("presetDeleteTitle");

  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (key) {
      el.textContent = t(key);
    }
  });

  const active = getActiveItem();
  if (active) {
    updateActiveImageHeader(active);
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
  if (selPreset.options.length > 0) {
    selPreset.options[0].textContent = t("presetNone");
  }
  if (availableUpdate) {
    updatePillText.textContent = `${t("updateAvailablePill")} v${availableUpdate.latestVersion}`;
  }
  renderQueueStrip();
  syncAllCustomSelects();
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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

// ---- Presets ----
function populatePresetSelect(selectedId?: string) {
  const prev = selectedId ?? selPreset.value;
  selPreset.innerHTML = "";
  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = t("presetNone");
  selPreset.appendChild(noneOpt);

  for (const p of savedPresets) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.id === defaultPresetId ? `★ ${p.name}` : p.name;
    selPreset.appendChild(opt);
  }

  if (prev && savedPresets.some((p) => p.id === prev)) {
    selPreset.value = prev;
  } else {
    selPreset.value = "";
  }
  updatePresetActionButtons();
  syncAllCustomSelects();
}

function updatePresetActionButtons() {
  const selId = selPreset.value;
  const hasSelection = Boolean(selId);
  btnPresetDefault.disabled = !hasSelection;
  btnPresetDelete.disabled = !hasSelection;
  const isDef = hasSelection && selId === defaultPresetId;
  btnPresetDefault.textContent = isDef ? "★" : "☆";
  btnPresetDefault.classList.toggle("is-default", isDef);
}

function captureCurrentSettingsAsPreset(name: string, existingId?: string): PrintPreset {
  return {
    id: existingId ?? `preset-${Date.now()}`,
    name: name.trim(),
    printerName: selPrinter.value,
    colorMode: selColorMode.value as "color" | "grayscale",
    printQuality: selQuality.value || "high",
    paperSizeId: selPaperSize.value,
    mediaTypeId: selMediaType.value,
    paperBinId: selPaperBin.value,
    duplex: selDuplex.value as "simplex" | "vertical" | "horizontal",
    orientation: selOrientation.value as "auto" | "portrait" | "landscape",
    scaleMode: selScaleMode.value as "fit" | "fill" | "actual",
    borderless: chkBorderless.checked,
    marginMm: Number(inpMargin.value) || 0,
    colorMgmtMode: selColorMgmt.value as "auto" | "paper-icc",
    sourceProfileOverride: selSourceProfile.value,
    targetIccPath: selTargetIcc.value,
    renderingIntent: selIntent.value as RenderingIntentOption,
    blackPointCompensation: chkBpc.checked,
  };
}

function setSelectIfOptionExists(sel: HTMLSelectElement, val: string) {
  if (Array.from(sel.options).some((o) => o.value === val)) {
    sel.value = val;
  }
}

async function applyPreset(preset: PrintPreset, silent = false) {
  if (preset.printerName && Array.from(selPrinter.options).some((o) => o.value === preset.printerName)) {
    if (selPrinter.value !== preset.printerName) {
      selPrinter.value = preset.printerName;
      await loadPrinterCapabilities(preset.printerName);
    }
  }

  setSelectIfOptionExists(selColorMode, preset.colorMode);
  setSelectIfOptionExists(selQuality, preset.printQuality);
  setSelectIfOptionExists(selPaperSize, preset.paperSizeId);
  setSelectIfOptionExists(selMediaType, preset.mediaTypeId);
  setSelectIfOptionExists(selPaperBin, preset.paperBinId);
  setSelectIfOptionExists(selDuplex, preset.duplex);
  setSelectIfOptionExists(selOrientation, preset.orientation);
  setSelectIfOptionExists(selScaleMode, preset.scaleMode);

  chkBorderless.checked = preset.borderless;
  marginField.classList.toggle("disabled-block", preset.borderless);
  inpMargin.value = String(preset.marginMm);
  marginValLabel.textContent = `${preset.marginMm} mm`;

  setSelectIfOptionExists(selColorMgmt, preset.colorMgmtMode);
  const isPaperIcc = selColorMgmt.value === "paper-icc";
  targetIccField.classList.toggle("hidden", !isPaperIcc);
  setSelectIfOptionExists(selSourceProfile, preset.sourceProfileOverride);
  setSelectIfOptionExists(selTargetIcc, preset.targetIccPath);
  setSelectIfOptionExists(selIntent, preset.renderingIntent);
  chkBpc.checked = preset.blackPointCompensation;

  syncAllCustomSelects();
  updatePaperLayoutPreview();
  if (getActiveItem()) {
    await refreshColorPreview();
  }
  if (!silent) {
    showStatus(`${t("presetAppliedMsg")} ${preset.name}`, "info");
  }
}

// ---- Multi-image queue ----
function updateActiveImageHeader(item: QueueItem) {
  const { info } = item;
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
  inpCopies.value = String(item.copies);
}

function updatePrintButtonLabel() {
  btnPrint.textContent = t("printBtn");
  btnPrint.disabled = queue.length === 0 || selPrinter.options.length === 0 || !selPrinter.value;
}

function renderQueueStrip() {
  if (queue.length === 0) {
    queueStrip.classList.add("hidden");
    return;
  }
  queueStrip.classList.remove("hidden");
  queueList.innerHTML = "";

  for (const item of queue) {
    const card = document.createElement("div");
    card.className = item.id === activeItemId ? "queue-item active" : "queue-item";

    const thumb = document.createElement("img");
    thumb.className = "queue-thumb";
    thumb.alt = item.info.fileName;
    if (item.thumbUrl) thumb.src = item.thumbUrl;

    const infoCol = document.createElement("div");
    infoCol.className = "queue-info";

    const nameEl = document.createElement("div");
    nameEl.className = "queue-name";
    nameEl.textContent = item.info.fileName;
    nameEl.title = item.info.fileName;

    const copiesRow = document.createElement("div");
    copiesRow.className = "queue-copies-row";

    const decBtn = document.createElement("button");
    decBtn.type = "button";
    decBtn.className = "queue-mini-btn";
    decBtn.textContent = "−";
    decBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      item.copies = Math.max(1, item.copies - 1);
      if (item.id === activeItemId) inpCopies.value = String(item.copies);
      renderQueueStrip();
      updatePrintButtonLabel();
    });

    const badge = document.createElement("span");
    badge.className = "queue-copies-badge";
    badge.textContent = `×${item.copies}`;

    const incBtn = document.createElement("button");
    incBtn.type = "button";
    incBtn.className = "queue-mini-btn";
    incBtn.textContent = "+";
    incBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      item.copies = Math.min(99, item.copies + 1);
      if (item.id === activeItemId) inpCopies.value = String(item.copies);
      renderQueueStrip();
      updatePrintButtonLabel();
    });

    copiesRow.appendChild(decBtn);
    copiesRow.appendChild(badge);
    copiesRow.appendChild(incBtn);

    infoCol.appendChild(nameEl);
    infoCol.appendChild(copiesRow);

    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "queue-remove-btn";
    rmBtn.textContent = "✕";
    rmBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void removeQueueItem(item.id);
    });

    card.appendChild(thumb);
    card.appendChild(infoCol);
    card.appendChild(rmBtn);
    card.addEventListener("click", () => {
      if (activeItemId !== item.id) {
        void selectQueueItem(item.id);
      }
    });

    queueList.appendChild(card);
  }

  btnQueueAdd.textContent = `${t("queueAddMore")} (${queue.length}/${MAX_QUEUE_ITEMS})`;
  btnQueueAdd.disabled = queue.length >= MAX_QUEUE_ITEMS;
  updatePrintButtonLabel();
}

async function selectQueueItem(id: string) {
  const item = queue.find((q) => q.id === id);
  if (!item) return;
  activeItemId = id;
  emptyState.classList.add("hidden");
  paperWrapper.classList.remove("hidden");
  btnClearImage.classList.remove("hidden");
  updateActiveImageHeader(item);
  renderQueueStrip();
  await refreshColorPreview();
}

async function removeQueueItem(id: string) {
  await invoke("remove_image", { imageId: id }).catch(() => {});
  const idx = queue.findIndex((q) => q.id === id);
  if (idx !== -1) queue.splice(idx, 1);

  if (queue.length === 0) {
    activeItemId = null;
    previewImg.removeAttribute("src");
    paperWrapper.classList.add("hidden");
    pdfPager.classList.add("hidden");
    emptyState.classList.remove("hidden");
    btnClearImage.classList.add("hidden");
    embeddedIccBadge.textContent = t("noImage");
    embeddedIccBadge.classList.remove("has-icc");
    fileDims.textContent = "";
    renderQueueStrip();
    updatePrintButtonLabel();
    clearStatus();
    return;
  }

  if (activeItemId === id) {
    const nextItem = queue[Math.min(idx, queue.length - 1)];
    await selectQueueItem(nextItem.id);
  } else {
    renderQueueStrip();
  }
}

async function clearAllImages() {
  await invoke("clear_image").catch(() => {});
  queue = [];
  activeItemId = null;
  previewImg.removeAttribute("src");
  paperWrapper.classList.add("hidden");
  pdfPager.classList.add("hidden");
  emptyState.classList.remove("hidden");
  btnClearImage.classList.add("hidden");
  embeddedIccBadge.textContent = t("noImage");
  embeddedIccBadge.classList.remove("has-icc");
  fileDims.textContent = "";
  renderQueueStrip();
  updatePrintButtonLabel();
  clearStatus();
}

async function addImagesToQueue(paths: string[], replaceAll = false) {
  clearStatus();
  if (replaceAll) {
    await invoke("clear_image").catch(() => {});
    queue = [];
    activeItemId = null;
  }

  let lastLoadedId: string | null = null;
  for (const path of paths) {
    if (queue.length >= MAX_QUEUE_ITEMS) {
      showStatus(t("queueMaxReached"), "info");
      break;
    }
    const id = `img-${nextItemSeq++}`;
    try {
      const info = await invoke<ImageInfoDto>("load_image", { imageId: id, path, page: null });
      const item: QueueItem = { id, info, copies: 1, thumbUrl: info.thumbDataUrl || null };
      queue.push(item);
      lastLoadedId = id;
    } catch (err) {
      showStatus(`No se pudo cargar ${path.split(/[\\/]/).pop()}: ${err}`, "error");
    }
  }

  if (lastLoadedId) {
    await selectQueueItem(lastLoadedId);
  }
}

async function changePdfPage(newPage: number) {
  const active = getActiveItem();
  if (!active) return;
  try {
    const info = await invoke<ImageInfoDto>("load_image", {
      imageId: active.id,
      path: active.info.path,
      page: newPage,
    });
    active.info = info;
    if (info.thumbDataUrl) active.thumbUrl = info.thumbDataUrl;
    updateActiveImageHeader(active);
    renderQueueStrip();
    await refreshColorPreview();
  } catch (err) {
    showStatus(String(err), "error");
  }
}

function getSelectedPaperDimensionsMm(): { w: number; h: number; label: string } {
  const selectedId = Number(selPaperSize.value);
  const found = currentCaps?.paperSizes.find((p) => p.id === selectedId);
  let w = found?.widthMm ?? currentCaps?.physicalWidthMm ?? 210;
  let h = found?.heightMm ?? currentCaps?.physicalHeightMm ?? 297;
  const label = found?.name ?? "A4";

  const active = getActiveItem();
  const orient = selOrientation.value;
  const wantLandscape =
    orient === "landscape" ||
    (orient === "auto" && active !== null && active.info.width > active.info.height);

  if (wantLandscape && w < h) {
    [w, h] = [h, w];
  } else if (!wantLandscape && w > h) {
    [w, h] = [h, w];
  }

  return { w, h, label };
}

function updatePaperLayoutPreview() {
  const active = getActiveItem();
  if (!active) return;

  const { w: paperW, h: paperH, label } = getSelectedPaperDimensionsMm();
  const viewport = document.querySelector(".canvas-viewport") as HTMLElement;
  const maxW = Math.max(160, viewport.clientWidth - 48);
  const maxH = Math.max(140, viewport.clientHeight - 58);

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

  const scaleMode = selScaleMode.value;
  if (scaleMode === "fill") {
    previewImg.style.width = "100%";
    previewImg.style.height = "100%";
    previewImg.style.objectFit = "cover";
  } else if (scaleMode === "actual") {
    const imgPhysWmm = (active.info.width / 300) * 25.4;
    const imgPhysHmm = (active.info.height / 300) * 25.4;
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
  const active = getActiveItem();
  if (!active) return;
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
    const dataUrl = await invoke<string>("render_preview", { imageId: active.id, req });
    if (seq === previewRequestSeq) {
      previewImg.src = dataUrl;
      if (!active.thumbUrl) {
        active.thumbUrl = dataUrl;
        renderQueueStrip();
      }
      updatePaperLayoutPreview();
    }
  } catch (err) {
    showStatus(String(err), "error");
  }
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

    selPaperSize.innerHTML = "";
    if (caps.paperSizes.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = t("driverDefaultPaper");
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
      const preferred =
        caps.paperSizes.find((p) => p.id === 9 || p.name.toUpperCase().includes("A4")) ??
        caps.paperSizes.find((p) => p.id === 1 || p.name.toUpperCase().includes("LETTER"));
      if (preferred) {
        selPaperSize.value = String(preferred.id);
      }
    }

    selMediaType.innerHTML = "";
    const autoMedia = document.createElement("option");
    autoMedia.value = "";
    autoMedia.textContent = t("driverDefaultMedia");
    selMediaType.appendChild(autoMedia);

    for (const mt of caps.mediaTypes) {
      const opt = document.createElement("option");
      opt.value = String(mt.id);
      opt.textContent = mt.name;
      selMediaType.appendChild(opt);
    }

    selPaperBin.innerHTML = "";
    const autoBin = document.createElement("option");
    autoBin.value = "";
    autoBin.textContent = t("autoBin");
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

    duplexField.classList.toggle("hidden", !caps.supportsDuplex);
    if (!caps.supportsDuplex) {
      selDuplex.value = "simplex";
    }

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

    const defMargin = Math.min(30, Math.max(0, Math.round(caps.defaultMarginMm)));
    inpMargin.value = String(defMargin);
    marginValLabel.textContent = `${defMargin} mm`;

    const profiles = await invoke<IccProfileInfo[]>("list_icc_profiles", {
      associatedPaths: caps.associatedIccProfiles,
    });
    populateIccSelect(profiles);

    syncAllCustomSelects();
    updatePaperLayoutPreview();
    if (getActiveItem()) {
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
      opt.textContent = t("noPrinters");
      selPrinter.appendChild(opt);
      updatePrintButtonLabel();
      return;
    }

    for (const pr of printers) {
      const opt = document.createElement("option");
      opt.value = pr.name;
      opt.textContent = pr.isDefault ? `${pr.name} (${t("defaultPrinterTag")})` : pr.name;
      selPrinter.appendChild(opt);
    }

    updatePrintButtonLabel();
    await loadPrinterCapabilities(printers[0].name);
  } catch (err) {
    showStatus(`Error al listar impresoras: ${err}`, "error");
  }
}

async function pickImageFiles() {
  const selected = await open({
    multiple: true,
    filters: [
      {
        name: "Imágenes, SVG, PDF y PSD",
        extensions: ["png", "jpg", "jpeg", "tif", "tiff", "webp", "bmp", "svg", "pdf", "psd"],
      },
    ],
  });
  if (typeof selected === "string") {
    await addImagesToQueue([selected]);
  } else if (Array.isArray(selected) && selected.length > 0) {
    await addImagesToQueue(selected);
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
      syncAllCustomSelects();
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
  if (queue.length === 0 || !selPrinter.value) return;

  const totalCopies = queue.reduce((sum, it) => sum + it.copies, 0);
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
  const activePreset = savedPresets.find((p) => p.id === selPreset.value);
  if (activePreset) {
    cfPreset.textContent = activePreset.name;
    cfPresetRow.classList.remove("hidden");
  } else {
    cfPresetRow.classList.add("hidden");
  }
  cfFiles.textContent = queue.length === 1 ? queue[0].info.fileName : `${queue.length}`;
  cfCopies.textContent = String(totalCopies);
  cfPaper.textContent = paperText;
  cfBorders.textContent = borderText;
  cfQuality.textContent = qualityText;
  cfIcc.textContent = iccText;
  cfBorderlessHint.classList.toggle("hidden", !chkBorderless.checked);

  if (queue.length > 1) {
    cfBatchList.innerHTML = "";
    for (const item of queue) {
      const row = document.createElement("div");
      row.className = "cf-batch-row";
      const nm = document.createElement("span");
      nm.textContent = item.info.fileName;
      const cp = document.createElement("strong");
      cp.textContent = `×${item.copies}`;
      row.appendChild(nm);
      row.appendChild(cp);
      cfBatchList.appendChild(row);
    }
    cfBatchList.classList.remove("hidden");
  } else {
    cfBatchList.classList.add("hidden");
  }

  confirmPrintModal.classList.remove("hidden");
}

async function handlePrint() {
  if (queue.length === 0 || !selPrinter.value) return;
  confirmPrintModal.classList.add("hidden");

  btnPrint.disabled = true;
  btnPrint.textContent = t("printingBtn");

  const isPaperIccMode = selColorMgmt.value === "paper-icc";
  const baseSettings: Omit<PrintJobSettings, "copies"> = {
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
    colorManagedByApp: true,
    disableDriverColorMgmt: isPaperIccMode && Boolean(selTargetIcc.value),
    sourceProfileOverride: selSourceProfile.value,
    targetIccPath: isPaperIccMode ? (selTargetIcc.value || null) : null,
    renderingIntent: selIntent.value as RenderingIntentOption,
    blackPointCompensation: chkBpc.checked,
  };

  try {
    let lastMsg = "";
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      if (queue.length > 1) {
        showStatus(
          `${t("printingBatch")} ${i + 1}/${queue.length}: ${item.info.fileName} (×${item.copies})…`,
          "info"
        );
      } else {
        showStatus(t("printingStatus"), "info");
      }

      const settings: PrintJobSettings = {
        ...baseSettings,
        copies: Math.max(1, Math.min(99, item.copies)),
      };
      const res = await invoke<PrintResult>("print_current_image", {
        imageId: item.id,
        settings,
      });
      lastMsg = res.message;
    }

    if (queue.length > 1) {
      const totalCopies = queue.reduce((sum, it) => sum + it.copies, 0);
      showStatus(
        `${queue.length} archivos enviados (${totalCopies} copias) a '${selPrinter.value}'.`,
        "success"
      );
    } else {
      showStatus(lastMsg, "success");
    }
  } catch (err) {
    showStatus(`Error al imprimir: ${err}`, "error");
  } finally {
    updatePrintButtonLabel();
  }
}

function bindEvents() {
  btnOpenImage.addEventListener("click", pickImageFiles);
  btnClearImage.addEventListener("click", clearAllImages);
  btnOpenEmpty.addEventListener("click", pickImageFiles);
  btnQueueAdd.addEventListener("click", pickImageFiles);

  btnPagePrev.addEventListener("click", () => {
    const active = getActiveItem();
    if (active && active.info.currentPage > 1) {
      void changePdfPage(active.info.currentPage - 1);
    }
  });
  btnPageNext.addEventListener("click", () => {
    const active = getActiveItem();
    if (active && active.info.currentPage < active.info.pageCount) {
      void changePdfPage(active.info.currentPage + 1);
    }
  });

  // Presets
  selPreset.addEventListener("change", () => {
    updatePresetActionButtons();
    const found = savedPresets.find((p) => p.id === selPreset.value);
    if (found) {
      void applyPreset(found, false);
    }
  });

  btnPresetSave.addEventListener("click", () => {
    const existing = savedPresets.find((p) => p.id === selPreset.value);
    inpPresetName.value = existing?.name ?? "";
    chkPresetDefault.checked = existing ? existing.id === defaultPresetId : savedPresets.length === 0;
    presetModal.classList.remove("hidden");
    setTimeout(() => inpPresetName.focus(), 40);
  });

  btnPresetCancel.addEventListener("click", () => presetModal.classList.add("hidden"));
  presetModal.addEventListener("click", (e) => {
    if (e.target === presetModal) presetModal.classList.add("hidden");
  });

  btnPresetConfirm.addEventListener("click", () => {
    const name = inpPresetName.value.trim();
    if (!name) return;
    const existingByName = savedPresets.find(
      (p) => p.name.toLowerCase() === name.toLowerCase()
    );
    const preset = captureCurrentSettingsAsPreset(name, existingByName?.id);
    if (existingByName) {
      savedPresets = savedPresets.map((p) => (p.id === existingByName.id ? preset : p));
    } else {
      savedPresets.push(preset);
    }
    savePresets(savedPresets);
    if (chkPresetDefault.checked) {
      defaultPresetId = preset.id;
      setDefaultPresetId(preset.id);
    }
    populatePresetSelect(preset.id);
    presetModal.classList.add("hidden");
    showStatus(`${t("presetSavedMsg")} ${preset.name}`, "success");
  });

  btnPresetDefault.addEventListener("click", () => {
    const id = selPreset.value;
    if (!id) return;
    if (defaultPresetId === id) {
      defaultPresetId = null;
      setDefaultPresetId(null);
    } else {
      defaultPresetId = id;
      setDefaultPresetId(id);
      showStatus(t("presetDefaultSetMsg"), "info");
    }
    populatePresetSelect(id);
  });

  btnPresetDelete.addEventListener("click", () => {
    const id = selPreset.value;
    if (!id) return;
    savedPresets = savedPresets.filter((p) => p.id !== id);
    savePresets(savedPresets);
    if (defaultPresetId === id) {
      defaultPresetId = null;
      setDefaultPresetId(null);
    }
    populatePresetSelect("");
    showStatus(t("presetDeletedMsg"), "info");
  });

  // Language & About & Updater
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

  // Incoming right-click file prompt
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
  btnIncomingAdd.addEventListener("click", () => {
    const p = pendingIncomingPath;
    pendingIncomingPath = null;
    incomingFileModal.classList.add("hidden");
    if (p) void addImagesToQueue([p], false);
  });
  btnIncomingReplace.addEventListener("click", () => {
    const p = pendingIncomingPath;
    pendingIncomingPath = null;
    incomingFileModal.classList.add("hidden");
    if (p) void addImagesToQueue([p], true);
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

  listen<string>("incoming-file", (event) => {
    const newPath = event.payload;
    if (!newPath) return;
    if (queue.length === 0) {
      void addImagesToQueue([newPath], false);
    } else {
      pendingIncomingPath = newPath;
      const baseName = newPath.split(/[\\/]/).pop() ?? newPath;
      incomingFileName.textContent = baseName;
      btnIncomingAdd.disabled = queue.length >= MAX_QUEUE_ITEMS;
      incomingFileModal.classList.remove("hidden");
    }
  });

  // Per-image copies stepper synced with active queue item
  const syncActiveCopies = (val: number) => {
    const clamped = Math.max(1, Math.min(99, val || 1));
    inpCopies.value = String(clamped);
    const active = getActiveItem();
    if (active) {
      active.copies = clamped;
      renderQueueStrip();
      updatePrintButtonLabel();
    }
  };
  btnCopiesDec.addEventListener("click", () => syncActiveCopies((Number(inpCopies.value) || 1) - 1));
  btnCopiesInc.addEventListener("click", () => syncActiveCopies((Number(inpCopies.value) || 1) + 1));
  inpCopies.addEventListener("change", () => syncActiveCopies(Number(inpCopies.value) || 1));

  selColorMode.addEventListener("change", refreshColorPreview);

  selPrinter.addEventListener("change", () => {
    if (selPrinter.value) {
      void loadPrinterCapabilities(selPrinter.value);
    }
  });

  btnDriverProps.addEventListener("click", async () => {
    if (!selPrinter.value) return;
    try {
      const saved = await invoke<boolean>("open_driver_properties", {
        printerName: selPrinter.value,
      });
      if (saved) {
        showStatus(t("driverSaved"), "info");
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
      showStatus(state ? t("ctxEnabled") : t("ctxDisabled"), "success");
    } catch (err) {
      showStatus(String(err), "error");
    }
  });

  window.addEventListener("resize", updatePaperLayoutPreview);
  const viewportEl = document.querySelector(".canvas-viewport");
  if (viewportEl && typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => updatePaperLayoutPreview()).observe(viewportEl);
  }

  // Tauri v2 official multi-file drag & drop API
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
      if (payload.paths && payload.paths.length > 0) {
        void addImagesToQueue(payload.paths, false);
      }
    }
  });
}

async function init() {
  upgradeAllSelects();
  bindEvents();
  applyLanguage(currentLang, false);
  gamutChip.classList.add("disabled");
  populatePresetSelect(defaultPresetId ?? "");

  const [ctxStatus, initialFile] = await Promise.all([
    invoke<boolean>("get_context_menu_status").catch(() => false),
    invoke<string | null>("get_initial_file").catch(() => null),
  ]);
  chkContextMenu.checked = ctxStatus;

  await loadPrinters();

  // Auto-apply default startup preset if user saved one
  if (defaultPresetId) {
    const defPreset = savedPresets.find((p) => p.id === defaultPresetId);
    if (defPreset) {
      selPreset.value = defPreset.id;
      updatePresetActionButtons();
      await applyPreset(defPreset, true);
    }
  }

  if (initialFile) {
    await addImagesToQueue([initialFile], false);
  }

  if (await isMicrosoftStoreBuild()) {
    btnCheckUpdates.classList.add("hidden");
  } else {
    void runUpdateCheck(false);
  }
}

init();
