-- 仅供本机补货联调的独立非临床主数据；采购单、审批、证照文件及合同全部走正常接口。
-- 调用方替换 {{code}} / {{name}} 为已转义SQL字符串，结束后按生成主键清理。
INSERT INTO drug_dict(his_code,hospital_drug_code,generic_name,specification,min_sale_unit,
 purchase_price,retail_price,enabled,first_time_audit_status)
VALUES({{code}},{{code}},{{name}},'TEST-INVALID-NONCLINICAL','盒',10,10,1,'APPROVED');
SELECT JSON_OBJECT('drugId',LAST_INSERT_ID());
