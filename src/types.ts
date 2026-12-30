export interface ImageInfoDto {
  path: string;
  fileName: string;
  width: number;
  height: number;
  aspectRatio: number;
  hasEmbeddedIcc: boolean;
  embeddedIccName: string | null;
  embeddedIccSpace: string | null;
  originalColorType: string;
  pageCount: number;
  currentPage: number;
  thumbDataUrl: string;
}

export interface PrinterInfo {
  name: string;
  isDefault: boolean;
  status: string;
}

export interface PaperSizeInfo {
  id: number;
  name: string;
  widthMm: number;
  heightMm: number;
}

export interface MediaTypeInfo {
  id: number;
  name: string;
}

export interface PaperBinInfo {
  id: number;
  name: string;
}

export interface PrinterCapabilities {
  printerName: string;
  paperSizes: PaperSizeInfo[];
  mediaTypes: MediaTypeInfo[];
  paperBins: PaperBinInfo[];
  supportsDuplex: boolean;
  resolutionsDpi: number[];
  associatedIccProfiles: string[];
  defaultMarginMm: number;
  physicalWidthMm: number;
  physicalHeightMm: number;
  dpiX: number;
  dpiY: number;
}

export interface IccProfileInfo {
  path: string;
  name: string;
  colorSpace: string;
  printerAssociated: boolean;
}

export type RenderingIntentOption =
  | "perceptual"
  | "relative-colorimetric"
  | "saturation"
  | "absolute-colorimetric";

export interface PreviewRequest {
  sourceProfileOverride: string;
  targetIccPath: string | null;
  renderingIntent: RenderingIntentOption;
  blackPointCompensation: boolean;
  softProof: boolean;
  gamutWarning: boolean;
  grayscale: boolean;
}

export interface PrintJobSettings {
  printerName: string;
  paperSizeId: number | null;
  mediaTypeId: number | null;
  paperBinId: number | null;
  printQuality: string;
  colorMode: "color" | "grayscale";
  duplex: "simplex" | "vertical" | "horizontal";
  orientation: "auto" | "portrait" | "landscape";
  borderless: boolean;
  marginMm: number;
  scaleMode: "fit" | "fill" | "actual";
  copies: number;
  colorManagedByApp: boolean;
  disableDriverColorMgmt: boolean;
  sourceProfileOverride: string;
  targetIccPath: string | null;
  renderingIntent: RenderingIntentOption;
  blackPointCompensation: boolean;
}

export interface PrintResult {
  success: boolean;
  message: string;
  jobDpi: [number, number];
}
