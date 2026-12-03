// Language for the chatbot bundle. It follows the web console's preference
// (localStorage "loopforge.lang"): English is the default and "zh" selects
// Chinese. Copy is written as lfT(zh, en) pairs, the same convention the web
// console uses, so a language switch (which reloads the page) needs no catalog.
const KEY = "loopforge.lang";

function readLang() {
  try {
    return globalThis.localStorage?.getItem(KEY) === "zh" ? "zh" : "en";
  } catch {
    return "en";
  }
}

let lang = readLang();

function applyDocumentLang() {
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  }
}
applyDocumentLang();

export const lfLang = () => lang;
export const lfLocale = () => (lang === "zh" ? "zh-CN" : "en-US");
export const lfT = (zh, en) => (lang === "zh" || en === undefined ? zh : en);

/** Re-read the stored preference (after another tab or a test changed it). */
export function refreshLang() {
  lang = readLang();
  applyDocumentLang();
  return lang;
}

/** Switch language in memory; pass persist to store it for the next load. */
export function setLang(next, { persist = false } = {}) {
  lang = next === "zh" ? "zh" : "en";
  if (persist) {
    try {
      globalThis.localStorage?.setItem(KEY, lang);
    } catch {
      /* A blocked store keeps the in-memory choice for this page only. */
    }
  }
  applyDocumentLang();
  return lang;
}

if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("storage", (event) => {
    if (event.key === KEY) refreshLang();
  });
}
