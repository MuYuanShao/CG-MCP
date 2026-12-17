package com.zlspd.trace.integration.mcp;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManagerFactory;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.stream.LongStream;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.annotation.*;
import org.springframework.core.env.MapPropertySource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.EnableTransactionManagement;

/** 真实 SPD 控制器、签名校验和 JPA 仓储，使用专用 MySQL 测试库。 */
@EnabledIfEnvironmentVariable(named = "MCP_PAGE_DATABASE", matches = "mcp_page_[a-f0-9]{12}")
class McpDrugPaginationLiveTest {
    private static final String ROOT = "/api/v1/integration/mcp/drugs";
    private static final String SECRET = UUID.randomUUID().toString();
    private final ObjectMapper json = new ObjectMapper();

    @Configuration
    @EnableTransactionManagement
    @Import({McpDrugReadRepository.class, McpRequestAuthorization.class, McpDrugReadController.class})
    static class Beans {
        @Bean
        DataSource dataSource() {
            String database = System.getenv("MCP_PAGE_DATABASE");
            if (database == null || !database.matches("mcp_page_[a-f0-9]{12}")) {
                throw new IllegalStateException("Dedicated pagination database required");
            }
            int port = Integer.parseInt(System.getenv("MCP_PAGE_PORT"));
            return new DriverManagerDataSource("jdbc:mysql://127.0.0.1:" + port + "/" + database
                    + "?allowPublicKeyRetrieval=true&useSSL=false", database, System.getenv("MCP_PAGE_PASSWORD"));
        }

        @Bean
        LocalContainerEntityManagerFactoryBean entityManagerFactory(DataSource source) {
            var factory = new LocalContainerEntityManagerFactoryBean();
            factory.setDataSource(source);
            factory.setPackagesToScan("com.zlspd.trace.integration.mcp");
            factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
            factory.setJpaPropertyMap(Map.of("hibernate.hbm2ddl.auto", "none"));
            return factory;
        }

        @Bean
        JpaTransactionManager transactionManager(EntityManagerFactory factory) {
            return new JpaTransactionManager(factory);
        }
    }

    @Test
    void paginatesTwelveAuthorizedDrugsAndRejectsHiddenRecords() throws Exception {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().getPropertySources().addFirst(
                    new MapPropertySource("pagination-fixture", Map.of("SPD_DRUG_PAGE_TEST", SECRET)));
            context.register(Beans.class);
            context.refresh();
            seed(new JdbcTemplate(context.getBean(DataSource.class)));
            MockMvc mvc = MockMvcBuilders.standaloneSetup(context.getBean(McpDrugReadController.class)).build();
            var ids = new ArrayList<Long>();
            for (int page = 0; page < 4; page++) {
                JsonNode data = page(mvc, "?page=" + page + "&size=5");
                assertEquals(12, data.path("totalElements").asInt());
                assertEquals(new int[] {5, 5, 2, 0}[page], data.path("content").size());
                data.path("content").forEach(row -> ids.add(row.path("id").asLong()));
            }
            assertEquals(LongStream.rangeClosed(1, 12).boxed().toList(), ids);
            JsonNode filtered = page(mvc, "?page=1&size=4&productCategory=CHEMICAL&dosageForm=Tablet");
            assertEquals(6, filtered.path("totalElements").asInt());
            assertEquals(2, filtered.path("content").size());
            assertEquals(9, filtered.path("content").get(0).path("id").asLong());

            mvc.perform(signed(ROOT + "/12", "23")).andExpect(status().isOk());
            for (long hidden : new long[] {13, 14, 15, 999}) {
                mvc.perform(signed(ROOT + "/" + hidden, "23")).andExpect(status().isNotFound());
                mvc.perform(signed(ROOT + "/" + hidden + "/code-mappings", "23")).andExpect(status().isNotFound());
            }
            mvc.perform(signed(ROOT, "24")).andExpect(status().isUnauthorized());
            var repeat = signed(ROOT, "23");
            mvc.perform(repeat).andExpect(status().isOk());
            mvc.perform(repeat).andExpect(status().isUnauthorized());
        }
    }

    private JsonNode page(MockMvc mvc, String query) throws Exception {
        var result = mvc.perform(signed(ROOT + query, "23")).andExpect(status().isOk()).andReturn();
        return json.readTree(result.getResponse().getContentAsByteArray()).path("data");
    }

    private static MockHttpServletRequestBuilder signed(String path, String supplier) throws Exception {
        String time = Long.toString(Instant.now().getEpochSecond());
        String nonce = UUID.randomUUID().toString();
        String canonical = String.join("\n", "GET", path, "page-test", "1", "1003", supplier, time, nonce);
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return get(URI.create(path)).header("x-mcp-client", "page-test").header("x-mcp-tenant", "1")
                .header("x-mcp-user", "1003").header("x-mcp-supplier", supplier).header("x-mcp-timestamp", time)
                .header("x-mcp-nonce", nonce).header("x-mcp-signature",
                        Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))));
    }

    private static void seed(JdbcTemplate db) {
        db.execute("CREATE TABLE supplier (id BIGINT PRIMARY KEY, enabled BOOLEAN, deleted BOOLEAN)");
        db.execute("CREATE TABLE supplier_drug (supplier_id BIGINT, drug_id BIGINT, status VARCHAR(16))");
        db.execute("""
                CREATE TABLE drug_dict (id BIGINT PRIMARY KEY, hospital_drug_code VARCHAR(20),
                  generic_name VARCHAR(80), trade_name VARCHAR(80), dosage_form VARCHAR(64),
                  specification VARCHAR(80), manufacturer VARCHAR(80), approval_no VARCHAR(32),
                  product_category VARCHAR(32), special_flags VARCHAR(80), enabled BOOLEAN, deleted BOOLEAN)
                """);
        db.execute("CREATE TABLE sys_dict_item (dict_type VARCHAR(32), dict_code VARCHAR(32), dict_label VARCHAR(64))");
        db.execute("CREATE TABLE mcp_external_client (client_id VARCHAR(100) PRIMARY KEY, secret_env VARCHAR(100), enabled BOOLEAN)");
        db.execute("CREATE TABLE mcp_external_subject (client_id VARCHAR(100), cg_tenant_id BIGINT, cg_user_id BIGINT, supplier_id BIGINT, enabled BOOLEAN)");
        db.execute("CREATE TABLE mcp_request_nonce (client_id VARCHAR(100), nonce VARCHAR(64), signed_at BIGINT, PRIMARY KEY(client_id,nonce))");
        db.update("INSERT INTO supplier VALUES (23,1,0),(24,1,0)");
        db.update("INSERT INTO mcp_external_client VALUES ('page-test','SPD_DRUG_PAGE_TEST',1)");
        db.update("INSERT INTO mcp_external_subject VALUES ('page-test',1,1003,23,1)");
        db.update("INSERT INTO sys_dict_item VALUES ('PRODUCT_CATEGORY','CHEMICAL','Test chemical')");
        for (int id = 1; id <= 15; id++) {
            db.update("INSERT INTO drug_dict VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", id, "T" + id,
                    "TEST-ONLY-" + id, null, id % 2 == 1 ? "Tablet" : "Liquid", "TEST",
                    "TEST ONLY", null, "CHEMICAL", null, true, id == 15);
            db.update("INSERT INTO supplier_drug VALUES (?,?,?)",
                    id == 13 ? 24 : 23, id, id == 14 ? "INACTIVE" : "ACTIVE");
        }
    }
}
