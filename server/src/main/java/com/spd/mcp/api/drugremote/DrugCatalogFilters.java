package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.common.BusinessException;
import java.util.*;

/** 两种目录共用的可组合筛选；空值表示不限制，不推断缺失的来源属性。 */
public record DrugCatalogFilters(String manufacturer, String approvalNo, String insuranceCode,
    String dosageForm, String specification, String state) {
  public static final DrugCatalogFilters EMPTY = new DrugCatalogFilters("", "", "", "", "", "ALL");

  public DrugCatalogFilters {
    manufacturer = clean(manufacturer); approvalNo = clean(approvalNo);
    insuranceCode = clean(insuranceCode); dosageForm = clean(dosageForm); specification = clean(specification);
    state = state == null || state.isBlank() ? "ALL" : state.trim();
  }

  public void validate() {
    if (List.of(manufacturer,approvalNo,insuranceCode,specification).stream().anyMatch(v->v.length()>100)
        ||dosageForm.length()>64||!Set.of("ALL","ENABLED","DISABLED","REFERENCE").contains(state))
      throw new BusinessException("CATALOG_QUERY_INVALID", "药品筛选条件无效或超过长度限制");
  }

  private static String clean(String value) {
    String result = value == null ? "" : value.trim();
    return result;
  }

  public Map<String, String> parameters() {
    var values = new LinkedHashMap<String, String>();
    values.put("manufacturer", manufacturer); values.put("approvalNo", approvalNo);
    values.put("insuranceCode", insuranceCode); values.put("dosageForm", dosageForm);
    values.put("specification", specification); values.put("state", state.equals("ALL") ? "" : state);
    values.values().removeIf(String::isEmpty);
    return values;
  }
  public boolean isEmpty() { return parameters().isEmpty(); }
}
