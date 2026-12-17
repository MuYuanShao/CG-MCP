package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import java.time.Instant;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

@RestController @RequestMapping("/api/spd-instances/{instance}/drug-sync") @RequirePermission("drugs:read")
public class DrugSyncScheduleController {
  private final DrugSyncSchedule sync;
  public DrugSyncScheduleController(DrugSyncSchedule sync){this.sync=sync;}
  public record Enqueue(String requestKey,JsonNode draft,Instant runAt){}
  public record Reschedule(Instant runAt){}
  @GetMapping("/settings") public Object settings(@PathVariable String instance){return ApiResponse.success(sync.settings(instance));}
  @PutMapping("/settings") @RequirePermission("drugs:submit") public Object settings(@PathVariable String instance,@RequestBody DrugSyncSchedule.Settings value){return ApiResponse.success(sync.saveSettings(instance,value));}
  @GetMapping("/jobs") public Object list(@PathVariable String instance){return ApiResponse.success(sync.jobs(instance));}
  @PostMapping("/jobs") @RequirePermission("drugs:submit") public Object create(@PathVariable String instance,@RequestBody Enqueue value){return ApiResponse.success(sync.enqueue(instance,value.requestKey(),value.draft(),value.runAt()));}
  @PutMapping("/jobs/{id}/schedule") @RequirePermission("drugs:submit") public Object change(@PathVariable String instance,@PathVariable String id,@RequestBody Reschedule value){sync.change(instance,id,value.runAt(),false);return ApiResponse.success(Map.of("updated",true));}
  @PostMapping("/jobs/{id}/cancel") @RequirePermission("drugs:submit") public Object cancel(@PathVariable String instance,@PathVariable String id){sync.change(instance,id,null,true);return ApiResponse.success(Map.of("cancelled",true));}
  @PostMapping("/jobs/{id}/resume") @RequirePermission("drugs:submit") public Object resume(@PathVariable String instance,@PathVariable String id){sync.resume(instance,id);return ApiResponse.success(Map.of("resumed",true));}
}
