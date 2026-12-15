/* Shenzhen Metro WebGIS — map, line filters, station panel.
   Basemap: OpenFreeMap Positron (no API key). Data: data/*.geojson (OSM, ODbL). */
(function () {
  "use strict";

  var App = (window.App = window.App || {});
  App.lineMeta = {};      // ref -> line properties
  App.stationsByName = {}; // name -> station feature
  App.details = {};        // name -> detail entry
  App.visibleLines = new Set();

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  App.esc = esc;

  function lineBadge(ref) {
    var meta = App.lineMeta[ref];
    if (!meta) return "";
    return '<span class="line-badge"><span class="dot" style="background:' +
      esc(meta.colour) + '"></span>' + esc(meta.name) + "</span>";
  }
  App.lineBadge = lineBadge;

  function fetchJSON(path) {
    return fetch(path).then(function (r) {
      if (!r.ok) throw new Error(path + " HTTP " + r.status);
      return r.json();
    });
  }

  var map = new maplibregl.Map({
    container: "map",
    style: "https://tiles.openfreemap.org/styles/positron",
    center: [114.03, 22.60],
    zoom: 10.2,
    attributionControl: { compact: true }
  });
  App.map = map;
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
  map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

  var dataReady = Promise.all([
    fetchJSON("data/lines.geojson"),
    fetchJSON("data/stations.geojson"),
    fetchJSON("data/station-details.json")
  ]).then(function (results) {
    var lines = results[0], stations = results[1];
    App.details = results[2];
    delete App.details._comment;
    lines.features.forEach(function (f) {
      App.lineMeta[f.properties.ref] = f.properties;
      App.visibleLines.add(f.properties.ref);
    });
    stations.features.forEach(function (f) {
      App.stationsByName[f.properties.name] = f;
    });
    App.linesData = lines;
    App.stationsData = stations;
    buildFilters(lines.features);
    buildSearch(stations.features);
    return { lines: lines, stations: stations };
  }).catch(function (err) {
    document.getElementById("map").innerHTML =
      '<p style="padding:24px;color:#5b6470">数据加载失败（' + esc(err.message) +
      '）。如果你是直接双击打开 index.html，请改用本地服务器预览：<code>python3 -m http.server</code> 后访问 http://localhost:8000</p>';
    throw err;
  });
  App.dataReady = dataReady;

  map.on("load", function () {
    dataReady.then(function (data) {
      // One layer per line so filters can toggle them independently.
      data.lines.features.forEach(function (f) {
        var ref = f.properties.ref;
        map.addSource("line-" + ref, { type: "geojson", data: f });
        map.addLayer({
          id: "line-" + ref,
          type: "line",
          source: "line-" + ref,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": f.properties.colour,
            "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.6, 12, 3.2, 15, 5],
            "line-opacity": 0.92
          }
        });
      });

      map.addSource("stations", { type: "geojson", data: data.stations });
      map.addLayer({
        id: "stations",
        type: "circle",
        source: "stations",
        paint: {
          "circle-radius": [
            "interpolate", ["linear"], ["zoom"],
            9, ["case", [">=", ["get", "n_lines"], 2], 3, 2],
            13, ["case", [">=", ["get", "n_lines"], 2], 6, 4.5],
            16, ["case", [">=", ["get", "n_lines"], 2], 9, 7]
          ],
          "circle-color": "#ffffff",
          "circle-stroke-color": [
            "case", ["get", "has_detail"], "#de7c00", "#3c434c"
          ],
          "circle-stroke-width": ["case", ["get", "has_detail"], 2.6, 1.6]
        }
      });
      map.addLayer({
        id: "station-labels",
        type: "symbol",
        source: "stations",
        minzoom: 12.3,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 12,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-allow-overlap": false
        },
        paint: {
          "text-color": "#2c3138",
          "text-halo-color": "rgba(255,255,255,0.9)",
          "text-halo-width": 1.4
        }
      });

      // Fit to the whole network.
      var bounds = new maplibregl.LngLatBounds();
      data.stations.features.forEach(function (f) {
        bounds.extend(f.geometry.coordinates);
      });
      map.fitBounds(bounds, { padding: 36, duration: 0 });

      map.on("click", "stations", function (e) {
        if (e.features && e.features.length) {
          openStation(e.features[0].properties.name, false);
        }
      });
      map.on("mouseenter", "stations", function () {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "stations", function () {
        map.getCanvas().style.cursor = "";
      });
    });
  });

  /* ---------- line filters ---------- */
  function buildFilters(lineFeatures) {
    var box = document.getElementById("line-filters");
    lineFeatures.forEach(function (f) {
      var p = f.properties;
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "line-chip";
      chip.dataset.ref = p.ref;
      chip.innerHTML = '<span class="dot" style="background:' + esc(p.colour) +
        '"></span>' + esc(p.name);
      chip.addEventListener("click", function () {
        toggleLine(p.ref);
      });
      box.appendChild(chip);
    });
    document.getElementById("filter-all").addEventListener("click", function () {
      setVisibleLines(Object.keys(App.lineMeta));
    });
    document.getElementById("filter-none").addEventListener("click", function () {
      setVisibleLines([]);
    });
  }

  function toggleLine(ref) {
    if (App.visibleLines.has(ref)) App.visibleLines.delete(ref);
    else App.visibleLines.add(ref);
    applyVisibility();
  }

  function setVisibleLines(refs) {
    App.visibleLines = new Set(refs);
    applyVisibility();
  }
  App.showOnlyLine = function (ref) {
    setVisibleLines([ref]);
    document.getElementById("map-section").scrollIntoView({ behavior: "smooth" });
  };

  function applyVisibility() {
    document.querySelectorAll(".line-chip").forEach(function (chip) {
      chip.classList.toggle("off", !App.visibleLines.has(chip.dataset.ref));
    });
    if (!map.getLayer("stations")) return;
    Object.keys(App.lineMeta).forEach(function (ref) {
      if (map.getLayer("line-" + ref)) {
        map.setLayoutProperty("line-" + ref, "visibility",
          App.visibleLines.has(ref) ? "visible" : "none");
      }
    });
    // Show a station if any of its lines is visible.
    var refs = Array.from(App.visibleLines);
    var filter = refs.length === 0
      ? ["==", ["get", "name"], "__none__"]
      : ["any"].concat(refs.map(function (ref) {
          return ["in", ref, ["get", "lines"]];
        }));
    map.setFilter("stations", filter);
    if (map.getLayer("station-labels")) map.setFilter("station-labels", filter);
  }

  /* ---------- search ---------- */
  function buildSearch(stationFeatures) {
    var list = document.getElementById("station-names");
    stationFeatures.forEach(function (f) {
      var opt = document.createElement("option");
      opt.value = f.properties.name;
      list.appendChild(opt);
    });
    var input = document.getElementById("station-search");
    input.addEventListener("change", function () {
      var name = input.value.trim();
      if (App.stationsByName[name]) openStation(name, true);
    });
  }

  /* ---------- station panel ---------- */
  var panel = document.getElementById("station-panel");
  var panelContent = document.getElementById("panel-content");
  document.getElementById("panel-close").addEventListener("click", function () {
    panel.hidden = true;
  });

  function openStation(name, fly) {
    var feature = App.stationsByName[name];
    if (!feature) return;
    var p = feature.properties;
    var detail = App.details[name];
    var html = '<h3 class="panel-name">' + esc(p.name) + "站</h3>";
    if (p.name_en) html += '<p class="panel-name-en">' + esc(p.name_en) + "</p>";
    html += '<div class="panel-badges">' +
      p.lines.map(lineBadge).join("") + "</div>";
    var meta = [];
    if (detail && detail.district) meta.push(esc(detail.district));
    if (p.n_lines >= 2) meta.push(p.n_lines + " 线换乘");
    if (p.entrances > 0) meta.push("OSM 已标注 " + p.entrances + " 个出入口");
    if (meta.length) html += '<p class="panel-meta">' + meta.join(" · ") + "</p>";
    if (detail) {
      html += section("车站特点", detail.features);
      html += section("接驳与设施", detail.facilities);
      html += section("周边可达", detail.nearby);
    } else {
      html += '<p class="panel-note">该站详情待补充。第一版先收录 8 座重点站，之后逐个添加——欢迎在 GitHub 上提 PR。</p>';
    }
    panelContent.innerHTML = html;
    panel.hidden = false;
    panel.scrollTop = 0;
    if (fly) {
      map.flyTo({ center: feature.geometry.coordinates, zoom: Math.max(map.getZoom(), 13.5) });
    }
  }
  App.openStation = openStation;

  function section(title, text) {
    if (!text) return "";
    return '<div class="panel-section"><h4>' + esc(title) + "</h4><p>" +
      esc(text) + "</p></div>";
  }
})();
