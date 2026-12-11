// Homeowner report. The access token lives in the URL fragment (#t=...), which
// browsers never send to the server or leak via Referer. We send it in a header.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var m = /[#&]t=([A-Za-z0-9_-]{40,60})/.exec(location.hash);
  if (!m) { $("status").textContent = "This link looks incomplete. Text 716-640-6060 and I'll send a fresh one."; return; }
  var token = m[1];
  var auth = { headers: { authorization: "Bearer " + token } };

  fetch("/api/report", auth).then(function (res) {
    return res.json().then(function (d) { if (!res.ok) throw new Error(d.error || "Couldn't load your redesign."); return d.report; });
  }).then(function (r) {
    $("title").textContent = (r.first_name ? r.first_name + ", here" : "Here") + "'s your redesign.";
    if (r.town) $("eyebrow").textContent = "Your free redesign · " + r.town;
    $("headline").textContent = r.headline || "";

    var plan = $("plan");
    String(r.body || "").split(/\n\s*\n/).forEach(function (para) {
      if (!para.trim()) return;
      var p = document.createElement("p");
      para.split("\n").forEach(function (line, i) {
        if (i) p.appendChild(document.createElement("br"));
        p.appendChild(document.createTextNode(line));
      });
      plan.appendChild(p);
    });

    var book = $("book");
    try {
      var u = new URL(r.booking_url);
      if (u.protocol === "https:") book.href = u.toString();
    } catch (e) { book.classList.add("hidden"); }

    var images = $("images");
    return Promise.all(r.renderings.map(function (x) {
      var fig = document.createElement("figure");
      images.appendChild(fig); // keep Taylor's order regardless of load order
      return fetch("/api/report/image?n=" + x.n, auth).then(function (res) { return res.ok ? res.blob() : null; }).then(function (blob) {
        if (!blob) { fig.remove(); return; }
        var img = document.createElement("img");
        img.src = URL.createObjectURL(blob);
        img.alt = x.caption || "Rendering";
        fig.appendChild(img);
        if (x.caption) { var cap = document.createElement("figcaption"); cap.textContent = x.caption; fig.appendChild(cap); }
      });
    }));
  }).then(function () {
    $("status").classList.add("hidden");
    $("content").classList.remove("hidden");
  }).catch(function (e) { $("status").textContent = e.message; });
})();
