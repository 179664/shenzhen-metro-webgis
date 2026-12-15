/* Line table, Line 13 feature section, development timeline.
   Content data: data/lines.geojson properties + data/timeline.json. */
(function () {
  "use strict";
  var App = window.App;
  var esc = App.esc;

  function fetchJSON(path) {
    return fetch(path).then(function (r) {
      if (!r.ok) throw new Error(path + " HTTP " + r.status);
      return r.json();
    });
  }

  /* ---------- line table ---------- */
  App.dataReady.then(function (data) {
    var tbody = document.querySelector("#line-table tbody");
    data.lines.features.forEach(function (f) {
      var p = f.properties;
      var tr = document.createElement("tr");
      tr.title = "点击在地图上只看" + p.name;
      tr.innerHTML =
        '<td><span class="line-cell"><span class="swatch" style="background:' +
          esc(p.colour) + '"></span>' + esc(p.name) + "</span></td>" +
        "<td>" + esc(p.termini) +
          (p.note ? ' <span class="line-note">（' + esc(p.note) + "）</span>" : "") + "</td>" +
        "<td>" + esc(p.length_km) + " km</td>" +
        "<td>" + esc(p.station_count) + " 座</td>" +
        "<td>" + esc(p.opened) + " 年</td>";
      tr.addEventListener("click", function () { App.showOnlyLine(p.ref); });
      tbody.appendChild(tr);
    });
  });

  /* ---------- timeline + line 13 ---------- */
  fetchJSON("data/timeline.json").then(function (data) {
    renderLine13(data.line13);
    renderTimeline(data);
  }).catch(function (err) {
    document.getElementById("timeline-content").innerHTML =
      '<p style="color:#5b6470">时间轴数据加载失败（' + esc(err.message) + "）</p>";
  });

  function renderTimeline(data) {
    var html = '<p class="section-intro">' + esc(data.intro) + '</p><div class="timeline">';
    data.events.forEach(function (e) {
      html += '<div class="timeline-item">' +
        '<div class="timeline-period">' + esc(e.period) + "</div>" +
        "<h3>" + esc(e.title) + "</h3>" +
        "<p>" + esc(e.text) + "</p></div>";
    });
    html += "</div>";
    document.getElementById("timeline-content").innerHTML = html;
  }

  function renderLine13(l13) {
    if (!l13) return;
    var html = "<p>" + esc(l13.intro) + "</p>";
    html += '<div class="l13-stats">' + l13.stats.map(function (s) {
      return '<div class="stat"><span class="stat-value">' + esc(s.value) +
        '</span><span class="stat-label">' + esc(s.label) + "</span></div>";
    }).join("") + "</div>";

    l13.segments.forEach(function (seg) {
      html += '<div class="l13-segment"><h3>' + esc(seg.name) +
        "<span>" + esc(seg.opened) + "</span></h3>" +
        '<div class="l13-stations">';
      seg.stations.forEach(function (st, i) {
        if (i > 0) html += '<span class="l13-arrow">→</span>';
        var cls = "l13-station" + (st.status ? " unopened" : "");
        var label = esc(st.name);
        if (st.transfer) label += '<span class="transfer">换 ' + esc(st.transfer) + "</span>";
        if (st.status) label += '<span class="transfer">' + esc(st.status) + "</span>";
        html += '<button type="button" class="' + cls + '" data-station="' +
          esc(st.name) + '"' + (st.status ? " disabled" : "") + ">" + label + "</button>";
      });
      html += "</div></div>";
    });
    html += '<p class="l13-footnote">' + esc(l13.footnote) + "</p>";

    var box = document.getElementById("line13-content");
    box.innerHTML = html;
    box.querySelectorAll(".l13-station:not(.unopened)").forEach(function (btn) {
      btn.addEventListener("click", function () {
        document.getElementById("map-section").scrollIntoView({ behavior: "smooth" });
        App.openStation(btn.dataset.station, true);
      });
    });
  }
})();
