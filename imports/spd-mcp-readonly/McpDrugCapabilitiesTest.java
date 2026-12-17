package com.zlspd.trace.integration.mcp;

import jakarta.persistence.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 能力数据只从当前绑定查询，验证布尔驱动返回及无范围时拒绝。 */
class McpDrugCapabilitiesTest {
    private McpDrugReadRepository repository(List<Object[]> rows){
        var em=mock(EntityManager.class);var query=mock(Query.class);
        when(em.createNativeQuery(anyString())).thenReturn(query);when(query.setParameter(anyString(),any())).thenReturn(query);when(query.getResultList()).thenReturn(rows);
        var repository=new McpDrugReadRepository();ReflectionTestUtils.setField(repository,"em",em);return repository;
    }
    @Test void returnsOnlyBooleanCapabilityFields(){
        var result=repository(Collections.singletonList(new Object[]{1,true,0,null})).capabilities("test",1,1003,23);
        assertEquals(Map.of("read",true,"submit",true,"contractUpload",false,"export",false),result);
    }
    @Test void missingBindingIsDenied(){assertEquals(403,assertThrows(ResponseStatusException.class,()->repository(List.of()).capabilities("test",1,1003,23)).getStatusCode().value());}
    @Test void ambiguousBindingIsDenied(){assertThrows(ResponseStatusException.class,()->repository(List.of(new Object[]{1,1,1,1},new Object[]{1,1,1,1})).capabilities("test",1,1003,23));}
}
