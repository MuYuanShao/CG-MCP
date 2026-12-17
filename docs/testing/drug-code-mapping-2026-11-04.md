# 受权编码映射阶段

新增SPD GET /api/v1/integration/mcp/drugs/{id}/code-mappings、MCP GET /api/spd-instances/{instanceId}/drugs/{drugId}/code-mappings。

SPD每次先校验签名/双端身份绑定及药品可见性，编码SQL重复限定供应关系。未授权与不存在返回404；无映射返回空数组。只返回代表追溯码、GTIN、本位码、国家药品标识码、医保编码及版本/状态，不返回患者、库存或内部变更原因。查询超过200条明确报错，不静默截断。

前端详情独立显示编码加载、错误重试、无记录与未维护字段，弹窗允许滚动。不将代表追溯码展示为实物库存。

文件变更：SPD McpDrugReadRepository.java、McpDrugReadController.java；MCP DrugRemoteQueryController.java；前端DrugRemoteManagement.tsx及services/drugRemote.ts。

SPD编译、前端类型检查及构建通过。首次默认Node检查内存不足，使用显式堆上限检查通过。MCP首次测试子JVM因本机native memory不足退出；仅为本次测试限制Maven堆256MB、测试堆128MB重跑，命令成功，两项通过，未修改应用内存配置。

本轮未新增或修改任何编码业务数据。新接口真实授权/越权及页面编码断言已准备，尚待双端重启后执行；不宣称已端到端通过。

## 重启后验证

- MCP testMCP查询48、49、50的code-mappings均200，data=[]，与尚未维护编码的实际状态一致。
- 未授权药品1及不存在药品999999均404，不暴露编码。
- Edge真实页面验证药品02详情中文、编码接口成功与编码区显示；截图确认空态为“SPD尚未维护该药品的编码映射”。
- 浏览器首次检查供应商页面白屏，顺序释放已完成管理员上下文后重跑成功，未修改业务页面规避。
- 尚未用真实非空编码记录验证各字段展示；本轮不新增或伪造药品监管编码。
