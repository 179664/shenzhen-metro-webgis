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

  var BASEMAPS = {
    positron: "https://tiles.openfreemap.org/styles/positron",
    dark: "https://tiles.openfreemap.org/styles/dark",
    satellite: {
      version: 8,
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      sources: {
        esri: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          attribution: "Esri, Maxar, Earthstar Geographics"
        }
      },
      layers: [{ id: "esri", type: "raster", source: "esri" }]
    }
  };
  var map = new maplibregl.Map({
    container: "map",
    style: BASEMAPS.positron,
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
    fetchJSON("data/station-details.json"),
    fetchJSON("data/route-graph.json").catch(function () { return {}; })
  ]).then(function (results) {
    var lines = results[0], stations = results[1];
    App.details = results[2];
    App.routeGraph = results[3];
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

  var transferOnly = false;
  var measureMode = false;
  var measurePicks = [];
  var yearLimit = 2026;
  var heatmapOn = false;
  var populationOn = false;
  var popHour = 8;

  // Population anchors: [name, lng, lat, nightWeight, dayWeight]
  // Weights are schematic (relative), modelling jobs-housing tidal flow.
  var POP_ANCHORS = [
    ["福田CBD", 114.055, 22.540, 0.45, 1.0],
    ["华强北", 114.088, 22.547, 0.4, 0.8],
    ["罗湖东门", 114.118, 22.546, 0.55, 0.75],
    ["南山科技园", 113.944, 22.543, 0.3, 0.95],
    ["后海", 113.937, 22.517, 0.5, 0.8],
    ["前海", 113.902, 22.528, 0.25, 0.65],
    ["蛇口", 113.918, 22.487, 0.5, 0.45],
    ["宝安中心", 113.884, 22.556, 0.7, 0.7],
    ["西乡", 113.859, 22.577, 0.85, 0.4],
    ["沙井", 113.819, 22.731, 0.9, 0.45],
    ["松岗", 113.883, 22.790, 0.75, 0.4],
    ["光明", 113.936, 22.749, 0.65, 0.5],
    ["龙华", 114.032, 22.656, 1.0, 0.45],
    ["坂田", 114.061, 22.627, 0.8, 0.65],
    ["布吉", 114.118, 22.602, 0.95, 0.4],
    ["龙岗中心", 114.247, 22.721, 0.75, 0.55],
    ["坪山", 114.346, 22.693, 0.55, 0.45],
    ["盐田", 114.237, 22.557, 0.45, 0.35],
    ["机场", 113.811, 22.639, 0.2, 0.6],
    ["大学城西丽", 113.970, 22.595, 0.55, 0.6]
  ];
  // Day-activity factor by hour (0 = night pattern, 1 = day pattern)
  var DAY_FACTOR = [0.02,0.01,0.01,0.01,0.02,0.08,0.25,0.55,0.8,0.95,1,1,0.95,0.95,1,1,0.95,0.8,0.55,0.35,0.22,0.14,0.08,0.04];
  function populationGeoJSON(hour) {
    var f = DAY_FACTOR[hour];
    // Deterministic jitter points around each anchor for a smooth field.
    var features = [];
    POP_ANCHORS.forEach(function (a, ai) {
      var w = a[3] * (1 - f) + a[4] * f;
      for (var i = 0; i < 26; i++) {
        var ang = (ai * 37 + i * 137.5) * Math.PI / 180;
        var rad = 0.004 + 0.02 * ((i * 53 + ai * 7) % 10) / 10;
        features.push({
          type: "Feature",
          properties: { w: w * (1 - rad * 22) },
          geometry: { type: "Point",
            coordinates: [a[1] + Math.cos(ang) * rad, a[2] + Math.sin(ang) * rad * 0.8] }
        });
      }
    });
    return { type: "FeatureCollection", features: features };
  }

  function addDataLayers(data) {
      if (map.getLayer("stations")) { applyVisibility(); return; }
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
        id: "station-heatmap",
        type: "heatmap",
        source: "stations",
        layout: { visibility: heatmapOn ? "visible" : "none" },
        paint: {
          "heatmap-weight": ["interpolate", ["linear"], ["get", "n_lines"], 1, 0.6, 4, 1.6],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 9, 0.7, 13, 1.6],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 9, 26, 13, 52],
          "heatmap-opacity": 0.75,
          "heatmap-color": [
            "interpolate", ["linear"], ["heatmap-density"],
            0, "rgba(33,102,172,0)",
            0.25, "rgba(103,169,207,0.55)",
            0.5, "rgba(253,219,199,0.75)",
            0.75, "rgba(239,138,98,0.85)",
            1, "rgba(178,24,43,0.95)"
          ]
        }
      });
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

      // Simulated population heatmap (model, not real-time data)
      map.addSource("population", { type: "geojson", data: populationGeoJSON(popHour) });
      map.addLayer({
        id: "population-heatmap",
        type: "heatmap",
        source: "population",
        layout: { visibility: populationOn ? "visible" : "none" },
        paint: {
          "heatmap-weight": ["get", "w"],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 9, 0.9, 13, 1.8],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 9, 42, 13, 80],
          "heatmap-opacity": 0.8,
          "heatmap-color": [
            "interpolate", ["linear"], ["heatmap-density"],
            0, "rgba(49,54,149,0)",
            0.2, "rgba(69,117,180,0.5)",
            0.45, "rgba(116,173,209,0.65)",
            0.65, "rgba(254,224,144,0.8)",
            0.85, "rgba(244,109,67,0.9)",
            1, "rgba(165,0,38,0.95)"
          ]
        }
      });

      // Route / measure overlay
      map.addSource("measure", { type: "geojson", data: measureGeoJSON() });
      map.addLayer({
        id: "measure-line", type: "line", source: "measure",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#de7c00", "line-width": 4, "line-dasharray": [1.6, 1.2] }
      });
      map.addLayer({
        id: "measure-points", type: "circle", source: "measure",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 9, "circle-color": "#de7c00",
          "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5
        }
      });

      applyVisibility();
  }

  map.on("load", function () {
    dataReady.then(function (data) {
      addDataLayers(data);
      // Fit to the whole network.
      var bounds = new maplibregl.LngLatBounds();
      data.stations.features.forEach(function (f) {
        bounds.extend(f.geometry.coordinates);
      });
      map.fitBounds(bounds, { padding: 36, duration: 0 });

      map.on("click", "stations", function (e) {
        if (e.features && e.features.length) {
          var name = e.features[0].properties.name;
          if (measureMode) pickMeasureStation(name);
          else openStation(name, false);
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

  /* ---------- basemap switch ---------- */
  document.querySelectorAll(".basemap-switch button").forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.querySelectorAll(".basemap-switch button").forEach(function (b) {
        b.classList.toggle("active", b === btn);
      });
      map.setStyle(BASEMAPS[btn.dataset.basemap], { diff: false });
      // Re-add data layers once the new style is ready (poll: style.load
      // can race with setStyle and leave the map without our layers).
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        if (map.isStyleLoaded() && !map.getLayer("stations")) {
          clearInterval(timer);
          dataReady.then(addDataLayers);
        } else if (map.getLayer("stations") || tries > 60) {
          clearInterval(timer);
        }
      }, 250);
    });
  });

  /* ---------- transfer highlight ---------- */
  document.getElementById("toggle-transfer").addEventListener("click", function () {
    transferOnly = !transferOnly;
    this.classList.toggle("active", transferOnly);
    this.setAttribute("aria-pressed", String(transferOnly));
    applyVisibility();
  });

  /* ---------- station density heatmap ---------- */
  document.getElementById("toggle-heatmap").addEventListener("click", function () {
    heatmapOn = !heatmapOn;
    this.classList.toggle("active", heatmapOn);
    this.setAttribute("aria-pressed", String(heatmapOn));
    if (map.getLayer("station-heatmap")) {
      map.setLayoutProperty("station-heatmap", "visibility",
        heatmapOn ? "visible" : "none");
    }
  });

  /* ---------- simulated population dynamics ---------- */
  var popPanel = document.getElementById("population-panel");
  var popSlider = document.getElementById("pop-slider");
  var popLabel = document.getElementById("pop-label");
  function popPhase(h) {
    if (h >= 7 && h <= 9) return "早高峰";
    if (h >= 17 && h <= 19) return "晚高峰";
    if (h >= 10 && h <= 16) return "日间就业集聚";
    if (h >= 20 && h <= 22) return "夜间休闲";
    return "夜间聚居";
  }
  function setPopHour(h) {
    popHour = h;
    popSlider.value = h;
    popLabel.textContent = (h < 10 ? "0" : "") + h + ":00 · " + popPhase(h);
    if (map.getSource("population")) {
      map.getSource("population").setData(populationGeoJSON(h));
    }
  }
  document.getElementById("toggle-population").addEventListener("click", function () {
    populationOn = !populationOn;
    this.classList.toggle("active", populationOn);
    this.setAttribute("aria-pressed", String(populationOn));
    popPanel.hidden = !populationOn;
    if (map.getLayer("population-heatmap")) {
      map.setLayoutProperty("population-heatmap", "visibility",
        populationOn ? "visible" : "none");
    }
    if (populationOn) setPopHour(popHour);
  });
  popSlider.addEventListener("input", function () {
    setPopHour(parseInt(popSlider.value, 10));
  });
  var popTimer = null;
  document.getElementById("pop-play").addEventListener("click", function () {
    if (popTimer) {
      clearInterval(popTimer); popTimer = null;
      this.textContent = "▶ 播放";
      return;
    }
    this.textContent = "⏸ 暂停";
    var btn = this;
    popTimer = setInterval(function () {
      setPopHour((popHour + 1) % 24);
    }, 700);
    btn.dataset.playing = "1";
  });

  /* ---------- measure: two-station distance + route ---------- */
  var measureHint = document.getElementById("measure-hint");
  document.getElementById("toggle-measure").addEventListener("click", function () {
    measureMode = !measureMode;
    this.classList.toggle("active", measureMode);
    this.setAttribute("aria-pressed", String(measureMode));
    measurePicks = [];
    updateMeasureLayer();
    measureHint.hidden = !measureMode;
    if (measureMode) measureHint.innerHTML = "测距模式：在地图上点选<b>第一座车站</b>。";
  });

  function measureGeoJSON() {
    var features = measurePicks.map(function (name) {
      return { type: "Feature", properties: {},
        geometry: App.stationsByName[name].geometry };
    });
    if (measurePicks.length === 2) {
      var route = shortestRoute(measurePicks[0], measurePicks[1]);
      var coords = route
        ? route.path.map(function (n) { return App.stationsByName[n].geometry.coordinates; })
        : measurePicks.map(function (n) { return App.stationsByName[n].geometry.coordinates; });
      features.push({ type: "Feature", properties: {},
        geometry: { type: "LineString", coordinates: coords } });
    }
    return { type: "FeatureCollection", features: features };
  }
  function updateMeasureLayer() {
    if (map.getSource("measure")) map.getSource("measure").setData(measureGeoJSON());
  }

  function haversineKm(a, b) {
    var R = 6371, p = Math.PI / 180;
    var dLat = (b[1] - a[1]) * p, dLng = (b[0] - a[0]) * p;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a[1] * p) * Math.cos(b[1] * p) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // Dijkstra over station graph; cost = km + 1.2 km penalty per transfer.
  function shortestRoute(from, to) {
    var graph = App.routeGraph || {};
    if (!graph[from] || !graph[to]) return null;
    var dist = {}, prev = {}, visited = {};
    dist[from + "|"] = 0;
    var queue = [[0, from, ""]];
    while (queue.length) {
      queue.sort(function (a, b) { return a[0] - b[0]; });
      var cur = queue.shift(), cost = cur[0], node = cur[1], line = cur[2];
      var key = node + "|" + line;
      if (visited[key]) continue;
      visited[key] = true;
      if (node === to) {
        var path = [node], lines = [], k = key;
        while (prev[k]) {
          lines.unshift(prev[k].line);
          node = prev[k].node; path.unshift(node);
          k = node + "|" + prev[k].prevLine;
        }
        var km = 0;
        for (var i = 1; i < path.length; i++) {
          km += haversineKm(App.stationsByName[path[i - 1]].geometry.coordinates,
                            App.stationsByName[path[i]].geometry.coordinates);
        }
        var transfers = 0;
        for (var j = 1; j < lines.length; j++) if (lines[j] !== lines[j - 1]) transfers++;
        return { path: path, lines: lines, km: km, transfers: transfers };
      }
      (graph[node] || []).forEach(function (edge) {
        var next = edge[0], edgeLine = edge[1], edgeKm = edge[2];
        var penalty = (line && line !== edgeLine) ? 1.2 : 0;
        var nk = next + "|" + edgeLine;
        var nc = cost + edgeKm + penalty;
        if (dist[nk] === undefined || nc < dist[nk]) {
          dist[nk] = nc;
          prev[nk] = { node: node, line: edgeLine, prevLine: line };
          queue.push([nc, next, edgeLine]);
        }
      });
    }
    return null;
  }

  function pickMeasureStation(name) {
    if (measurePicks.length >= 2) measurePicks = [];
    if (measurePicks[0] === name) return;
    measurePicks.push(name);
    updateMeasureLayer();
    if (measurePicks.length === 1) {
      measureHint.innerHTML = "起点 <b>" + esc(name) + "站</b>，再点选<b>第二座车站</b>。";
      return;
    }
    var a = measurePicks[0], b = measurePicks[1];
    var straight = haversineKm(App.stationsByName[a].geometry.coordinates,
                               App.stationsByName[b].geometry.coordinates);
    var route = shortestRoute(a, b);
    var html = "<b>" + esc(a) + "站 → " + esc(b) + "站</b>：直线距离 " +
      straight.toFixed(1) + " 公里";
    if (route) {
      var legs = [], curLine = route.lines[0], count = 1;
      for (var i = 1; i < route.lines.length; i++) {
        if (route.lines[i] === curLine) count++;
        else { legs.push([curLine, count]); curLine = route.lines[i]; count = 1; }
      }
      legs.push([curLine, count]);
      html += "；乘地铁约 " + route.km.toFixed(1) + " 公里、" +
        (route.path.length - 1) + " 站、换乘 " + route.transfers + " 次（" +
        legs.map(function (leg) {
          var meta = App.lineMeta[leg[0]];
          return esc(meta ? meta.name : leg[0]) + " " + leg[1] + " 站";
        }).join(" → ") + "）。再点任意车站可重新测距。";
    } else {
      html += "；两站之间暂无地铁路径（云巴未纳入测距）。再点任意车站可重新测距。";
    }
    measureHint.innerHTML = html;
    var bounds = new maplibregl.LngLatBounds();
    measurePicks.forEach(function (n) {
      bounds.extend(App.stationsByName[n].geometry.coordinates);
    });
    map.fitBounds(bounds, { padding: 90, duration: 700 });
  }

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
        var show = App.visibleLines.has(ref) &&
          App.lineMeta[ref].opened <= yearLimit;
        map.setLayoutProperty("line-" + ref, "visibility",
          show ? "visible" : "none");
      }
    });
    // Show a station if any of its lines is visible and opened by yearLimit.
    var refs = Array.from(App.visibleLines).filter(function (ref) {
      return App.lineMeta[ref].opened <= yearLimit;
    });
    var filter = refs.length === 0
      ? ["==", ["get", "name"], "__none__"]
      : ["any"].concat(refs.map(function (ref) {
          return ["in", ref, ["get", "lines"]];
        }));
    if (transferOnly) {
      filter = ["all", filter, [">=", ["get", "n_lines"], 2]];
    }
    map.setFilter("stations", filter);
    if (map.getLayer("station-heatmap")) map.setFilter("station-heatmap", filter);
    if (map.getLayer("station-labels")) map.setFilter("station-labels", filter);
    // Transfer mode: size stations by how many lines they serve.
    map.setPaintProperty("stations", "circle-radius", transferOnly
      ? ["interpolate", ["linear"], ["zoom"],
          9, ["+", 2.5, ["*", 1.6, ["get", "n_lines"]]],
          13, ["+", 4, ["*", 2.2, ["get", "n_lines"]]]]
      : ["interpolate", ["linear"], ["zoom"],
          9, ["case", [">=", ["get", "n_lines"], 2], 3, 2],
          13, ["case", [">=", ["get", "n_lines"], 2], 6, 4.5],
          16, ["case", [">=", ["get", "n_lines"], 2], 9, 7]]);
    map.setPaintProperty("stations", "circle-color",
      transferOnly ? "#de7c00" : "#ffffff");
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

  /* ---------- year slider + growth chart ---------- */
  // Verified network-length anchors from the timeline (km).
  var GROWTH = [
    [2004, 20.4], [2011, 177], [2024, 595], [2025, 622.6], [2026, 642.02]
  ];
  function growthAt(year) {
    var km = null;
    GROWTH.forEach(function (pt) { if (pt[0] <= year) km = pt[1]; });
    return km;
  }
  function drawGrowthChart() {
    var W = 1040, H = 190, L = 52, R = 16, T = 18, B = 30;
    var x = function (yr) { return L + (yr - 2004) / 22 * (W - L - R); };
    var y = function (km) { return T + (1 - km / 700) * (H - T - B); };
    var pts = GROWTH.map(function (pt) { return x(pt[0]) + "," + y(pt[1]); }).join(" ");
    var area = "M" + x(2004) + "," + y(0) + " L" +
      GROWTH.map(function (pt) { return x(pt[0]) + "," + y(pt[1]); }).join(" L") +
      " L" + x(2026) + "," + y(0) + " Z";
    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img">' +
      '<path d="' + area + '" fill="rgba(222,124,0,0.13)"/>' +
      '<polyline points="' + pts + '" fill="none" stroke="#de7c00" stroke-width="2.5"/>';
    [0, 200, 400, 600].forEach(function (km) {
      svg += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(km) + '" y2="' + y(km) +
        '" stroke="#e3e6ea"/><text x="' + (L - 8) + '" y="' + (y(km) + 4) +
        '" text-anchor="end" font-size="12" fill="#5b6470">' + km + "</text>";
    });
    GROWTH.forEach(function (pt) {
      svg += '<circle cx="' + x(pt[0]) + '" cy="' + y(pt[1]) + '" r="4" fill="#de7c00"/>' +
        '<text x="' + x(pt[0]) + '" y="' + (y(pt[1]) - 10) +
        '" text-anchor="middle" font-size="12.5" font-weight="600" fill="#1a1d21">' +
        pt[1] + " km</text>" +
        '<text x="' + x(pt[0]) + '" y="' + (H - 8) +
        '" text-anchor="middle" font-size="12" fill="#5b6470">' + pt[0] + "</text>";
    });
    svg += '<line id="growth-cursor" x1="' + x(yearLimit) + '" x2="' + x(yearLimit) +
      '" y1="' + T + '" y2="' + (H - B) + '" stroke="#1a1d21" stroke-dasharray="4 3"/>' +
      '<text x="' + (L - 8) + '" y="' + (T - 6) +
      '" text-anchor="end" font-size="12" fill="#5b6470">公里</text></svg>';
    document.getElementById("growth-chart").innerHTML = svg;
  }

  var yearSlider = document.getElementById("year-slider");
  var yearLabel = document.getElementById("year-label");
  function setYear(year) {
    yearLimit = year;
    yearSlider.value = year;
    var opened = Object.keys(App.lineMeta).filter(function (ref) {
      return ref !== "YB" && App.lineMeta[ref].opened <= year;
    }).length;
    var km = growthAt(year);
    yearLabel.textContent = year + " 年 · " + opened + " 条线" +
      (km ? " · " + km + " 公里" : "");
    drawGrowthChart();
    applyVisibility();
  }
  yearSlider.addEventListener("input", function () {
    setYear(parseInt(yearSlider.value, 10));
  });
  var playTimer = null;
  document.getElementById("year-play").addEventListener("click", function () {
    if (playTimer) {
      clearInterval(playTimer); playTimer = null;
      this.textContent = "▶ 播放";
      return;
    }
    this.textContent = "⏸ 暂停";
    if (yearLimit >= 2026) setYear(2004);
    var btn = this;
    playTimer = setInterval(function () {
      if (yearLimit >= 2026) {
        clearInterval(playTimer); playTimer = null;
        btn.textContent = "▶ 播放";
        return;
      }
      setYear(yearLimit + 1);
    }, 650);
  });
  dataReady.then(function () { setYear(2026); });

  /* ---------- station panel ---------- */
  var panel = document.getElementById("station-panel");
  var panelContent = document.getElementById("panel-content");
  document.getElementById("panel-close").addEventListener("click", function () {
    panel.hidden = true;
  });

  function openStation(name, fly) {
    if (measureMode) { pickMeasureStation(name); return; }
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
      html += '<p class="panel-note">该站详情待补充。目前收录 16 座重点站，之后逐个添加——欢迎在 GitHub 上提 PR。</p>';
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
