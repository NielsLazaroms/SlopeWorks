import { MnConfigService, MnLanguageService, enableMnPreviewMode } from 'mn-angular-lib/core';

/**
 * Live preview for MnWebManager: the editor shows the site in a frame and posts the changed config
 * and texts into it while the owner types; only that frame changes, visitors see the published
 * version. With mn-angular-lib's edit mode a click on a text or image in the frame selects it in
 * the editor.
 *
 * Off unless the page runs inside a frame and `settings.previewOrigins` in mn-config.json5 lists
 * the editor's origin: any other page could otherwise rewrite the content of a framed copy. Call
 * from the browser only, after the config has loaded (App's constructor).
 */
export function startPreview(config: MnConfigService, lang: MnLanguageService): void {
  if (window.parent === window) return;
  const origins = (config.settings as { previewOrigins?: unknown }).previewOrigins;
  if (!Array.isArray(origins) || origins.length === 0) return;
  const allowed = origins.filter((o): o is string => typeof o === 'string');
  if (allowed.length) enableMnPreviewMode(config, lang, allowed);
}
