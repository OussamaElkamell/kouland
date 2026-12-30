import { parseIceServers, resetTurnCache, turnIceServers } from "./turn";

describe("TURN ice servers", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    resetTurnCache();
    jest.restoreAllMocks();
  });

  it("keeps well-formed entries from an array or a single object", () => {
    expect(parseIceServers([{ urls: ["stun:a"] }, { urls: "turn:b", username: "u", credential: "c" }, { urls: 3 }, null])).toEqual([
      { urls: ["stun:a"] },
      { urls: "turn:b", username: "u", credential: "c" },
    ]);
    expect(parseIceServers({ urls: ["turn:x"], username: "u", credential: "c" })).toEqual([{ urls: ["turn:x"], username: "u", credential: "c" }]);
    expect(parseIceServers(undefined)).toEqual([]);
  });

  it("gives STUN only without a TURN key", async () => {
    delete process.env.CLOUDFLARE_TURN_KEY_ID;
    delete process.env.CLOUDFLARE_TURN_KEY_SECRET;
    await expect(turnIceServers()).resolves.toEqual([{ urls: "stun:stun.cloudflare.com:3478" }]);
  });

  it("asks Cloudflare once and reuses the answer", async () => {
    process.env.CLOUDFLARE_TURN_KEY_ID = "key";
    process.env.CLOUDFLARE_TURN_KEY_SECRET = "k1secret";
    const servers = [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" }];
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ iceServers: servers }), { status: 201 }));
    await expect(turnIceServers(1000)).resolves.toEqual(servers);
    await expect(turnIceServers(2000)).resolves.toEqual(servers);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://rtc.live.cloudflare.com/v1/turn/keys/key/credentials/generate-ice-servers");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer k1secret");
  });

  it("falls back to STUN when Cloudflare refuses", async () => {
    process.env.CLOUDFLARE_TURN_KEY_ID = "key";
    process.env.CLOUDFLARE_TURN_KEY_SECRET = "bad";
    jest.spyOn(global, "fetch").mockResolvedValue(new Response("no", { status: 401 }));
    await expect(turnIceServers()).resolves.toEqual([{ urls: "stun:stun.cloudflare.com:3478" }]);
  });
});
