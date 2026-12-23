// Extra wallets offered on the sign-in screen, picked for where the person is.
//
// The region comes from the device's time zone, so nothing is asked and nothing
// leaves the device. Every wallet here supports Base, where songs are bought.
//
// On a phone each link opens SONGCHAINN inside that wallet's own browser, where
// it announces itself and shows up in the picker as a normal sign-in button. On
// a computer the link goes to the wallet's official download page.

export interface RegionalWallet {
  id: string;
  name: string;
  /** EIP-6963 id prefixes: once installed, the picker already lists it. */
  rdns: string[];
  open: (url: string) => string;
  download: string;
}

const TRUST: RegionalWallet = {
  id: "trust",
  name: "Trust Wallet",
  rdns: ["com.trustwallet"],
  open: (url) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(url)}`,
  download: "https://trustwallet.com/download",
};

const PHANTOM: RegionalWallet = {
  id: "phantom",
  name: "Phantom",
  rdns: ["app.phantom"],
  open: (url) =>
    `https://phantom.com/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(new URL(url).origin)}`,
  download: "https://phantom.com/download",
};

const OKX: RegionalWallet = {
  id: "okx",
  name: "OKX Wallet",
  rdns: ["com.okex", "com.okx"],
  open: (url) =>
    `https://web3.okx.com/download?deeplink=${encodeURIComponent(
      `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`,
    )}`,
  download: "https://web3.okx.com/download",
};

export function walletsForTimeZone(timeZone: string): RegionalWallet[] {
  const area = timeZone.split("/")[0];
  if (area === "Africa" || area === "Indian") return [TRUST, OKX];
  if (area === "Asia") return [OKX, TRUST];
  if (area === "America" || area === "US" || area === "Canada") return [PHANTOM, TRUST];
  return [TRUST, PHANTOM];
}

export function regionalWallets(installedRdns: string[]): RegionalWallet[] {
  let timeZone = "";
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    /* very old webview: the default list is fine */
  }
  return walletsForTimeZone(timeZone).filter(
    (w) => !installedRdns.some((r) => w.rdns.some((prefix) => r.startsWith(prefix))),
  );
}
