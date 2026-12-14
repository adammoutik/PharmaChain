// Applied before first paint to avoid a light/dark flash.
(function () {
  try {
    var saved = localStorage.getItem("pc.theme");
    var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (dark) document.documentElement.setAttribute("data-theme", "dark");
  } catch (e) { /* storage unavailable */ }
})();
