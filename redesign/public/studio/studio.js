// Studio UI. All data is rendered with textContent (never innerHTML) because
// it comes from public form submissions. Access control lives on the server;
// this page only shows what the API returns to a signed-in session.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  function h(tag, attrs) {
    var el = document.createElement(tag);
    var kids = Array.prototype.slice.call(arguments, 2);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "class") el.className = attrs[k];
      else if (k.indexOf("on") === 0) el.addEventListener(k.slice(2), attrs[k]);
      else el.setAttribute(k, attrs[k]);
    });
    kids.flat().forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    });
    return el;
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = opts.headers || {};
    if (opts.method && opts.method !== "GET") headers["x-lynx-studio"] = "1";
    if (opts.json !== undefined) { headers["content-type"] = "application/json"; opts.body = JSON.stringify(opts.json); }
    return fetch("/api/studio/" + path, { method: opts.method || "GET", headers: headers, body: opts.body, credentials: "same-origin" })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (res.status === 401 && path !== "login") { show("login"); throw new Error("Signed out"); }
          if (!res.ok) throw new Error(data.error || ("Error " + res.status));
          return data;
        });
      });
  }

  function show(which) {
    ["login", "list", "detail"].forEach(function (s) { $(s).classList.toggle("hidden", s !== which); });
    $("logout").classList.toggle("hidden", which === "login");
  }

  function dueBadge(r) {
    if (r.status === "delivered" || r.status === "archived") return h("span", { class: "badge done" }, r.status === "delivered" ? "Delivered" : "Archived");
    var hrs = r.hours_left;
    if (hrs < 0) return h("span", { class: "badge late" }, "Overdue " + Math.abs(Math.round(hrs)) + "h");
    if (hrs <= 24) return h("span", { class: "badge soon" }, Math.round(hrs) + "h left");
    return h("span", { class: "badge" }, Math.floor(hrs / 24) + "d " + Math.round(hrs % 24) + "h left");
  }

  var STATUS = { new: "New", assessing: "AI first look running", ready_for_design: "Ready for you", designing: "Designing", delivered: "Delivered", archived: "Archived" };
  var RENTAL = { listed: "Listed on Airbnb/Vrbo", considering: "Thinking about listing", not_renting: "Their own home", unknown: "Not said" };

  // ---------- list ----------
  function loadList() {
    show("list");
    location.hash = "";
    return api("requests").then(function (data) {
      var showDone = $("show-done").checked;
      var rows = data.requests.filter(function (r) { return showDone || (r.status !== "delivered" && r.status !== "archived"); });
      var tbody = $("rows");
      tbody.textContent = "";
      rows.forEach(function (r) {
        tbody.appendChild(h("tr", { "data-id": r.id, onclick: function () { openRequest(r.id); } },
          h("td", null, dueBadge(r)),
          h("td", null, h("strong", null, r.name || "(no name)"), h("div", { class: "small muted" }, r.town)),
          h("td", { class: "small" }, (r.spaces || []).join(", ")),
          h("td", { class: "small" }, STATUS[r.status] || r.status, h("div", { class: "muted" }, r.photo_count + " photos · " + r.rendering_count + " renderings"))));
      });
      $("empty").classList.toggle("hidden", rows.length > 0);
    }).catch(function (e) { if (e.message !== "Signed out") alertLine($("list"), e.message); });
  }

  function alertLine(parent, msg, cls) {
    var p = h("p", { class: cls || "error", role: "status" }, msg);
    parent.appendChild(p);
    setTimeout(function () { p.remove(); }, 6000);
  }

  // ---------- detail ----------
  function fileUrl(id, kind, n) {
    return "/api/studio/file?id=" + encodeURIComponent(id) + "&kind=" + kind + "&n=" + n;
  }

  function list(items) {
    return items && items.length ? h("ul", null, items.map(function (x) { return h("li", null, x); })) : h("p", { class: "muted" }, "None noted.");
  }

  function aiSection(r) {
    var ai = r.ai || {};
    var box = h("div", { class: "card" }, h("h3", null, "AI first look"));
    if (ai.status !== "done") {
      box.appendChild(h("p", { class: "muted" }, {
        pending: "Waiting to start.", running: "Running now. Refresh in a minute.",
        skipped: "Skipped: " + (ai.reason || ""), refused: "The AI declined this one (" + (ai.reason || "") + "). Work from the photos directly.",
        error: "Didn't finish: " + (ai.reason || ""),
      }[ai.status] || "Not run yet."));
    } else {
      var a = ai.assessment;
      box.appendChild(h("p", null, a.summary));
      a.rooms.forEach(function (room) {
        box.appendChild(h("h4", null, room.room + (room.photo_refs.length ? " (photos " + room.photo_refs.join(", ") + ")" : "")));
        box.appendChild(h("p", { class: "small muted" }, "Works"));
        box.appendChild(list(room.what_works));
        box.appendChild(h("p", { class: "small muted" }, "Change"));
        box.appendChild(list(room.what_to_change));
      });
      [["Quick wins", a.quick_wins], ["Bigger moves", a.bigger_moves], ["Trades to bring in", a.trades_needed],
        ["Ask at the walkthrough", a.questions_for_walkthrough], ["Photos still needed", a.photo_gaps]].forEach(function (pair) {
        box.appendChild(h("h4", null, pair[0]));
        box.appendChild(list(pair[1]));
      });
      box.appendChild(h("h4", null, "Rendering prompts"));
      a.rendering_prompts.forEach(function (p) {
        var btn = h("button", { class: "btn ghost", type: "button", onclick: function () {
          navigator.clipboard.writeText(p).then(function () { btn.textContent = "Copied"; });
        } }, "Copy");
        box.appendChild(h("div", { class: "prompt" }, h("p", null, p), btn));
      });
    }
    if (ai.skipped && ai.skipped.length) box.appendChild(h("p", { class: "small muted" }, "Not sent to AI: " + ai.skipped.join("; ")));
    box.appendChild(h("p", { class: "small muted" }, "Private to you. The homeowner never sees these notes."));
    box.appendChild(h("button", { class: "btn ghost", type: "button", onclick: function () {
      api("reassess?id=" + encodeURIComponent(r.id), { method: "POST" }).then(function () { alertLine(box, "Started. Refresh in a minute.", "ok"); });
    } }, "Run AI first look again"));
    return box;
  }

  function openRequest(id) {
    location.hash = "r=" + id;
    show("detail");
    var root = $("detail");
    root.textContent = "Loading…";
    api("request?id=" + encodeURIComponent(id)).then(function (data) { renderDetail(data.request); })
      .catch(function (e) { root.textContent = e.message; });
  }

  function renderDetail(r) {
    var root = $("detail");
    root.textContent = "";
    var c = r.client;
    var fullAddress = [c.address_street, c.address_city, [c.address_state, c.address_zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");

    root.appendChild(h("p", null, h("a", { href: "#", onclick: function (e) { e.preventDefault(); loadList(); } }, "← All requests")));
    root.appendChild(h("div", { class: "toolbar" }, h("h2", null, (c.first_name + " " + c.last_name).trim()), dueBadge(r)));
    root.appendChild(h("p", { class: "muted small" }, "Sent " + new Date(r.created_at).toLocaleString() + " · due " + new Date(r.due_at).toLocaleString()));

    var dl = h("dl", { class: "kv" });
    [["Email", c.email], ["Mobile", c.phone || "not given"], ["Texts OK?", c.sms_opt_in ? "Yes" : "No"], ["Address", fullAddress],
      ["Property", r.property_type], ["Spaces", (r.spaces || []).join(", ")], ["Renting?", RENTAL[r.rental_status] || r.rental_status],
      ["Styles", (r.styles || []).join(", ")], ["Budget", r.budget], ["Timing", r.timing]].forEach(function (kv) {
      dl.appendChild(h("dt", null, kv[0]));
      dl.appendChild(h("dd", null, kv[1] || "—"));
    });
    if (r.listing_url) { dl.appendChild(h("dt", null, "Listing")); dl.appendChild(h("dd", null, h("a", { href: r.listing_url, target: "_blank", rel: "noopener noreferrer" }, r.listing_url))); }
    if (r.extra_link) { dl.appendChild(h("dt", null, "Extra link")); dl.appendChild(h("dd", null, h("a", { href: r.extra_link, target: "_blank", rel: "noopener noreferrer" }, r.extra_link))); }

    root.appendChild(h("div", { class: "cols" },
      h("div", { class: "card" }, h("h3", null, "Their answers"), dl, h("h4", null, "In their words"), h("p", null, r.vision || "(nothing written)")),
      aiSection(r)));

    // photos
    var photos = h("div", { class: "grid" });
    r.photos.forEach(function (p, i) {
      var isImg = /^image\/(jpeg|png|webp|gif)$/.test(p.mediaType);
      photos.appendChild(h("figure", null,
        isImg ? h("a", { href: fileUrl(r.id, "photo", i), target: "_blank" }, h("img", { src: fileUrl(r.id, "photo", i), alt: "Photo " + (i + 1), loading: "lazy" })) : null,
        h("figcaption", null, "Photo " + (i + 1), h("a", { href: fileUrl(r.id, "photo", i) }, isImg ? "Open" : "Download " + p.mediaType.split("/")[1]))));
    });
    root.appendChild(h("section", null, h("h3", null, "Their photos (" + r.photos.length + ")"), r.photos.length ? photos : h("p", { class: "muted" }, "No photos yet. Text them and ask for a few.")));

    // renderings
    var rend = h("div", { class: "grid" });
    r.renderings.forEach(function (x, i) {
      rend.appendChild(h("figure", null, h("img", { src: fileUrl(r.id, "rendering", i), alt: x.caption || "Rendering " + (i + 1), loading: "lazy" }),
        h("figcaption", null, x.caption || "Rendering " + (i + 1), h("a", { href: "#", onclick: function (e) {
          e.preventDefault();
          api("rendering?id=" + encodeURIComponent(r.id) + "&n=" + i, { method: "DELETE" }).then(function (d) { renderDetail(Object.assign(d.request, { hours_left: r.hours_left })); });
        } }, "Remove"))));
    });
    var fileInput = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", multiple: "" });
    var caption = h("input", { type: "text", placeholder: "Caption, e.g. Living room, warm modern", maxlength: "200" });
    var upMsg = h("p", { class: "small" });
    var upBtn = h("button", { class: "btn", type: "button", onclick: function () {
      var files = Array.prototype.slice.call(fileInput.files);
      if (!files.length) { upMsg.textContent = "Pick one or more images first."; return; }
      upBtn.disabled = true;
      var chain = Promise.resolve();
      files.forEach(function (f, i) {
        chain = chain.then(function () {
          if (f.size > 6 * 1024 * 1024) throw new Error(f.name + " is over 6 MB");
          upMsg.textContent = "Uploading " + (i + 1) + " of " + files.length + "…";
          return api("rendering?id=" + encodeURIComponent(r.id) + "&caption=" + encodeURIComponent(caption.value), { method: "POST", body: f, headers: { "content-type": "application/octet-stream" } });
        });
      });
      chain.then(function () { openRequest(r.id); }).catch(function (e) { upMsg.textContent = e.message; upBtn.disabled = false; });
    } }, "Upload renderings");
    root.appendChild(h("section", null, h("h3", null, "Your renderings (" + r.renderings.length + ")"), rend,
      h("div", { class: "card" }, h("label", null, "Add renderings (JPG, PNG or WebP, under 6 MB each)"), fileInput, h("label", null, "Caption"), caption, h("p", { class: "cta-row" }, upBtn), upMsg)));

    // plan + notes
    var headline = h("input", { type: "text", maxlength: "200", placeholder: "A warm, open living room built for movie nights" });
    headline.value = r.plan.headline || "";
    var body = h("textarea", { rows: "12", placeholder: "What I'd change and why, room by room. Blank lines start new paragraphs." });
    body.value = r.plan.body || "";
    var notes = h("textarea", { rows: "5", placeholder: "Private notes, never shown to the homeowner" });
    notes.value = r.private_notes || "";
    var saveMsg = h("span", { class: "small" });
    var save = function () {
      return api("request?id=" + encodeURIComponent(r.id), { method: "POST", json: { headline: headline.value, body: body.value, private_notes: notes.value } })
        .then(function () { saveMsg.textContent = "Saved " + new Date().toLocaleTimeString(); });
    };
    root.appendChild(h("section", null, h("h3", null, "The plan they'll see"),
      h("label", null, "Headline"), headline, h("label", null, "Plan"), body, h("label", null, "Private notes"), notes,
      h("p", { class: "toolbar" }, h("button", { class: "btn ghost", type: "button", onclick: function () { save().catch(function (e) { saveMsg.textContent = e.message; }); } }, "Save"), saveMsg)));

    // deliver
    var sendMsg = h("div");
    var armed = false;
    var sendBtn = h("button", { class: "btn", type: "button", onclick: function () {
      if (!armed) { armed = true; sendBtn.textContent = r.delivered_at ? "Click again to send a new link (the old one stops working)" : "Click again to send it to " + c.first_name; return; }
      sendBtn.disabled = true;
      save().then(function () { return api("deliver?id=" + encodeURIComponent(r.id), { method: "POST" }); }).then(function (d) {
        sendMsg.textContent = "";
        var link = h("input", { type: "text", readonly: "" }); link.value = d.link;
        sendMsg.appendChild(h("p", { class: "ok" }, "Sent. Email: " + (d.email.ok ? "sent" : "not sent (" + (d.email.error || d.email.skipped) + ")") +
          ". Text: " + (d.sms.ok ? "sent" : "not sent (" + (d.sms.error || d.sms.skipped) + ")") + "."));
        sendMsg.appendChild(h("label", null, "Their private report link (paste into the CMS)"));
        sendMsg.appendChild(link);
      }).catch(function (e) { sendMsg.textContent = e.message; sendBtn.disabled = false; armed = false; sendBtn.textContent = "Send report"; });
    } }, r.delivered_at ? "Send again" : "Send report");
    root.appendChild(h("section", null, h("h3", null, "Send it"),
      h("p", { class: "muted" }, "Emails a private link to their report with your booking link" + (c.sms_opt_in ? ", and texts them." : ". They didn't opt in to texts, so no text goes out.")),
      r.delivered_at ? h("p", { class: "small" }, "Delivered " + new Date(r.delivered_at).toLocaleString() + ".") : null,
      sendBtn, sendMsg));

    var history = h("details", null, h("summary", null, "History"), list((r.history || []).map(function (x) { return new Date(x.at).toLocaleString() + ": " + x.event; })));
    root.appendChild(history);
  }

  // ---------- boot ----------
  $("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    $("login-msg").textContent = "";
    api("login", { method: "POST", json: { password: $("pw").value } })
      .then(function () { $("pw").value = ""; route(); })
      .catch(function (err) { $("login-msg").textContent = err.message; });
  });
  $("logout").addEventListener("click", function () { api("logout", { method: "POST" }).then(function () { show("login"); }); });
  $("show-done").addEventListener("change", loadList);

  function route() {
    var m = /r=([A-Za-z0-9_-]{8,64})/.exec(location.hash);
    if (m) openRequest(m[1]); else loadList();
  }

  api("me").then(route).catch(function () { show("login"); });
})();
