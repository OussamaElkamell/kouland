import { ARI_KEEPALIVE_MS, keepaliveMessage } from "./ari";

describe("ARI keepalive", () => {
  it("pings well within the tunnel's idle timeout (about 100 s)", () => {
    expect(ARI_KEEPALIVE_MS).toBeLessThanOrEqual(45_000);
  });

  it("is a REST request over the event stream, answered by Asterisk", () => {
    expect(JSON.parse(keepaliveMessage("kc-ping-1"))).toEqual({
      type: "RESTRequest",
      transaction_id: "kc-ping-1",
      request_id: "kc-ping-1",
      method: "GET",
      uri: "asterisk/ping",
    });
  });
});
