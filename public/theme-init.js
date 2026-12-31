// Sets the theme (Auto/Light/Dark) on <html> before first paint so there's no
// flash. Loaded via next/script beforeInteractive, so it runs before hydration.
// Intake forms (/intake) are client-facing and must ALWAYS render light.
(function () {
  try {
    var p = location.pathname;
    var forceLight = p === "/intake" || p.indexOf("/intake/") === 0 || p === "/refer" || p.indexOf("/refer/") === 0 || p === "/pay" || p.indexOf("/pay/") === 0;
    var t = localStorage.getItem("tifec-theme") || "system";
    var d = !forceLight && (t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches));
    document.documentElement.setAttribute("data-theme", d ? "dark" : "light");
    // Public pages hide the top brand bar. Modern browsers do this with a CSS
    // :has() rule; set a plain class on <html> too so browsers without :has()
    // (Safari < 15.4, Firefox < 121) also hide it — before first paint, no flash.
    if (/^\/(book|portal|login|forgot|reset|refer|pay)(\/|$)/.test(p)) document.documentElement.classList.add("ec-chrome-off");
  } catch (e) { /* storage/matchMedia unavailable — leave default */ }
})();
