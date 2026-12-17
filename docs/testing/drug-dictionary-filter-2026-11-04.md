# 字典显示和范围筛选阶段

- SPD只读Repository/Controller新增剂型及产品类别筛选，列表和count共用过滤条件，并置于只读事务。
- 产品类别名称来自sys_dict_item，历史停用字典仍可显示名称。选项仅取当前供应商目录出现的值，不返回全院业务目录。
- MCP仅传递筛选参数；前端新增筛选、重置，切换医院清空筛选，筛选改变重置页码，详情显示数据库字典名称。
- 文件：SPD McpDrugReadRepository.java、McpDrugReadController.java；CG DrugRemoteQueryController.java、DrugRemoteManagement.tsx、services/drugRemote.ts。
- SPD编译、前端类型检查/构建通过。MCP专项测试首次因JVM动态代理附加失败而未执行，显式-javaagent重跑后两项通过，未修改业务代码规避测试。
- 真实数据库只读验证：supplierId23、product_category CHEMICAL范围返回49和50两条，字典名化学药品。
- 新接口端到端与浏览器筛选测试尚待双端重启；不能将SQL核对等同于端到端通过。output/check-drug-settings.mjs已补入类别筛选2条和中文详情断言，待重启执行。

## 重启后的真实验收

- testMCP经MCP查询CHEMICAL，pageSize=1，第1页49，第2页50，两页total均为2。
- TCM类别返回total=0；不存在的剂型返回total=0。
- 商品名关键字testMCP-TEST-ONLY-02仅返回49，total=1。
- 详情49的productCategoryLabel为化学药品；metadata真实选项为code CHEMICAL、label化学药品、enabled true。
- Edge真实页面类别筛选显示共2条，详情药品02和化学药品中文均断言通过；管理员原值保存及供应商不显示管理入口回归通过。
- 本轮操作未修改药品、字典或授权范围，管理配置保存仅重写原值。
