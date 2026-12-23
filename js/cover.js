(function () {
  "use strict";

  var data = window.HANGEUL_KG;
  if (!data) return;

  var stats = data.STATS;
  var example = data.byId("gr-neundeodo");
  var values = {
    "f-node": stats.nodes,
    "f-node2": stats.nodes,
    "f-edge": stats.edges,
    "f-lesson": stats.lessons,
    "f-domain": stats.domains,
    "foot-stat": stats.nodes + " 个知识点 · " + stats.edges + " 条先修关系 · " + stats.lessons + " 个站内课时",
    "tier-note": "前两层有 " + stats.srcBook + " 个知识点参考《延世韩国语》1–2 册目录。后四层有 " +
      stats.srcTopik + " 个知识点参考 TOPIK 难度，具体教材课次待复核。"
  };
  if (example) values["f-demo"] = example.rel;
  Object.entries(values).forEach(function (entry) {
    document.getElementById(entry[0]).textContent = entry[1];
  });

  var tiers = document.getElementById("tiers-list");
  data.LEVELS.forEach(function (level) {
    var row = document.createElement("li");
    var rank = document.createElement("span");
    var description = document.createElement("span");
    var origin = document.createElement("span");
    var count = document.createElement("span");
    row.className = "tier";
    rank.className = "tier-rank";
    rank.lang = "ko";
    rank.textContent = level.label;
    description.className = "tier-desc";
    description.textContent = level.desc;
    origin.className = "tier-origin";
    origin.textContent = level.id < 2 ? level.book + " · 目录参考" : "TOPIK 难度参考";
    count.className = "tier-n";
    count.textContent = level.count + " 点";
    row.append(rank, description, origin, count);
    tiers.appendChild(row);
  });
})();
