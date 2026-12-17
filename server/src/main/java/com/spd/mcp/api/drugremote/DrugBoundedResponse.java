package com.spd.mcp.api.drugremote;

import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodySubscriber;
import java.net.http.HttpResponse.BodySubscribers;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;

/** Reads a small JSON response within the request deadline, including its body. */
final class DrugBoundedResponse {
  private static final int MAX_BYTES = 2 * 1024 * 1024;

  private DrugBoundedResponse() {}

  static final class TooLargeException extends IOException {
    TooLargeException(int limit) { super("SPD response exceeds " + (limit / (1024 * 1024)) + " MiB"); }
  }

  static HttpResponse<byte[]> send(HttpClient client, HttpRequest request)
      throws IOException, InterruptedException {
    return send(client, request, MAX_BYTES, ignored -> {});
  }

  static HttpResponse<byte[]> send(HttpClient client, HttpRequest request, int limit,
      Consumer<HttpResponse.ResponseInfo> checkHeaders) throws IOException, InterruptedException {
    long timeoutNanos = request.timeout().orElseThrow().toNanos();
    long started = System.nanoTime();
    var pending = client.sendAsync(request, info -> {
      checkHeaders.accept(info);
      return new LimitedBody(limit);
    });
    try {
      return pending.get(timeoutNanos - (System.nanoTime() - started), TimeUnit.NANOSECONDS);
    } catch (TimeoutException exception) {
      pending.cancel(true);
      throw new HttpTimeoutException("Timed out reading the SPD response");
    } catch (InterruptedException exception) {
      pending.cancel(true);
      throw exception;
    } catch (ExecutionException exception) {
      if (exception.getCause() instanceof IOException failure) {
        throw failure;
      }
      if (exception.getCause() instanceof RuntimeException failure) {
        throw failure;
      }
      throw new IOException("Could not read the SPD response", exception.getCause());
    }
  }

  private static final class LimitedBody implements BodySubscriber<byte[]> {
    private final BodySubscriber<byte[]> body = BodySubscribers.ofByteArray();
    private Flow.Subscription subscription;
    private final int limit;
    private int remaining;

    private LimitedBody(int limit) {
      this.limit = limit;
      this.remaining = limit;
    }

    @Override
    public CompletionStage<byte[]> getBody() {
      return body.getBody();
    }

    @Override
    public void onSubscribe(Flow.Subscription subscription) {
      this.subscription = subscription;
      body.onSubscribe(subscription);
    }

    @Override
    public void onNext(List<ByteBuffer> buffers) {
      for (ByteBuffer buffer : buffers) {
        if (buffer.remaining() > remaining) {
          body.onError(new TooLargeException(limit));
          subscription.cancel();
          return;
        }
        remaining -= buffer.remaining();
      }
      body.onNext(buffers);
    }

    @Override
    public void onError(Throwable error) {
      body.onError(error);
    }

    @Override
    public void onComplete() {
      body.onComplete();
    }
  }
}
