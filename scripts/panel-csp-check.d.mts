export const SERVER_DIR: string;
export interface PanelBuild { manifest: any; chunks: Record<string, string>; sources: Record<string, string>; previewSources?: Record<string, string> }
export function parseManifest(entrySource: string): any;
export function checkPanelBuild(input: PanelBuild): string[];
export function loadPanelBuild(rootDir: string): PanelBuild | null;
export function panelSourceFiles(rootDir: string): string[];
export const PANEL_COMPONENTS: string[];
