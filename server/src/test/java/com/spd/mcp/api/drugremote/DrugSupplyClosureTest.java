package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.spd.mcp.api.common.BusinessException;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** 核验递归闭合、拒收额度和院方事件版本，避免仅凭已供货判断已入库。 */
class DrugSupplyClosureTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test void closesAllAncestorsAfterEveryFormalLeafTerminates() {
        var tree = tree("ACCEPTED");
        var results = results(true);
        DrugSupplyService.applyInboundResults(tree, results, "41", 7);
        assertTrue(tree.path("inboundClosed").asBoolean());
        assertTrue(tree.path("nodes").get(2).path("inboundProgress").path("closed").asBoolean());
        assertEquals(95, tree.path("progress").get(0).path("receivedQty").asInt());
        assertEquals(5, tree.path("progress").get(0).path("rejectedQty").asInt());
    }

    @Test void aDraftPreventsAncestorAndOrderClosure() {
        var tree = tree("DRAFT");
        DrugSupplyService.applyInboundResults(tree, results(false), "41", 7);
        assertFalse(tree.path("inboundClosed").asBoolean());
        assertFalse(tree.path("nodes").get(2).path("inboundProgress").path("closed").asBoolean());
        assertEquals(15, tree.path("progress").get(0).path("awaitingInboundQty").asInt());
    }

    @Test void refusesAResultWithMismatchedEventVersion() {
        var results = results(true);
        ((ObjectNode) results.path("events").get(0)).put("revision", 1);
        assertThrows(BusinessException.class,
                () -> DrugSupplyService.applyInboundResults(tree("ACCEPTED"), results, "41", 7));
    }

    @Test void aDelayedSnapshotCannotReplaceNewerLeafVersions() {
        var latest = results(true);
        var delayed = latest.deepCopy();
        ((ObjectNode) delayed.path("events").get(0)).put("revision", 1).put("eventId", UUID.randomUUID().toString());
        assertFalse(DrugSupplyService.resultVersionsAtLeast(delayed, latest));
        assertTrue(DrugSupplyService.resultVersionsAtLeast(latest, delayed));
        assertFalse(DrugSupplyService.resultVersionsAtLeast(results(false), latest));
        var conflicting = latest.deepCopy();
        ((ObjectNode) conflicting.path("events").get(0)).put("eventId", UUID.randomUUID().toString());
        assertFalse(DrugSupplyService.resultVersionsAtLeast(conflicting, latest));
    }

    private ObjectNode tree(String lastState) {
        var result = mapper.createObjectNode();
        var nodes = result.putArray("nodes");
        nodes.addObject().put("id", "root").put("state", "SPLIT");
        leaf(nodes.addObject(), "first", "root", "ACCEPTED", 60);
        nodes.addObject().put("id", "branch").put("parentId", "root").put("state", "SPLIT");
        leaf(nodes.addObject(), "second", "branch", "ACCEPTED", 25);
        leaf(nodes.addObject(), "last", "branch", lastState, 15);
        result.putArray("progress").addObject().put("purchaseItemId", "5").put("plannedQty", 100)
                .put("remainingDraftQty", "DRAFT".equals(lastState) ? 15 : 0).put("pendingAcceptanceQty", 0);
        return result;
    }

    private void leaf(ObjectNode leaf, String id, String parent, String state, int quantity) {
        leaf.put("id", id).put("parentId", parent).put("state", state);
        leaf.putObject("receipt").put("inboundId", id + "-rk");
        leaf.putObject("frozen").putArray("items").addObject()
                .put("id", id + "-item").put("purchaseItemId", "5").put("quantity", quantity);
    }

    private ObjectNode results(boolean includeLast) {
        var result = mapper.createObjectNode().put("purchaseId", "41").put("supplierId", "7");
        result.putArray("events");
        result.putArray("lines");
        line(result, "first", 55, 5);
        line(result, "second", 25, 0);
        if (includeLast) line(result, "last", 15, 0);
        return result;
    }

    private void line(ObjectNode result, String id, int accepted, int rejected) {
        ((com.fasterxml.jackson.databind.node.ArrayNode)result.path("events")).addObject()
                .put("supplyId", id).put("inboundId", id + "-rk")
                .put("eventId", UUID.randomUUID().toString()).put("revision", 2);
        ((com.fasterxml.jackson.databind.node.ArrayNode)result.path("lines")).addObject()
                .put("supplyId", id).put("inboundId", id + "-rk").put("status", "CONFIRMED")
                .put("supplyItemId", id + "-item").put("purchaseItemId", "5")
                .put("suppliedQty", accepted + rejected).put("acceptedQty", accepted)
                .put("rejectedQty", rejected).put("revision", 2);
    }
}
