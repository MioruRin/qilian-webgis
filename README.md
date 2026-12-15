# 祁连山国家公园全过程监控系统 - WebGIS

## 快速开始

### 环境要求
- Windows 10/11
- Python 3.11+（安装时勾选 "Add Python to PATH"）
- 现代浏览器（Chrome/Edge/Firefox）

### 启动步骤

1. **双击 `启动服务.bat`**
   - 脚本会自动检查Python环境、安装依赖、启动服务
   - 浏览器会自动打开 http://localhost:5000

2. **如需外网访问**：双击 `外网共享.bat`
   - 会自动生成一个公网链接（如 https://xxx.trycloudflare.com）
   - 把链接发给别人即可在外网访问

### 手动启动（不用脚本）

```bash
python -m pip install -r requirements.txt
python backend/app.py
```
浏览器打开 http://localhost:5000

## 地形分析工作台

1. 从顶部进入「地形分析」。选择单波段 GeoTIFF，或点击「试用合成山地示例」。文件会发送到当前 Flask 服务处理，不写入项目数据库。合成示例仅用于演示，不代表祁连山实测地形。
2. 选择「地形走廊」，在高程图依次点击起点和终点，调整坡度权重和成本容差，点击「提取走廊」。白点为起点、橙点为终点，青色为走廊，红线为路径。
3. 下载 GeoTIFF 掩膜（走廊内 1、外部 0、无数据 NaN）、PNG 预览或 WGS84 GeoJSON（面和线）。上传的 DEM 结果可以叠加到主地图，在工作台内移除。
4. 选择高程、坡度、坡向、起伏度、地形位置指数 TPI、地形崎岖度 TRI 或山体阴影，点击「计算指标」导出单波段浮点 GeoTIFF。坡向按格网北顺时针表示，平地留空。起伏度、TPI 和 TRI 采用完整 3×3 邻域，边缘留空。

### 计算口径与适用范围

- 单文件最多 64 MiB、1600 万像元。高程单位须为米，按影像 scale 和 offset 转换。需有坐标系，中心纬度在南纬 80° 至北纬 84° 之间，跨度最多 500 km。
- 自动转到研究区中心所在 WGS84 UTM 带，按最近邻重采样至方形网格，长边最多 512 格。所有导出和统计均以该分析网格为准。细小地形和窄障碍可能因降采样丢失，建议先裁剪研究区。
- 坡度采用中心差分，边缘使用单侧差分。每格阻力 = 1 + 坡度权重 × tan²(坡角)。八邻域边成本为平面距离乘两格平均阻力。NoData 不可通行，禁止斜穿缺失角点。
- 从两端分别运行 Dijkstra。若某格到两端的累计成本之和不超过最优成本 × (1 + 容差百分比 / 100)，则纳入走廊。容差非固定缓冲距离。长度为平面折线长，面积为走廊格数乘格网面积。
- 本工具仅考虑地形，未纳入物种习性、保护分区、土地利用或工程限制。未包含水文分析。

从项目根目录运行 `python -m unittest discover -s backend -v` 验证地形计算与接口。

## 系统架构

```
qilian-webgis/
├── 启动服务.bat          ← 双击启动
├── 外网共享.bat          ← 双击生成公网链接
├── cloudflared.exe       ← 内网穿透工具（自动下载）
├── requirements.txt      ← Python依赖
├── backend/
│   ├── app.py            ← Flask后端（API服务）
│   └── data/
│       ├── qilian_webgis.db          ← SQLite数据库（9104条记录）
│       └── vectors/                  ← GeoJSON矢量数据
│           ├── qilian_boundary.geojson    ← 公园边界
│           ├── watersheds.geojson         ← 六大流域
│           ├── monitoring_stations.geojson ← 监测站点
│           ├── wildlife_stations.geojson   ← 野生动物相机点
│           ├── human_activities.geojson   ← 人类活动点
│           ├── endangered_plants.geojson   ← 濒危植物分布
│           ├── rivers.geojson              ← 河流网络
│           ├── ne_provinces.geojson        ← 行政区划
│           ├── ne_roads.geojson            ← 道路网络
│           └── ne_lakes.geojson            ← 湖泊
└── frontend/
    ├── index.html        ← 主页面
    ├── css/style.css     ← 暗色主题样式
    └── js/app.js         ← 七大功能模块逻辑
```

## 功能模块

| 模块 | 功能说明 |
|------|----------|
| 地形分析 | DEM 地形指数、最小成本路径和走廊提取 |
| 首页/一张图 | 卫星底图 + 公园边界/流域/河流/道路/省份矢量叠加 |
| 网格监控 | 按站名、编号和林地类型检索 + 生态系统/人类活动/濒危动植物统计面板 |
| 生态环境 | 8个监测站点 + 气象时序图表 + InVEST 演示入口 |
| 动植物 | 野生动物相机站点 + 濒危植物分布 + 气候情景模拟 |
| 人类活动 | 活动点位检索 + 4级分区统计 + 2013-2019趋势图 |
| 遥感监控 | NDVI 年度统计 + 时间轴 + 降水统计分析 |
| 数据库 | 山/水/林/田/湖/草/沙/冰八类专题图层管理 |

## 技术栈

- **前端**: Leaflet 1.9.4 + ECharts 5.4.3（CDN加载）
- **后端**: Flask + Flask-CORS
- **数据库**: SQLite（无需安装，开箱即用）
- **底图**: Esri World Imagery 卫星影像（在线）
- **穿透**: Cloudflare Tunnel（临时免费）

## 数据库说明

SQLite数据库 `backend/data/qilian_webgis.db` 包含 9104 条记录：

| 数据表 | 记录数 | 内容 |
|--------|--------|------|
| monitoring_stations | 8 | 大野口流域监测站 |
| meteorological_data | 8768 | 2020-2022逐日气象数据 |
| ecosystem_stats | 6 | 区域生态系统面积统计 |
| human_activity_stats | 5 | 人类活动统计 |
| wildlife_species | 17 | 野生动物物种 |
| wildlife_observations | 100 | 野生动物观测记录 |
| endangered_plants | 19 | 濒危植物分布点 |
| ndvi_time_series | 10 | 2013-2022年NDVI数据 |
| precipitation_time_series | 95 | 2000-2018年降水量 |
| human_activity_trends | 28 | 2013-2019分区趋势 |
| remote_sensing_indicators | 48 | 6项遥感指标8年数据 |

## 常见问题

**Q: 启动后浏览器空白？**
A: Leaflet 与 ECharts 已内置。Esri 影像需要联网，离线时可关闭影像使用矢量图和本地分析。

**Q: 公网链接打不开？**
A: Cloudflare临时隧道无SLA保证，可能偶尔断线，关闭后重新运行 `外网共享.bat` 即可。

**Q: 端口5000被占用？**
A: 修改 `backend/app.py` 最后一行的 `port=5000` 为其他端口。

## 地图空间工具

地图右上角展开「空间工具」，可折叠侧栏、关闭在线影像、按监测站名称或编号搜索，或输入 WGS84 经度,纬度。框选时点击两个对角，多边形逐点绘制后点完成。按球面近似计算面积，统计四类全量点位（不受当前图层显示和列表筛选影响），可导出带属性的 GeoJSON。仅适用于本地小区域，不能代替测绘定界。

## 双期 NDVI

遥感监控 → 双期 NDVI。提交前后两期具有坐标系、NoData 定义和相同统计口径的单波段 GeoTIFF，缩放后范围应为 [-1,1]。合计不超过 64 MiB。分析采用前期网格（同 DEM 限制），后期最近邻重投影。卷帘左前右后，颜色统一。差值为后期减前期，统计仅含共同有效区。差值大于阈值标为上升，小于负阈值标为下降，其余为稳定。默认 0.05 仅供演示，需结合产品精度设定。导出浮点差值，非分类编号。项目未附实测栅格。

前端内置 Leaflet 1.9.4 与 ECharts 5.4.3，许可证见 frontend/vendor。首次安装 Python 依赖需要联网。

![地形分析示例](docs/terrain-demo.png)

## 全景地图与光谱探针

首页左栏「波段与指数」可直接载入模拟示例，或上传最多 16 波段、1600 万像元、64 MiB 的带坐标 GeoTIFF。文件提交至当前 Flask 服务。默认顺序为蓝、绿、红、近红外、短波红外 1 和 2，务必按实际文件修改对应关系。应用文件自带 scale 和 offset，建议使用 0–1 反射率。按最近邻投影为 Web Mercator，分析长边最多 512 格。探针读取分析网格，不等同于原始分辨率取样。单波段按最小最大值拉伸，指数颜色截取 −1 至 1，探针仍显示计算值。开关独立，最后开启的栅格置顶，可调透明度。点击右下角标签清除所有栅格，Esc 退出探针。

内置本地高程和晕渲来自 [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) Terrarium 第 7 级，约 1 km 采样，详见 [数据署名](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。仅供区域概览。光谱与双期变化示例以高程构造，非实测，不能用于科研结论。

![全景地图](docs/atlas.png)
![光谱探针](docs/probe.png)
