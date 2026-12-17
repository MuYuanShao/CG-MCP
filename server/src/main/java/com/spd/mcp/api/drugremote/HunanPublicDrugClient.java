package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.*;import java.net.http.*;import java.nio.charset.StandardCharsets;import java.time.Duration;
import java.util.*;import java.util.regex.*;
import javax.net.ssl.*;import java.security.KeyStore;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

/** 仅使用官网公开表单及正常分页协议，不处理账号、验证码或CA。 */
@Component
public class HunanPublicDrugClient {
  static final String URL="https://yycg.hnsggzy.com/HomePage/DrugInformationQuery.aspx";
  private final HttpClient http;
  public HunanPublicDrugClient() {
    var builder=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER)
      .cookieHandler(new CookieManager(null,CookiePolicy.ACCEPT_ORIGINAL_SERVER));
    // 本机遵循Windows受信任根；不关闭证书或主机名校验。容器使用JVM标准信任库。
    try{
      KeyStore roots=null;
      if(System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("windows")){roots=KeyStore.getInstance("Windows-ROOT");roots.load(null,null);}
      var factory=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());factory.init(roots);
      // 官网漏发中间证书。只补充已由系统验证的公开中间链，不将其提升为信任根。
      var anchors=new java.util.HashSet<java.security.cert.TrustAnchor>();
      for(var tm:factory.getTrustManagers())if(tm instanceof X509TrustManager x)for(var cert:x.getAcceptedIssuers())anchors.add(new java.security.cert.TrustAnchor(cert,null));
      var params=new java.security.cert.PKIXBuilderParameters(anchors,new java.security.cert.X509CertSelector());params.setRevocationEnabled(false);
      try(var input=HunanPublicDrugClient.class.getResourceAsStream("/certs/hunan-public-intermediates.pem")){
        if(input!=null){var certificates=java.security.cert.CertificateFactory.getInstance("X.509").generateCertificates(input);params.addCertStore(java.security.cert.CertStore.getInstance("Collection",new java.security.cert.CollectionCertStoreParameters(certificates)));}
      }
      factory=TrustManagerFactory.getInstance("PKIX");factory.init(new CertPathTrustManagerParameters(params));
      SSLContext ssl=SSLContext.getInstance("TLS");ssl.init(null,factory.getTrustManagers(),null);builder.sslContext(ssl);
    }catch(Exception e){throw new IllegalStateException("无法加载受信任证书链",e);}
    http=builder.build();
  }
  public record Page(int page,int pages,int total,List<Map<String,String>> rows,Map<String,String> form){}
  Page fetch(int page,Map<String,String> form)throws Exception{
    var request=HttpRequest.newBuilder(URI.create(URL)).timeout(Duration.ofSeconds(30)).header("Referer",URL);
    if(page==1||form.isEmpty())request.GET();else{
      var fields=new LinkedHashMap<>(form);fields.put("__EVENTTARGET","pager1");fields.put("__EVENTARGUMENT",String.valueOf(page));
      String body=fields.entrySet().stream().map(e->encode(e.getKey())+"="+encode(e.getValue())).collect(java.util.stream.Collectors.joining("&"));
      request.header("Content-Type","application/x-www-form-urlencoded").POST(HttpRequest.BodyPublishers.ofString(body));
    }
    var response=DrugBoundedResponse.send(http,request.build());
    if(response.statusCode()!=200)throw new IllegalStateException("官网未返回正常查询页");
    var media=org.springframework.http.MediaType.parseMediaType(response.headers().firstValue("Content-Type").orElse("text/html;charset=UTF-8"));
    var charset=media.getCharset()==null?StandardCharsets.UTF_8:media.getCharset();
    Page result;
    try{result=parse(new String(response.body(),charset));}catch(IllegalArgumentException error){throw new IllegalStateException("官网第"+page+"页响应无法识别，Content-Type="+response.headers().firstValue("Content-Type").orElse("未提供"),error);}
    if(result.page()!=page)throw new IllegalStateException("官网页码不一致");return result;
  }
  private static String encode(String value){return URLEncoder.encode(value,StandardCharsets.UTF_8);}
  private static List<String> matches(String regex,String html){var out=new ArrayList<String>();var matcher=Pattern.compile(regex,Pattern.CASE_INSENSITIVE|Pattern.DOTALL).matcher(html);while(matcher.find())out.add(matcher.group());return out;}
  private static String attr(String tag,String key){var m=Pattern.compile("\\b"+key+"\\s*=\\s*([\"'])(.*?)\\1",Pattern.CASE_INSENSITIVE|Pattern.DOTALL).matcher(tag);return m.find()?HtmlUtils.htmlUnescape(m.group(2)):null;}
  private static String text(String value){return HtmlUtils.htmlUnescape(value.replaceAll("(?s)<[^>]+>","")).trim();}
  static Page parse(String html){
    var count=Pattern.compile("当前\\s*第\\s*(\\d+)\\s*页\\s*共\\s*(\\d+)\\s*页\\s*计\\s*(\\d+)\\s*条",Pattern.UNICODE_CHARACTER_CLASS).matcher(text(html));
    if(!count.find())throw new IllegalArgumentException("官网分页标识缺失，停止同步");
    int page=Integer.parseInt(count.group(1)),pages=Integer.parseInt(count.group(2)),total=Integer.parseInt(count.group(3));
    if(page<1||total<1||pages!=(total+19L)/20||page>pages)throw new IllegalArgumentException("官网分页总数与页码不一致，停止同步");
    List<String> expected=List.of("交易编码","通用名","商品名","剂型","规格","包装数量","生产企业","医保编码","批准文号","挂网价格(元)","目录属性");
    List<String> headers=matches("<th\\b[^>]*>.*?</th>",html).stream().map(HunanPublicDrugClient::text).map(v->v.replaceAll("[\\s\u00a0\u3000]","").replace('（','(').replace('）',')')).toList();
    if(!headers.equals(expected))throw new IllegalArgumentException("官网药品字段名称或顺序变化，停止同步，避免错位入库");
    var rows=new ArrayList<Map<String,String>>();
    String[] names={"platformItemId","genericName","tradeName","dosageForm","specification","minPackageQty","manufacturer","insuranceCode","approvalNo","listingPrice","catalogCategory"};
    for(String tr:matches("<tr\\b[^>]*>.*?</tr>",html)){
      var cells=matches("<td\\b[^>]*>.*?</td>",tr);if(cells.size()!=11)continue;
      Map<String,String> row=new LinkedHashMap<>();for(int i=0;i<names.length;i++){String full=attr(cells.get(i).substring(0,cells.get(i).indexOf('>')+1),"title");row.put(names[i],full==null?text(cells.get(i)):full);}
      if(row.get("platformItemId").isBlank()||row.get("genericName").isBlank())throw new IllegalArgumentException("官网品规身份缺失");rows.add(row);
    }
    if(rows.size()!=Math.min(20,total-(page-1)*20))throw new IllegalArgumentException("官网字段或行数变化，停止同步");
    Set<String> keys=new HashSet<>();for(var row:rows)if(!keys.add(row.get("platformItemId")+"\n"+row.get("catalogCategory")))throw new IllegalArgumentException("官网单页存在重复品规身份，停止同步");
    Map<String,String> form=new LinkedHashMap<>();
    for(String tag:matches("<input\\b[^>]*>",html)){String name=attr(tag,"name"),type=attr(tag,"type");if(name!=null&&!Set.of("submit","button").contains(type==null?"":type.toLowerCase(Locale.ROOT)))form.put(name,Objects.toString(attr(tag,"value"),""));}
    for(String tag:matches("<select\\b[^>]*>.*?</select>",html)){String name=attr(tag,"name");if(name==null)continue;var options=matches("<option\\b[^>]*>",tag);if(!options.isEmpty()){String option=options.stream().filter(t->t.toLowerCase(Locale.ROOT).contains("selected")).findFirst().orElse(options.get(0));form.put(name,Objects.toString(attr(option,"value"),""));}}
    return new Page(page,pages,total,rows,form);
  }
}
