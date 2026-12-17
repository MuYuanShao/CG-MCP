package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.common.BusinessException;
import java.net.URI;
import java.util.Arrays;
import org.springframework.core.env.Environment;

/** 对保存配置和发起请求使用同一部署白名单。 */
final class DrugApiAddress {
  static final String PROPERTY = "app.drug-remote.allowed-bases";
  static final String DEFAULT_BASES = "http://localhost:8080,http://127.0.0.1:8080";

  private DrugApiAddress() {}

  static String requireAllowed(String base, Environment environment) {
    return requireAllowed(base, environment.getProperty(PROPERTY, DEFAULT_BASES));
  }

  static String requireAllowed(String base, String allowedBases) {
    URI uri;
    try {
      uri = URI.create(base);
    } catch (IllegalArgumentException e) {
      throw new BusinessException("DRUG_API_URL_INVALID", "药品接口地址无效");
    }
    if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
        || uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null
        || Arrays.stream(allowedBases.split(",")).map(String::trim).noneMatch(base::equals)) {
      throw new BusinessException("DRUG_API_URL_NOT_ALLOWED", "药品接口地址不在部署白名单中");
    }
    return base;
  }
}
