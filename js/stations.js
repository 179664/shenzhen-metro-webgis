/* Key-station detail cards (data/station-details.json). */
(function () {
  "use strict";
  var App = window.App;
  var esc = App.esc;

  // Display order follows the v1 page: two border stations, two high-speed
  // rail hubs, two four-line interchanges, the phase joint, the new terminus.
  var ORDER = ["罗湖", "福田", "岗厦北", "车公庙", "深圳北站",
               "深圳湾口岸", "上屋", "李松蓢",
               "后海", "大剧院", "布吉", "前海湾",
               "机场东", "世界之窗", "老街", "小梅沙"];

  App.dataReady.then(function () {
    var box = document.getElementById("station-cards");
    ORDER.forEach(function (name) {
      var d = App.details[name];
      if (!d) return;
      var card = document.createElement("article");
      card.className = "station-card";
      card.innerHTML =
        "<h3>" + esc(name) + "站</h3>" +
        '<p class="card-meta">' + esc(d.district) + "</p>" +
        '<div class="panel-badges">' + d.lines.map(App.lineBadge).join("") + "</div>" +
        section("车站特点", d.features) +
        section("接驳与设施", d.facilities) +
        section("周边可达", d.nearby) +
        '<div class="card-locate"><button type="button">在地图上定位</button></div>';
      card.querySelector("button").addEventListener("click", function () {
        document.getElementById("map-section").scrollIntoView({ behavior: "smooth" });
        App.openStation(name, true);
      });
      box.appendChild(card);
    });
  });

  function section(title, text) {
    if (!text) return "";
    return '<div class="panel-section"><h4>' + esc(title) + "</h4><p>" +
      esc(text) + "</p></div>";
  }
})();
