/** Format-agnostic document model for HWP/HWPX files */

export interface HwpDocument {
  meta: DocumentMeta;
  header: DocumentHeader;
  sections: Section[];
  binData: BinDataStore;
  /** Preserved raw data for round-trip fidelity */
  _raw?: RawDocumentData;
}

export interface DocumentMeta {
  format: 'hwpx' | 'hwp';
  version: string;
  title?: string;
  creator?: string;
  description?: string;
  createdAt?: string;
  modifiedAt?: string;
}

export interface DocumentHeader {
  fonts: FontFace[];
  charShapes: CharShape[];
  paraShapes: ParaShape[];
  borderFills: BorderFill[];
  styles: Style[];
  numberings: Numbering[];
  bullets: Bullet[];
  binDataItems: BinDataItem[];
}

// -- Font --

export interface FontFace {
  id: number;
  lang: FontLang;
  name: string;
  type?: string;
  familyType?: string;
  _raw?: unknown;
}

export type FontLang =
  | 'HANGUL'
  | 'LATIN'
  | 'HANJA'
  | 'JAPANESE'
  | 'OTHER'
  | 'SYMBOL'
  | 'USER';

// -- Character Shape --

export interface CharShape {
  id: number;
  fontRef: Record<FontLang, number>;
  fontSize: number; // half-points (1pt = 2)
  bold: boolean;
  italic: boolean;
  underline: UnderlineType;
  strikethrough: StrikeType;
  textColor: string; // RGB hex e.g. "#000000"
  shadeColor?: string;
  outline?: boolean;
  shadow?: boolean;
  letterSpacing?: number;
  relativeSize?: Record<FontLang, number>;
  charOffset?: Record<FontLang, number>;
  _raw?: unknown;
}

export type UnderlineType =
  | 'NONE'
  | 'BOTTOM'
  | 'CENTER'
  | 'TOP';

export type StrikeType =
  | 'NONE'
  | 'SINGLE'
  | 'DOUBLE';

// -- Paragraph Shape --

export interface ParaShape {
  id: number;
  alignment: Alignment;
  lineSpacing: number;
  lineSpacingType?: 'PERCENT' | 'FIXED' | 'BETWEEN_LINES';
  marginLeft: number; // HWPUNIT
  marginRight: number;
  indentFirstLine: number;
  spaceBefore: number;
  spaceAfter: number;
  tabDefId?: number;
  _raw?: unknown;
}

export type Alignment =
  | 'LEFT'
  | 'CENTER'
  | 'RIGHT'
  | 'JUSTIFY'
  | 'DISTRIBUTE';

// -- Border / Fill --

export interface BorderFill {
  id: number;
  borderType?: string;
  fillColor?: string;
  fillType?: string;
  _raw?: unknown;
}

// -- Style --

export interface Style {
  id: number;
  name: string;
  engName?: string;
  type: 'PARA' | 'CHAR';
  paraShapeId?: number;
  charShapeId?: number;
  nextStyleId?: number;
  _raw?: unknown;
}

// -- Numbering / Bullet --

export interface Numbering {
  id: number;
  _raw?: unknown;
}

export interface Bullet {
  id: number;
  _raw?: unknown;
}

// -- Binary Data --

export interface BinDataItem {
  id: number;
  format: string; // "png", "jpg", "bmp", "gif", "wmf", etc.
  relPath: string; // e.g. "BinData/BIN0001.png"
  _raw?: unknown;
}

export interface BinDataStore {
  items: Map<number, BinDataEntry>;
}

export interface BinDataEntry {
  id: number;
  format: string;
  relPath: string;
  data?: Buffer;
}

// -- Section & Body Content --

export interface Section {
  id: number;
  properties?: SectionProperties;
  paragraphs: Paragraph[];
  _raw?: unknown;
}

export interface SectionProperties {
  pageWidth: number; // HWPUNIT
  pageHeight: number;
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
  marginHeader: number;
  marginFooter: number;
  landscape: boolean;
  _raw?: unknown;
}

export interface Paragraph {
  id?: number;
  paraShapeId: number;
  styleId?: number;
  runs: Run[];
  children: ParagraphChild[];
  _raw?: unknown;
}

export interface Run {
  charShapeId: number;
  text: string;
  /** Original text at parse time — used by writer to apply replacements to raw XML */
  _originalText?: string;
  _raw?: unknown;
}

export type ParagraphChild =
  | Table
  | Picture
  | Drawing
  | Equation
  | UnknownChild;

// -- Table --

export interface Table {
  type: 'table';
  id?: number;
  rowCount: number;
  colCount: number;
  borderFillId?: number;
  width?: number;
  height?: number;
  rows: TableRow[];
  _raw?: unknown;
}

export interface TableRow {
  cells: TableCell[];
  _raw?: unknown;
}

export interface TableCell {
  colAddr: number;
  rowAddr: number;
  colSpan: number;
  rowSpan: number;
  width: number;
  height: number;
  borderFillId?: number;
  paragraphs: Paragraph[];
  _raw?: unknown;
}

// -- Picture --

export interface Picture {
  type: 'picture';
  id?: number;
  binDataId: number;
  width: number; // HWPUNIT
  height: number;
  originalWidth?: number;
  originalHeight?: number;
  altText?: string;
  _raw?: unknown;
}

// -- Drawing --

export interface Drawing {
  type: 'drawing';
  drawingType: 'line' | 'rectangle' | 'ellipse' | 'arc' | 'polygon' | 'curve' | 'textart' | 'container' | 'unknown';
  id?: number;
  width?: number;
  height?: number;
  _raw?: unknown;
}

// -- Equation --

export interface Equation {
  type: 'equation';
  id?: number;
  script?: string;
  _raw?: unknown;
}

// -- Unknown --

export interface UnknownChild {
  type: 'unknown';
  tagName?: string;
  _raw?: unknown;
}

// -- Raw data for round-trip --

export interface RawDocumentData {
  /** Raw ZIP entries for HWPX or raw OLE2 streams for HWP */
  entries: Map<string, Buffer>;
  /** Original format metadata */
  formatSpecific?: unknown;
}

// -- Constants --

/** 1 HWPUNIT = 1/7200 inch */
export const HWPUNIT_PER_INCH = 7200;

/** Convert HWPUNIT to millimeters */
export function hwpunitToMm(hwpunit: number): number {
  return (hwpunit / HWPUNIT_PER_INCH) * 25.4;
}

/** Convert millimeters to HWPUNIT */
export function mmToHwpunit(mm: number): number {
  return Math.round((mm / 25.4) * HWPUNIT_PER_INCH);
}

/** Convert HWPUNIT to points (1pt = 1/72 inch) */
export function hwpunitToPt(hwpunit: number): number {
  return hwpunit / 100; // 7200/72 = 100
}

/** Convert points to HWPUNIT */
export function ptToHwpunit(pt: number): number {
  return Math.round(pt * 100);
}
