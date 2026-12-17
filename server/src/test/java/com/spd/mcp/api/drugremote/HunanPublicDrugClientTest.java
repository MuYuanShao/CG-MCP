package com.spd.mcp.api.drugremote;
import org.junit.jupiter.api.*;import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import static org.assertj.core.api.Assertions.*;
class HunanPublicDrugClientTest {
 static String headers(){return "<tr>"+java.util.stream.Stream.of("交易编码","通用名","商品名","剂型","规格","包装数量","生产企业","医保编码","批准文号","挂网价格(元)","目录属性").map(h->"<th>"+h+"</th>").collect(java.util.stream.Collectors.joining())+"</tr>";}

 @Test void keepsFullTitlesEntitiesRawZeroPricesAndAllFormValues(){
  StringBuilder html=new StringBuilder("当前 第 1 页　共 2 页　计 21 条<form><input type=\"hidden\" name=\"__VIEWSTATE\" value=\"a&amp;b\"><input name=\"txtDrugid\" value=\"\"><select name=\"ddlmlType\"><option value=\"0\">全部</option></select><table>"+headers());
  for(int row=0;row<20;row++){html.append("<tr><td>").append(row).append("</td><td title=\"完整药品名称&amp;原文\">完整...</td>");for(int cell=2;cell<11;cell++)html.append("<td>").append(cell==9?"0":"样本").append("</td>");html.append("</tr>");}
  html.append("</table></form>");var result=HunanPublicDrugClient.parse(html.toString());
  assertThat(result.rows()).hasSize(20);assertThat(result.rows().get(0).get("genericName")).isEqualTo("完整药品名称&原文");
  assertThat(result.rows().get(0).get("listingPrice")).isEqualTo("0");assertThat(result.form()).containsEntry("__VIEWSTATE","a&b").containsEntry("txtDrugid","").containsEntry("ddlmlType","0");
 }
 @Test void refusesLoginErrorOrBrokenPagination(){assertThatThrownBy(()->HunanPublicDrugClient.parse("系统检测到非法提交")).isInstanceOf(IllegalArgumentException.class);assertThatThrownBy(()->HunanPublicDrugClient.parse("当前 第 1 页 共 2 页 计 21 条<table></table>")).isInstanceOf(IllegalArgumentException.class);}
 @Test @EnabledIfEnvironmentVariable(named="HUNAN_SOURCE_LIVE",matches="true") void actualPublicPagesHaveDistinctRealRecords()throws Exception{
  var client=new HunanPublicDrugClient();var first=client.fetch(1,java.util.Map.of());var second=client.fetch(2,first.form());var last=client.fetch(first.pages(),second.form());
  assertThat(first.total()).isPositive();assertThat(first.rows()).hasSize(20);assertThat(second.total()).isEqualTo(first.total());assertThat(last.total()).isEqualTo(first.total());assertThat(last.rows()).hasSize(first.total()-(first.pages()-1)*20);
  assertThat(second.rows().get(0).get("platformItemId")).isNotEqualTo(first.rows().get(0).get("platformItemId"));
  java.nio.file.Files.writeString(java.nio.file.Path.of(System.getenv().getOrDefault("HUNAN_SOURCE_EVIDENCE","../output/d01/hunan-java-live-evidence.json")),new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(java.util.Map.of("url",HunanPublicDrugClient.URL,"total",first.total(),"pages",first.pages(),"firstPage",first.rows(),"secondPage",second.rows(),"lastPage",last.rows(),"passed",true)));
 }

 @Test void rejectsReorderedHeadersAndInconsistentPaginationEvenWhenColumnCountIsUnchanged(){
  String rows="<tr>"+java.util.stream.IntStream.range(0,11).mapToObj(i->"<td>TEST-"+i+"</td>").collect(java.util.stream.Collectors.joining())+"</tr>";
  String valid="当前 第 1 页 共 1 页 计 1 条<table>"+headers()+rows+"</table>";
  assertThat(HunanPublicDrugClient.parse(valid).rows()).hasSize(1);
  assertThatThrownBy(()->HunanPublicDrugClient.parse(valid.replace("<th>规格</th>","<th>生产企业</th>"))).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->HunanPublicDrugClient.parse(valid.replace("共 1 页","共 2 页"))).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->HunanPublicDrugClient.parse(valid.replace(rows,rows+rows).replace("计 1 条","计 2 条"))).isInstanceOf(IllegalArgumentException.class);
 }
}
