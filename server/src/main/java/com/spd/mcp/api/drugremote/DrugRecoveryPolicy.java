package com.spd.mcp.api.drugremote;

import java.util.Arrays;
import java.util.List;

/** 首次失败后的自动回查间隔。成功的业务待审批轮询独立计时。 */
final class DrugRecoveryPolicy {
 static final String RETRY_MINUTES_SQL="1,5,15,30,60";
 static final List<Integer> RETRY_MINUTES=Arrays.stream(RETRY_MINUTES_SQL.split(","))
     .map(Integer::valueOf).toList();
 static final int MAX_RETRIES=RETRY_MINUTES.size();

 private DrugRecoveryPolicy(){}
}
