# D01 药品双来源与统一目录：实施及验收

2026-11-25（Asia/Shanghai），对应PRD第6节。状态：已完成开发及自动验收；日常MCP后端须正常重启加载新版。正式医院上线签认、D02申报和院方审批独立跟踪。

## 本轮交付

既有湖南公开参考及医院正式目录汇总保留：无医院前置选择，AND筛选、分页、跨来源/跨页选择、完整详情、管理员全量及供应商隔离。新增医院详情编码映射，展示追溯/GTIN/国家药品/NMPA/医保编码和非医保标记、状态、版本，不用院内编码猜测官方编码。

同步在11个官方表头及顺序、分页总数/页数、每页及尾页数量、重复品规身份全部符合契约时继续；格式变化、重复、总量改变或存储失败停止本轮，旧完整发布版本继续可见。同步周期仍为1小时至30天，调整周期会按数据库时钟重算下次计划，暂停保留进度，异常后“同步招采子平台”按新轮重新读取，不拼接失败版本。

租约使用数据库时钟，获取租约与读回归同一事务。网络请求在数据库行锁外执行；提交时锁定并核实原租约/活动轮次/页码/暂停状态，失去租约或被暂停的任务不写页。整页记录、进度、完成标记、发布指针在同一事务中提交。通过独立库CHECK故障注入确认，发布最后一步失败会回滚该页、进度及COMPLETE状态，不保留半轮发布。

公开来源导出Selection新增publishedRunId（来自实际列表行）。同批必须同一版本；服务端在读取前后检查当前发布版本，始终按冻结版本读取。任何陈旧/混合版本整体失败，前端清空旧选择；账号或权限改变时卸载旧工作区并取消下载。医院导出继续按选中ID实时逐条授权，不增加其他企业权限。

目录、参考查询/状态、导出、同步管理/投递状态逐请求复核当前账号/角色权限，不依赖旧登录声明。主表展示最后完整版本数量及发布时间；未完整发布、同步中、暂停、失败均有明确提示。官网原价0原样保留，不改为采购价或认定免费药；缺医保编码标记待确认。

## 接口兼容与使用

- GET /api/drug-catalog 返回 sourcePublishedRunId；HUNAN行增加 publishedRunId。
- POST /api/drug-catalog/export 的HUNAN选择必须带该publishedRunId。旧页面未提供或记录版本变化需刷新后重新勾选；HOSPITAL选择不填写该字段。
- GET /api/drug-sources/hunan/status 增加 publishedRows、publishedAt、nextRunAt、activeRunId、syncState、lastErrorCode，lastError为用户可读原因；syncState包括WAITING、SCHEDULED、RUNNING、PAUSED、FAILED。
- 同步设置与触发权限为当前有效drugs:read和integration:manage，供应商不可修改全局设置；读目录需当前drugs:read，导出还需drugs:export。

无需本轮数据库迁移。新版仍使用既有V42/V43技术表。

## 验收及证据

| 层次 | 结果 | 证据 |
|---|---|---|
| MCP编译及后端回归 | 54项通过，无跳过；含随机独立MySQL和签名通知 | output/d01/mcp-compile.log、java-tests.log、java-tests-cleanup.json |
| 真实官网解析 | 首页/第二页/末页11字段及完整值、分页一致，1598页/31946条 | output/d01/hunan-java-live-evidence.json；用户指定官网公开URL |
| MCP页面回归 | 33项通过（D01 18及D00 15） | output/d01/ui-tests.log |
| 全量静态及构建 | TypeScript与生产构建通过 | output/d01/mcp-typecheck.log、mcp-build.log |
| 双端真实API/浏览器 | 管理员54医院品规、testMCP 9、湖南31946；筛选/详情/映射/管理员只读/窄屏；有效版本导出成功，陈旧版本409，供应商修改同步403，无页面脚本错误 | output/d01/browser-evidence.json；catalog-admin/supplier及mobile截图 |
| 环境清理 | 临时MCP及预览结束，18081/18173释放；原五端口及PID未变 | output/d01/cleanup.json |

官网抽查为三页，不是本轮重新下载全部31946条；当前完整版本为既有全量采集且已发布快照。公开查询页不等同需要登录的业务平台全量目录。参考数据不自动进入医院正式目录，后续变化仍以提醒/编辑审批受理，不能直接覆盖正式药品。

本轮只修改MCP，不新增正式药品或院方审批测试单，不触发共享库全量重采，也不改变共享同步周期；真实导出会按前端规范记录操作日志。隔离库/用户结束后清理，验收备用进程禁用后台调度。测试代理使用日常受信任前端Origin，未修改项目CORS配置。
