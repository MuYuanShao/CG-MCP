package com.spd.mcp.api.drugremote;

import java.util.List;
import java.util.Map;

/** Business contract for retrieving codes belonging to an upstream shipment. */
interface SupplyTraceProvider {
    record Batch(String id, String purchaseItemId, String drugId, String platformProductId,
                 String batchNo, String productionDate, String expiryDate, String unit, int expectedCodes) {}
    record Request(String requestKey, String hospitalInstance, long supplierId, String purchaseId,
                   String supplyId, String upstreamDispatchNumber, List<Batch> batches) {}
    record Receipt(String source, String platformReference, Map<String, List<String>> codesByBatch) {}

    Receipt acquire(Request request);

    /** Production integration must supply a trusted, verified shipment lookup before enabling this path. */
    interface Platform extends SupplyTraceProvider {
        Receipt lookup(Request request);
    }
}
