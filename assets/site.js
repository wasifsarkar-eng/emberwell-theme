
/* ============================================================
   shared/fill.js — content filler for the AI website builder.
   Applies a content JSON to a template by matching slots:
     [data-copy="key"]  -> element.textContent = content.text[key]
     [data-img="key"]   -> element.src / .alt  = content.images[key]
   Text is set via textContent (NOT innerHTML) so AI-generated copy
   is never injected as markup — safe by construction.

   JSON shape:
     { "text":   { "hero.title": "…", … },
       "images": { "hero.main": { "src": "https://…", "alt": "…" }, … } }

   Usage in a builder/preview:
     window.CONTENT = {…};              // before this script, OR
     ZLfill(contentObject);             // call directly, OR
     ?content=<url-to-json>             // fetched + applied on load
   With no content provided, the template renders its built-in defaults.
   ============================================================ */
(function () {
  "use strict";

  function apply(content) {
    if (!content || typeof content !== "object") return;
    var text = content.text || {};
    var images = content.images || {};
    var theme = content.theme || {};

    /* theme tokens -> CSS custom properties on :root (colours, fonts, radius).
       Note: if a font family is changed to one not already loaded via <link>,
       the builder must also load that webfont — CSS vars alone can't fetch it. */
    var rootStyle = document.documentElement.style;
    Object.keys(theme).forEach(function (k) {
      if (theme[k] != null) rootStyle.setProperty(k.charAt(0) === "-" ? k : "--" + k, String(theme[k]));
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-copy]"), function (el) {
      var k = el.getAttribute("data-copy");
      if (Object.prototype.hasOwnProperty.call(text, k) && text[k] != null) {
        el.textContent = String(text[k]);
      }
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-img]"), function (el) {
      var k = el.getAttribute("data-img");
      var v = images[k];
      if (!v) return;
      if (v.src) el.setAttribute("src", v.src);
      if (v.alt != null) el.setAttribute("alt", v.alt);
    });
  }

  window.ZLfill = apply;

  function init() {
    if (window.CONTENT) { apply(window.CONTENT); return; }
    var m = /[?&]content=([^&]+)/.exec(location.search);
    if (m) {
      fetch(decodeURIComponent(m[1]))
        .then(function (r) { return r.json(); })
        .then(apply)
        .catch(function () { /* fall back to built-in defaults */ });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
