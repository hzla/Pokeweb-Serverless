/// <reference types="vite/client" />

declare const __POKEWEB_BUILD_ID__: string;

declare const __POKEWEB_RUNTIME_RELEASE_DATES__: Readonly<Record<"ability" | "move" | "music", string | null>>;

/** The built mastersheet renderer's files by name (packages/mastersheet/build.js): text, and fonts in base64. */
declare module "virtual:mastersheet-library" {
  export const text: Record<string, string>;
  export const base64: Record<string, string>;
}

declare module "virtual:pokeweb-ability-templates" {
  export const initialTemplates: Record<string, string> | undefined;
}
