/// <reference types="vite/client" />

declare const __POKEWEB_BUILD_ID__: string;

declare const __POKEWEB_RUNTIME_RELEASE_DATES__: Readonly<Record<"ability" | "move" | "music", string | null>>;

declare module "virtual:pokeweb-ability-templates" {
  export const initialTemplates: Record<string, string> | undefined;
}
