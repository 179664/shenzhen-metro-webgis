# 深圳地铁 WebGIS

深圳地铁全网线路与站点的交互地图：发展时间轴、17 条线路一览、13 号线专题、8 座重点车站详情。纯静态站点，无构建工具，适合直接用 GitHub Pages 部署。

![深圳地铁 WebGIS](assets/screenshot.png)


## 功能

- **全网地图**：17 条地铁线路（含 6 号线支线）+ 坪山云巴 1 号线，按各线标识色绘制；351 座地铁车站全部可点击，换乘站以大圆点区分。
- **线路筛选**：点击线路标签显示/隐藏单条线路；点击线路一览表中的一行，只看该线。
- **车站搜索**：输入站名定位并打开信息面板。
- **重点站详情**：罗湖、福田、岗厦北、车公庙、深圳北站、深圳湾口岸、上屋、李松蓢 8 座站有特点/接驳设施/周边可达详情（地图上以橙色描边标出）；其余站点显示站名、所属线路与出入口数，详情逐个补充中。
- **13 号线专题**：三段开通序列逐站列出（含暂未开通的西丽高铁站），点击站名在地图上定位。
- **发展时间轴**：1983 年规划预留到 2026 年 13 号线全线贯通、642.02 公里。

## 站数口径（重要）

各来源的深圳地铁站数不一致，本站以**实际绘制数量**为准：

| 口径 | 数量 | 说明 |
| --- | --- | --- |
| 本站地图绘制 | **351 座** | 按站名去重，换乘站只画一个点；另含坪山云巴 11 站（其中坪山中心与 14 号线共站） |
| 按线累计 | 433 站次 | 换乘站按线重复计数；2、8 号线贯通段的莲塘站只计一次则为 432，与英文维基百科口径一致 |
| 中文维基百科 | 452 座 | 统计方法不同，本站页脚与时间轴中引用该口径时已注明 |

## 数据来源与协议

- **线路几何与站点坐标**：[OpenStreetMap](https://www.openstreetmap.org/copyright) 数据，经 [Metroteca](https://metroteca.com/en/licenses/) 整理为 GeoJSON 后由 `scripts/fetch_data.py` 处理。数据协议为 **ODbL 1.0**，再分发衍生数据库须同协议并署名 © OpenStreetMap contributors。
- **网站底图**：[OpenFreeMap](https://openfreemap.org) Positron 风格矢量瓦片（免 API key），底图数据 © OpenStreetMap contributors。
- **README 配图底图**：`assets/screenshot.png` 以 Esri World Light Gray Canvas 为底（Sources: Esri, HERE, Garmin, © OpenStreetMap contributors，图内右下角已标注），线路与站点为本项目 OSM 数据绘制。
- **线网规模、里程、通车年表**：维基百科「深圳地铁」「深圳地铁13号线」条目（快照 2026-11-26）；13 号线二期北段开通信息另据 UTravel 报道核对。
- **代码**：MIT（见 `LICENSE`）。代码与数据协议分开：代码 MIT，`data/` 下的地理数据 ODbL。

本站为个人学习性质的 WebGIS 练习作品，非深圳地铁官方页面；乘车请以官方公告为准。

## 项目结构

```
shenzhen-metro-webgis/
├── index.html               # 单页入口
├── css/style.css
├── js/
│   ├── map.js               # 地图、线路筛选、搜索、站点面板
│   ├── timeline.js          # 线路一览表、13 号线专题、发展时间轴
│   └── stations.js          # 重点站详情卡片
├── data/
│   ├── lines.geojson        # 17 条地铁线 + 坪山云巴几何与属性
│   ├── stations.geojson     # 361 个站点点位（351 地铁 + 10 云巴独有）
│   ├── timeline.json        # 发展时间轴与 13 号线序列
│   └── station-details.json # 8 座重点站详情，按站名索引
├── scripts/
│   └── fetch_data.py        # 数据下载与处理（可复现）
├── assets/                  # 截图等
├── README.md
└── LICENSE
```

## 本地预览

页面用 `fetch` 加载 `data/` 下的 JSON，直接双击 `index.html`（file://）会被浏览器拦截，请起一个本地服务器：

```bash
python3 -m http.server 8000
# 打开 http://localhost:8000
```

## 部署到 GitHub Pages

1. 在 GitHub 新建仓库（例如 `shenzhen-metro-webgis`），把本项目全部文件推送上去：
   ```bash
   git init
   git add .
   git commit -m "深圳地铁 WebGIS 第一版"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/shenzhen-metro-webgis.git
   git push -u origin main
   ```
2. 仓库页面 → **Settings → Pages** → Source 选 **Deploy from a branch**，Branch 选 `main`、目录选 `/ (root)`，保存。
3. 等一两分钟，访问 `https://<你的用户名>.github.io/shenzhen-metro-webgis/`。
4. （可选）国内访问 GitHub Pages 有时偏慢，可把同一仓库连到 Cloudflare Pages 做镜像，代码只维护一份。

## 更新数据

新线开通或 OSM 数据更新后：

```bash
python3 scripts/fetch_data.py
```

脚本会从 Metroteca 重新下载深圳的 stations/lines GeoJSON，并做三件处理：把 OSM 的「2&8 号线」贯通路线在莲塘站拆成 2 号线与 8 号线、合并同名换乘站的重复点位、剔除无线路归属的未开通/施工对象，最后打印站数核对结果。新线开通时记得同步更新脚本里的 `LINE_META`（里程、站数、首通年）和 `data/timeline.json`。

给新站点加详情：在 `data/station-details.json` 里按站名添加条目（`district` / `lines` / `features` / `facilities` / `nearby`），并把站名加进 `scripts/fetch_data.py` 的 `DETAIL_STATIONS` 后重跑脚本（或直接把 `data/stations.geojson` 中该站的 `has_detail` 改为 `true`）。

## 已知限制

- 站点坐标与线路几何来自 OpenStreetMap，个别站点位置可能与实际站厅有偏差；西丽高铁站暂未开通，未绘制点位，仅在 13 号线序列中标注。
- 底图与地图库（MapLibre GL）从 CDN 加载，离线环境下地图不可用。
- GitHub Pages 与 OpenFreeMap 在国内网络的加载速度未经实测。

<!-- 维护说明：本仓库后续更新由 YUI（Muse）协助推送，2026-12-28 写入权限验证。 -->
