// Carry campaign info from this page's URL into the Tally form's hidden fields.
(function () {
  var here = new URLSearchParams(location.search);
  document.querySelectorAll("a[data-start]").forEach(function (a) {
    var u = new URL(a.href);
    u.searchParams.set("source", here.get("source") || "redesign-page");
    ["utm_campaign", "ref"].forEach(function (k) {
      var v = here.get(k);
      if (v) u.searchParams.set(k, v.slice(0, 100));
    });
    a.href = u.toString();
  });
})();
document.querySelectorAll("[data-year]").forEach(function (el) { el.textContent = String(new Date().getFullYear()); });
