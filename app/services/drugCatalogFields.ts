// 安全范围内数字兼容旧接口；超出范围的院方长标识按十进制字符串无损传递。
export type DrugIdentifier = number | string;
// 对照SPD-Z DrugDict完整字段，接口/持久化变更须通过字段契约回归。
export type DrugCatalogFields = {
  pricePerUnit?: number | string | null;
  reEntryAllowed?: boolean | null;
  insuranceMark?: 'INSURANCE' | 'NON_INSURANCE' | 'UNKNOWN' | null;
  id?: DrugIdentifier | null;
  catalogSource?: string | null;
  hisCode?: string | null;
  hospitalDrugCode?: string | null;
  genericName?: string | null;
  tradeName?: string | null;
  dosageForm?: string | null;
  specification?: string | null;
  manufacturer?: string | null;
  approvalNo?: string | null;
  atcCode?: string | null;
  specialFlags?: string | null;
  englishName?: string | null;
  mahAddress?: string | null;
  productionUnit?: string | null;
  productionAddress?: string | null;
  productCategory?: string | null;
  purchaseCategory?: string | null;
  platformItemId?: string | null;
  listingStatus?: string | null;
  listingPricePrep?: number | string | null;
  listingPricePkg?: number | string | null;
  insuranceCategory?: string | null;
  consistencyEvaluation?: string | null;
  referencePreparation?: boolean | null;
  shortageDrugFlag?: boolean | null;
  storageCondition?: string | null;
  prescriptionType?: string | null;
  minDosageUnit?: string | null;
  minPackageQty?: number | null;
  packagingMaterial?: string | null;
  approvalDate?: string | null;
  validityMonths?: number | null;
  minReceiptExpiryDays?: number | null;
  originalApprovalNo?: string | null;
  minSaleUnit?: string | null;
  purchaseUnit?: string | null;
  unitConversion?: string | null;
  distributorName?: string | null;
  contractCode?: string | null;
  supplierId?: DrugIdentifier | null;
  purchasePrice?: number | string | null;
  retailPrice?: number | string | null;
  splitRatio?: number | null;
  splitPolicy?: string | null;
  enabled?: boolean | null;
  deleted?: boolean | null;
  pendingChanges?: string | null;
  deletePending?: boolean | null;
  delistStatus?: string | null;
  delistTrigger?: string | null;
  delistReason?: string | null;
  delistDate?: string | null;
  scheduledSuspendAt?: string | null;
  scheduledSuspendBy?: string | null;
  reentryBanUntil?: string | null;
  supplyExceptionType?: string | null;
  alternativeDrugIds?: string | null;
  vbpContractExpiry?: string | null;
  vbp?: boolean | null;
  nationalNegotiated?: boolean | null;
  temporary?: boolean | null;
  innovative?: boolean | null;
  vbpAnnualQuota?: number | null;
  vbpCompletedQty?: number | null;
  vbpContractStart?: string | null;
  remainingSupplyDays?: number | null;
  exceptionMarkedAt?: string | null;
  exceptionStatus?: string | null;
  approvalStep?: number | null;
  firstTimeAuditStatus?: string | null;
  firstTimeAuditAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};
export const drugFieldLabels: Record<string,string> = {
  insuranceMark:'医保标识',
  "id": "药品ID",
  "hisCode": "HIS编码",
  "hospitalDrugCode": "院内药品编码",
  "genericName": "通用名",
  "tradeName": "商品名",
  "dosageForm": "剂型",
  "specification": "规格",
  "manufacturer": "生产企业",
  "approvalNo": "批准文号",
  "atcCode": "ATC分类",
  "specialFlags": "特殊标识",
  "englishName": "英文名称",
  "mahAddress": "上市许可持有人地址",
  "productionUnit": "生产单位",
  "productionAddress": "生产地址",
  "productCategory": "产品类别",
  "purchaseCategory": "采购类别",
  "platformItemId": "平台品规ID",
  "listingStatus": "挂网状态",
  "listingPricePrep": "挂网价（制剂）",
  "listingPricePkg": "挂网价（包装）",
  "insuranceCategory": "医保类别",
  "consistencyEvaluation": "一致性评价",
  "referencePreparation": "参比制剂",
  "shortageDrugFlag": "短缺药品",
  "storageCondition": "贮藏条件",
  "prescriptionType": "处方类型",
  "minDosageUnit": "最小制剂单位",
  "minPackageQty": "最小包装数量",
  "packagingMaterial": "包装材料",
  "approvalDate": "批准日期",
  "validityMonths": "有效期（月）",
  "minReceiptExpiryDays": "到货最低效期（天）",
  "originalApprovalNo": "原批准文号",
  "minSaleUnit": "最小销售单位",
  "purchaseUnit": "采购单位",
  "unitConversion": "单位换算",
  "distributorName": "配送企业",
  "contractCode": "合同编码",
  "supplierId": "主供应商ID",
  "purchasePrice": "采购价",
  "retailPrice": "零售价",
  "splitRatio": "拆零比",
  "splitPolicy": "拆零策略",
  "enabled": "启用",
  "deleted": "已删除",
  "pendingChanges": "待审修改内容",
  "deletePending": "旧版删除待审标记",
  "delistStatus": "调出停用状态",
  "delistTrigger": "调出停用原因类型",
  "delistReason": "调出停用原因",
  "delistDate": "调出日期",
  "scheduledSuspendAt": "计划停用时间",
  "scheduledSuspendBy": "计划停用发起人",
  "reentryBanUntil": "禁入截止日期",
  "supplyExceptionType": "供应异常类型",
  "alternativeDrugIds": "替代药品ID",
  "vbpContractExpiry": "集采合同到期日",
  "vbp": "集采中选",
  "nationalNegotiated": "国谈药品",
  "temporary": "临时采购",
  "innovative": "创新药",
  "vbpAnnualQuota": "年度集采配额",
  "vbpCompletedQty": "已完成集采量",
  "vbpContractStart": "集采合同开始日",
  "remainingSupplyDays": "剩余供应天数",
  "exceptionMarkedAt": "异常标记时间",
  "exceptionStatus": "异常处理状态",
  "approvalStep": "审批步骤",
  "firstTimeAuditStatus": "首营审核状态",
  "firstTimeAuditAt": "首营审核时间",
  "createdAt": "创建时间",
  "updatedAt": "更新时间",
  "pricePerUnit": "最小单位价格",
  "reEntryAllowed": "允许重新纳入",
  "catalogSource": "目录来源",
  "productCategoryLabel": "产品类别名称"
};
