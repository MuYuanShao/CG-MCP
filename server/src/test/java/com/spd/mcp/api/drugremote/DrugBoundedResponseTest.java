package com.spd.mcp.api.drugremote;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class DrugBoundedResponseTest {
  private final HttpClient client = HttpClient.newHttpClient();
  private HttpServer server;

  @BeforeEach
  void startServer() throws IOException {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.start();
  }

  @AfterEach
  void stopServer() {
    server.stop(0);
  }

  @Test
  void deadlineIncludesAStalledResponseBody() {
    var bodyStarted = new CountDownLatch(1);
    var releaseBody = new CountDownLatch(1);
    server.createContext("/", exchange -> {
      try (exchange) {
        exchange.sendResponseHeaders(200, 2);
        exchange.getResponseBody().write('{');
        exchange.getResponseBody().flush();
        bodyStarted.countDown();
        if (releaseBody.await(8, TimeUnit.SECONDS)) {
          exchange.getResponseBody().write('}');
        }
      } catch (InterruptedException exception) {
        Thread.currentThread().interrupt();
      }
    });

    try {
      assertTimeoutPreemptively(Duration.ofSeconds(4), () ->
          assertThrows(HttpTimeoutException.class,
              () -> DrugBoundedResponse.send(client, request(Duration.ofSeconds(1)))));
      assertEquals(0, bodyStarted.getCount(), "Server should have started sending the response");
    } finally {
      releaseBody.countDown();
    }
  }

  @Test
  void acceptsTheLimitAndRejectsOneExtraByteInAChunkedBody() throws Exception {
    byte[] limit = new byte[2 * 1024 * 1024];
    server.createContext("/", exchange -> {
      try (exchange) {
        exchange.sendResponseHeaders(200, 0);
        exchange.getResponseBody().write(limit);
        if (exchange.getRequestURI().getQuery() != null) {
          exchange.getResponseBody().write('!');
        }
      }
    });

    var request = request(Duration.ofSeconds(4));
    assertEquals(limit.length, DrugBoundedResponse.send(client, request).body().length);
    var oversized = HttpRequest.newBuilder(URI.create(request.uri() + "?oversized"))
        .timeout(Duration.ofSeconds(4)).build();
    var error = assertThrows(IOException.class, () -> DrugBoundedResponse.send(client, oversized));
    assertEquals("SPD response exceeds 2 MiB", error.getMessage());
  }

  private HttpRequest request(Duration timeout) {
    return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.getAddress().getPort()))
        .timeout(timeout).build();
  }
}
