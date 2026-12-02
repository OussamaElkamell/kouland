import { isPrivateAddress, pickIcon } from "./website-logo";

describe("pickIcon", () => {
  const page = "https://koulandhost.com/en";

  it("prefers a large PNG icon over favicon.ico, as an absolute address", () => {
    const html = `<head>
      <link rel="shortcut icon" href="/favicon.ico">
      <link rel="icon" type="image/png" sizes="32x32" href="/icons/32.png">
      <link rel='apple-touch-icon' sizes='180x180' href='/brand/icon-180.png?v=2&amp;x=1'>
    </head>`;
    expect(pickIcon(html, page)).toBe("https://koulandhost.com/brand/icon-180.png?v=2&x=1");
  });

  it("falls back to the declared favicon.ico", () => {
    expect(pickIcon('<link href="https://cdn.example.com/f.ico" rel="icon">', page)).toBe("https://cdn.example.com/f.ico");
  });

  it("ignores other links, inline images and odd schemes", () => {
    const html = '<link rel="stylesheet" href="/a.css"><link rel="icon" href="data:image/png;base64,AAA"><link rel="icon" href="javascript:alert(1)">';
    expect(pickIcon(html, page)).toBeNull();
  });
});

describe("isPrivateAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.10", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"])("%s is private", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });
  it.each(["8.8.8.8", "104.21.3.4", "2606:4700::1111"])("%s is public", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});
