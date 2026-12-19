const APP_PAGE = "app.html";
const APP_TAB_KEY = "mlDownloaderAppTab";
const NETWORK_RULE_ID = 1001;

const IMAGE_AND_API_DOMAINS = [
  "cdnlibs.org",
  "mixlib.me",
  "imglib.info",
  "mangalib.me",
  "mangalib.org"
];

async function ensureNetworkRules() {
  const rule = {
    id: NETWORK_RULE_ID,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [
        {
          header: "Referer",
          operation: "set",
          value: "https://mangalib.org/",
        },
        {
          header: "Origin",
          operation: "remove",
        },
      ],
    },
    condition: {
      initiatorDomains: [chrome.runtime.id],
      requestDomains: IMAGE_AND_API_DOMAINS,
      resourceTypes: ["xmlhttprequest", "image", "media"],
    },
  };

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [NETWORK_RULE_ID],
    addRules: [rule],
  });
}

function isMangaLibUrl(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    return (
      (hostname === "mangalib.org" ||
        hostname.endsWith(".mangalib.org") ||
        hostname === "mangalib.me" ||
        hostname.endsWith(".mangalib.me")) &&
      url.pathname.includes("/manga/")
    );
  } catch {
    return false;
  }
}

async function focusOrCreateApp(sourceUrl = "") {
  const stored = await chrome.storage.session.get(APP_TAB_KEY);
  const savedTabId = stored[APP_TAB_KEY];

  if (Number.isInteger(savedTabId)) {
    try {
      const tab = await chrome.tabs.get(savedTabId);
      await chrome.tabs.update(savedTabId, { active: true });
      if (Number.isInteger(tab.windowId)) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      if (sourceUrl) {
        await chrome.runtime.sendMessage({
          type: "source-url",
          url: sourceUrl,
        });
      }
      return;
    } catch {
      await chrome.storage.session.remove(APP_TAB_KEY);
    }
  }

  const appUrl = new URL(chrome.runtime.getURL(APP_PAGE));
  if (sourceUrl) {
    appUrl.searchParams.set("source", sourceUrl);
  }
  const tab = await chrome.tabs.create({ url: appUrl.href });
  if (Number.isInteger(tab.id)) {
    await chrome.storage.session.set({ [APP_TAB_KEY]: tab.id });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureNetworkRules().catch(() => undefined);
});

chrome.runtime.onStartup.addListener(() => {
  ensureNetworkRules().catch(() => undefined);
});

chrome.action.onClicked.addListener((tab) => {
  const sourceUrl = isMangaLibUrl(tab.url) ? tab.url : "";
  Promise.all([ensureNetworkRules(), focusOrCreateApp(sourceUrl)]).catch(
    () => undefined,
  );
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const stored = await chrome.storage.session.get(APP_TAB_KEY);
  if (stored[APP_TAB_KEY] === tabId) {
    await chrome.storage.session.remove(APP_TAB_KEY);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "ensure-network-rules") {
    return false;
  }
  ensureNetworkRules()
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: String(error) }));
  return true;
});