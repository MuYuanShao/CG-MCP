package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.*;
import org.junit.jupiter.api.*;
import java.util.*;import java.io.*;import java.util.zip.*;import java.nio.charset.StandardCharsets;
import static org.junit.jupiter.api.Assertions.*;import static org.mockito.Mockito.*;
class SelectedDrugExportControllerTest {
 final ObjectMapper json=new ObjectMapper();final DrugRemoteQueryController remote=mock(DrugRemoteQueryController.class);final HunanDrugSource source=mock(HunanDrugSource.class);final AuthContext auth=mock(AuthContext.class);
 final SelectedDrugExportController controller=new SelectedDrugExportController(remote,source,auth,mock(DrugCatalogAccess.class));
 final SelectedDrugExportController.Selection hospital=new SelectedDrugExportController.Selection("HOSPITAL","hospital",46L,null,null,null);
 final SelectedDrugExportController.Selection hunan=new SelectedDrugExportController.Selection("HUNAN",null,null,"000001","目录","test-version");
 @BeforeEach void setup(){when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","test",Set.of("drugs:read","drugs:export"))));}
 @Test void readsFreshRowsFromBothSourcesAndWritesTextCells()throws Exception{
  when(remote.selectedExport("hospital",List.of(46L))).thenReturn(json.readTree("[{\"id\":46,\"genericName\":\"=TEST()\",\"unitConversion\":\"1箱=10盒\",\"pendingChanges\":\"secret\",\"catalogReadOnly\":true}]"));
  when(source.selected("000001","目录","test-version")).thenReturn(json.readTree("{\"platformItemId\":\"000001\",\"genericName\":\"官网&A<药品>\"}"));
  var result=controller.export(new SelectedDrugExportController.Command(List.of(hospital,hunan)));assertEquals(200,result.getStatusCode().value());
  String xml="";try(var zip=new ZipInputStream(new ByteArrayInputStream(result.getBody()),StandardCharsets.UTF_8)){ZipEntry e;while((e=zip.getNextEntry())!=null){String data=new String(zip.readAllBytes(),StandardCharsets.UTF_8);if(e.getName().endsWith("sheet1.xml"))xml=data;}}
  assertTrue(xml.contains("=TEST()"));assertTrue(xml.contains("官网&amp;A&lt;药品&gt;"));assertTrue(xml.contains("000001"));assertTrue(xml.contains("1箱=10盒"));assertFalse(xml.contains("secret"));assertFalse(xml.contains("<f>"));
  assertEquals(3,xml.split("<row>",-1).length-1);
  assertFalse(xml.contains("catalogReadOnly"));
 }
 @Test void failsTheWholeExportIfOneHospitalSelectionIsNoLongerVisible(){when(remote.selectedExport("hospital",List.of(46L))).thenReturn(json.createArrayNode());assertEquals("DRUG_EXPORT_INCOMPLETE",assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(hospital,hunan)))).getCode());verifyNoInteractions(source);}
 @Test void discardsPreparedExportWhenAdministratorRoleIsRevoked()throws Exception{
  when(remote.isCatalogAdministrator()).thenReturn(true,false);
  when(remote.selectedExport("hospital",List.of(46L))).thenReturn(json.readTree("[{\"id\":46,\"catalogReadOnly\":true}]"));
  assertEquals("CATALOG_SCOPE_CHANGED",assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(hospital)))).getCode());
 }
 @Test void requiresReadAndExportEvenForPublicRows(){when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"test","test",Set.of("drugs:read"))));assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(hunan))));verifyNoInteractions(source,remote);}
 @Test void rejectsDuplicateAndOversizeSelectionsBeforeReading(){assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(hunan,hunan))));assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(Collections.nCopies(201,hunan))));verifyNoInteractions(source,remote);}
 @Test void rejectsMixedOrUntrustedIdentityFields(){var invalid=new SelectedDrugExportController.Selection("HUNAN","hospital",46L,"code","目录","test-version");assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(invalid))));verifyNoInteractions(source,remote);}

 @Test void staleSourceSelectionIsRejectedBeforeReadingItsCells(){doThrow(new BusinessException("SOURCE_RECORD_CHANGED","版本变化")).when(source).requirePublishedVersion("test-version");assertEquals("SOURCE_RECORD_CHANGED",assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(hunan)))).getCode());verify(source,never()).selected(anyString(),anyString(),anyString());}
 @Test void sourcePublicationDuringExportDiscardsTheWholeFile()throws Exception{when(source.selected("000001","目录","test-version")).thenReturn(json.createObjectNode().put("platformItemId","000001"));doNothing().doThrow(new BusinessException("SOURCE_RECORD_CHANGED","版本变化")).when(source).requirePublishedVersion("test-version");assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(hunan))));}
 @Test void selectionsFromDifferentSourceVersionsCannotBeCombined(){var other=new SelectedDrugExportController.Selection("HUNAN",null,null,"000002","目录","another-version");assertEquals("SOURCE_RECORD_CHANGED",assertThrows(BusinessException.class,()->controller.export(new SelectedDrugExportController.Command(List.of(hunan,other)))).getCode());verify(source,never()).selected(anyString(),anyString(),anyString());}
}
