import { describe, expect, it } from "vitest";
import { waitFor } from "./helpers.js";

const ORIGIN = "https://a.test";

/**
 * Minimal XMLHttpRequest double. Instances are collected so a test can drive
 * the lifecycle (`respond` / `fail`) after the transport has called `send`.
 */
class FakeXMLHttpRequest {
  static instances = [];

  constructor() {
    this.opened = null;
    this.sentHeaders = {};
    this.sentBody = undefined;
    this.upload = {};
    this.status = 0;
    this.statusText = "";
    this.responseText = "";
    this.response = null;
    this.responseType = "";
    this.withCredentials = false;
    this.rawHeaders = "";
    this.aborted = false;
    FakeXMLHttpRequest.instances.push(this);
  }

  open(method, url, async) {
    this.opened = { method, url, async };
  }

  setRequestHeader(key, value) {
    this.sentHeaders[key] = value;
  }

  send(body) {
    this.sentBody = body;
  }

  abort() {
    this.aborted = true;
  }

  getAllResponseHeaders() {
    return this.rawHeaders;
  }

  respond({
    status = 200,
    statusText = "OK",
    body = "",
    headers = "",
  } = {}) {
    this.status = status;
    this.statusText = statusText;
    this.responseText = body;
    this.rawHeaders = headers;
    if (this.onload) this.onload();
  }

  fail() {
    if (this.onerror) this.onerror();
  }
}

async function withXhr(run) {
  const original = globalThis.XMLHttpRequest;
  FakeXMLHttpRequest.instances = [];
  globalThis.XMLHttpRequest = FakeXMLHttpRequest;
  try {
    return await run();
  } finally {
    globalThis.XMLHttpRequest = original;
  }
}

function xhrClient(options = {}) {
  const BaseAjax = globalThis.BaseAjax;
  return BaseAjax.createClient({
    origin: ORIGIN,
    logLevel: "silent",
    transport: "xhr",
    ...options,
  });
}

function createFakeJQuery() {
  const calls = [];
  const jquery = {
    ajax(options) {
      const call = { options, handlers: {} };
      const request = {
        done(fn) {
          call.handlers.done = fn;
          return request;
        },
        fail(fn) {
          call.handlers.fail = fn;
          return request;
        },
        abort() {
          if (call.handlers.fail) {
            call.handlers.fail(jqXhr({ status: 0 }), "abort");
          }
        },
      };
      calls.push(call);
      return request;
    },
  };
  return { jquery, calls };
}

function jqXhr({ status = 200, statusText = "OK", body = "", headers = "" } = {}) {
  return {
    status,
    statusText,
    responseText: body,
    getAllResponseHeaders: () => headers,
  };
}

const jsonHeaders = "content-type: application/json\r\nx-request-id: test-1\r\n";

describe("XHR transport", () => {
  it("sends the request and parses the response", async () => {
    await withXhr(async () => {
      const client = xhrClient();
      const promise = client.get(`${ORIGIN}/items`, { q: "one" });

      await waitFor(() => FakeXMLHttpRequest.instances.length === 1);
      const xhr = FakeXMLHttpRequest.instances[0];
      expect(xhr.opened).toEqual({
        method: "GET",
        url: "https://a.test/items?q=one",
        async: true,
      });
      expect(xhr.sentHeaders.accept).toContain("application/json");
      expect(xhr.sentBody).toBeNull();

      xhr.respond({
        status: 200,
        statusText: "OK",
        body: JSON.stringify({ ok: true }),
        headers: jsonHeaders,
      });

      await expect(promise).resolves.toEqual({ ok: true });
    });
  });

  it("maps a network failure to NETWORK_ERROR", async () => {
    await withXhr(async () => {
      const client = xhrClient();
      const promise = client.get(`${ORIGIN}/items`);

      await waitFor(() => FakeXMLHttpRequest.instances.length === 1);
      FakeXMLHttpRequest.instances[0].fail();

      await expect(promise).rejects.toMatchObject({
        code: "NETWORK_ERROR",
        isNetwork: true,
      });
    });
  });

  it("maps an abort to ABORTED and aborts the underlying request", async () => {
    await withXhr(async () => {
      const controller = new AbortController();
      const client = xhrClient();
      const promise = client.get(`${ORIGIN}/slow`, undefined, {
        signal: controller.signal,
      });

      await waitFor(() => FakeXMLHttpRequest.instances.length === 1);
      const xhr = FakeXMLHttpRequest.instances[0];
      controller.abort();

      await expect(promise).rejects.toMatchObject({
        code: "ABORTED",
        isAborted: true,
      });
      expect(xhr.aborted).toBe(true);
    });
  });
});

describe("jQuery transport", () => {
  it("routes the request through $.ajax and parses the response", async () => {
    const { jquery, calls } = createFakeJQuery();
    const client = globalThis.BaseAjax.createClient({
      origin: ORIGIN,
      logLevel: "silent",
      transport: "jquery",
      jquery,
    });

    const promise = client.get(`${ORIGIN}/items`);
    await waitFor(() => calls.length === 1);
    expect(calls[0].options).toMatchObject({
      url: "https://a.test/items",
      type: "GET",
      dataType: "text",
      processData: false,
      contentType: false,
    });

    calls[0].handlers.done(
      { ok: true },
      "success",
      jqXhr({ body: JSON.stringify({ ok: true }), headers: jsonHeaders }),
    );

    await expect(promise).resolves.toEqual({ ok: true });
  });

  it("treats an HTTP 500 as a response and surfaces HTTP_ERROR", async () => {
    const { jquery, calls } = createFakeJQuery();
    const client = globalThis.BaseAjax.createClient({
      origin: ORIGIN,
      logLevel: "silent",
      transport: "jquery",
      jquery,
    });

    const promise = client.get(`${ORIGIN}/fails`);
    await waitFor(() => calls.length === 1);
    calls[0].handlers.fail(
      jqXhr({
        status: 500,
        statusText: "Server Error",
        body: JSON.stringify({ error: "boom" }),
        headers: jsonHeaders,
      }),
      "error",
    );

    await expect(promise).rejects.toMatchObject({
      code: "HTTP_ERROR",
      status: 500,
      data: { error: "boom" },
    });
  });

  it("rejects status 0 with NETWORK_ERROR", async () => {
    const { jquery, calls } = createFakeJQuery();
    const client = globalThis.BaseAjax.createClient({
      origin: ORIGIN,
      logLevel: "silent",
      transport: "jquery",
      jquery,
    });

    const promise = client.get(`${ORIGIN}/offline`);
    await waitFor(() => calls.length === 1);
    calls[0].handlers.fail(jqXhr({ status: 0 }), "error");

    await expect(promise).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      isNetwork: true,
    });
  });
});
