import { twoViewUi } from "./locales/ui-two-view";
import { numberHoldUi } from "./locales/ui-number-hold";
import { styleCaptionUi } from "./locales/ui-style-captions";
import { voicePriceUi } from "./locales/ui-voice-price";
import { cloudSpeechUi } from "./locales/ui-cloud-speech";
import { editorialTextUi } from "./locales/ui-editorial-text";
import { editOutcomesUi } from "./locales/ui-edit-outcomes";
import { actionTariffUi } from "./locales/ui-action-tariff";
import { timedMuteUi } from "./locales/ui-timed-mute";
import { brandSettingsUi } from "./locales/ui-brand-settings";
import { serviceSettingsUi } from "./locales/ui-service-settings";
import { nativeRevealUi } from "./locales/ui-native-reveal";
import { nativeGraphicsTranslations } from "./locales/ui-native-graphics";
import { nativeMotionUi } from "./locales/ui-native-motion";
import { nativeZoomUi } from "./locales/ui-native-zoom";
import { nativePushUi } from "./locales/ui-native-push";
import { editorFontUi } from "./locales/ui-editor-fonts";
import { studioPolishUi } from "./locales/ui-studio-polish";
import { nativeTransitionUi } from "./locales/ui-native-transitions";
import { momentumCalendarUi } from "./locales/ui-momentum-calendar";
import { captionMotionUi } from "./locales/ui-caption-motion";
import { stockExpansionUi } from "./locales/ui-stock-expansion";
import { editorOct31Ui } from "./locales/ui-editor-oct31";
import { editorNov1Ui } from "./locales/ui-editor-nov1";
import { editorNov7Ui } from "./locales/ui-editor-nov7";
import { workspaceLoadUi } from "./locales/ui-workspace-load";
import { editorOct30Ui } from "./locales/ui-editor-oct30";
import { translatePresetNames } from "@contracts/editor-presets";
import { automaticResearchDisabled } from "./locales/ui-manual-only";
import { editingTemplateUi } from "./locales/ui-edit-templates";
import { editingTraitUi } from "./locales/ui-edit-template-traits";
import { analyzerUi } from "./locales/ui-analyzer";
import { comparisonUi } from "./locales/ui-post-comparison";
import { editDurationUi } from "./locales/ui-edit-duration";
import { editorRedesignUi } from "./locales/ui-editor-redesign";
import { editorInteractionUi } from "./locales/ui-editor-interactions";
import { stylesWorkspaceUi } from "./locales/ui-styles-workspace";
import { editorReceiptUi } from "./locales/ui-editor-receipts";
import { guidedTourUi } from "./locales/ui-guided-tour";
import { librarySourceUi } from "./locales/ui-library-sources";
import { sharedCatalogUi } from "./locales/ui-shared-catalog";
import { catalogImportUi } from "./locales/ui-catalog-import";
import { exportRecoveryUi } from "./locales/ui-export-recovery";
import { clippingUi } from "./locales/ui-clipping";
import { referenceAspectUi } from "./locales/ui-reference-aspects";
import type { InterfaceLanguage } from "@contracts/interface-language";

type InterfaceCatalog = Record<string, string>;
const pendingCatalogs = new Map<string, Promise<InterfaceCatalog>>();

/** Load only the requested language group; English literal keys need no catalog. */
export function loadUiLocale(
  code: InterfaceLanguage
): Promise<InterfaceCatalog> {
  const cached = pendingCatalogs.get(code);
  if (cached) return cached;
  let pending: Promise<InterfaceCatalog>;
  if (code === "en") pending = Promise.resolve({});
  else if (code === "it") {
    pending = Promise.all([
      import("./locales/ui-it"),
      import("./locales/ui-it-existing"),
    ]).then(([manual, existing]) => ({
      ...existing.existingItalianUi,
      ...manual.italianUi,
    }));
  } else if (code === "fr") {
    pending = Promise.all([
      import("./locales/ui-critical-west"),
      import("./locales/ui-fr"),
    ]).then(([critical, full]) => ({
      ...full.frenchUi,
      ...critical.westernUi.fr,
    }));
  } else if (["es", "de", "pt"].includes(code)) {
    const supplement =
      code === "es"
        ? import("./locales/ui-es").then(module => module.spanishUi)
        : code === "de"
          ? import("./locales/ui-de").then(module => module.germanUi)
          : import("./locales/ui-pt").then(module => module.portugueseUi);
    pending = Promise.all([
      import("./locales/ui-critical-west"),
      supplement,
    ]).then(([critical, full]) => ({ ...full, ...critical.westernUi[code] }));
  } else if (["pl", "tr", "ro", "uk", "ru"].includes(code)) {
    const supplement =
      code === "pl"
        ? import("./locales/ui-pl").then(module => module.polishUi)
        : code === "tr"
          ? import("./locales/ui-tr").then(module => module.turkishUi)
          : code === "ro"
            ? import("./locales/ui-ro").then(module => module.romanianUi)
            : code === "uk"
              ? import("./locales/ui-uk").then(module => module.ukrainianUi)
              : import("./locales/ui-ru").then(module => module.russianUi);
    pending = Promise.all([
      import("./locales/ui-critical-east"),
      supplement,
    ]).then(([critical, full]) => ({ ...full, ...critical.easternUi[code] }));
  } else if (["ja", "zh", "ko", "ar"].includes(code)) {
    const supplement =
      code === "ja"
        ? import("./locales/ui-ja").then(module => module.japaneseUi)
        : code === "zh"
          ? import("./locales/ui-zh").then(module => module.chineseUi)
          : code === "ko"
            ? import("./locales/ui-ko").then(module => module.koreanUi)
            : import("./locales/ui-ar").then(module => module.arabicUi);
    pending = Promise.all([
      import("./locales/ui-critical-cjk-ar"),
      supplement,
    ]).then(([critical, full]) => ({
      ...full,
      ...critical.cjkArabicUi[code],
    }));
  } else if (["id", "vi", "th", "hi", "he"].includes(code)) {
    const supplement =
      code === "id"
        ? import("./locales/ui-id").then(module => module.indonesianUi)
        : code === "vi"
          ? import("./locales/ui-vi").then(module => module.vietnameseUi)
          : code === "th"
            ? import("./locales/ui-th").then(module => module.thaiUi)
            : code === "hi"
              ? import("./locales/ui-hi").then(module => module.hindiUi)
              : import("./locales/ui-he").then(module => module.hebrewUi);
    pending = Promise.all([
      import("./locales/ui-critical-asian"),
      supplement,
    ]).then(([critical, full]) => ({
      ...full,
      ...critical.asianUi[code],
    }));
  } else if (["nl", "da", "cs", "sv", "hu", "no", "el", "fi"].includes(code)) {
    const supplement =
      code === "nl"
        ? import("./locales/ui-nl").then(module => module.dutchUi)
        : code === "da"
          ? import("./locales/ui-da").then(module => module.danishUi)
          : code === "cs"
            ? import("./locales/ui-cs").then(module => module.czechUi)
            : code === "sv"
              ? import("./locales/ui-sv").then(module => module.swedishUi)
              : code === "hu"
                ? import("./locales/ui-hu").then(module => module.hungarianUi)
                : code === "no"
                  ? import("./locales/ui-no").then(module => module.norwegianUi)
                  : code === "el"
                    ? import("./locales/ui-el").then(module => module.greekUi)
                    : import("./locales/ui-fi").then(
                        module => module.finnishUi
                      );
    pending = Promise.all([
      import("./locales/ui-critical-europe"),
      supplement,
    ]).then(([critical, full]) => ({
      ...full,
      ...critical.europeanUi[code],
    }));
  } else {
    pending = import("./locales/ui-critical-europe").then(
      module => module.europeanUi[code]
    );
  }
  if (code !== "en")
    pending = pending.then(catalog => ({
      ...editDurationUi[code],
      ...editingTraitUi[code],
      ...catalog,
      ...editorReceiptUi[code],
      ...guidedTourUi[code],
      ...librarySourceUi[code],
      ...catalogImportUi[code],
      ...exportRecoveryUi[code],
      ...clippingUi[code],
      ...twoViewUi[code],
      ...numberHoldUi[code],
      ...styleCaptionUi[code],
      ...timedMuteUi[code],
      ...referenceAspectUi[code],
      ...sharedCatalogUi[code],
      ...editorRedesignUi[code],
      ...editorInteractionUi[code],
      "Automatic research is disabled.": automaticResearchDisabled[code],
      ...editingTemplateUi[code],
      ...analyzerUi[code],
      ...comparisonUi(code),
      ...stylesWorkspaceUi[code],
      ...brandSettingsUi(code),
      ...serviceSettingsUi(code),
    }));
  if (code !== "en")
    pending = pending.then(catalog => ({
      ...catalog,
      ...captionMotionUi[code],
      ...translatePresetNames({ ...catalog, ...captionMotionUi[code] }),
      ...editorOct30Ui[code],
      ...studioPolishUi[code],
      ...momentumCalendarUi[code],
      ...stockExpansionUi[code],
      ...editorOct31Ui[code],
      ...editorNov1Ui[code],
      ...editorNov7Ui[code],
      ...workspaceLoadUi[code],
      ...nativeTransitionUi[code],
      ...nativeZoomUi[code],
      ...nativePushUi[code],
      ...nativeRevealUi[code],
      ...nativeMotionUi[code],
      ...editorFontUi[code],
      ...actionTariffUi[code],
      ...editorialTextUi[code],
      ...cloudSpeechUi[code],
      ...voicePriceUi[code],
      ...editOutcomesUi[code],
    }));
  if (code !== "en")
    pending = pending.then(catalog => ({
      ...catalog,
      ...nativeGraphicsTranslations(code, catalog),
    }));
  pendingCatalogs.set(code, pending);
  void pending.catch(() => {
    if (pendingCatalogs.get(code) === pending) pendingCatalogs.delete(code);
  });
  return pending;
}
