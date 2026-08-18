/** Provider catalog for detection + help links. No fake APIs. */

export type ProviderId =
  | "cloudflare"
  | "godaddy"
  | "namecheap"
  | "squarespace"
  | "wix"
  | "shopify"
  | "porkbun"
  | "ionos"
  | "networksolutions"
  | "bluehost"
  | "hostinger"
  | "hover"
  | "dreamhost"
  | "other";

export type ProviderInfo = {
  id: ProviderId;
  label: string;
  helpUrl: string;
  nsHints: string[];
  registrarHints: string[];
  hasDnsApi: boolean;
};

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "cloudflare",
    label: "Cloudflare",
    helpUrl: "https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/",
    nsHints: ["cloudflare.com"],
    registrarHints: ["cloudflare"],
    hasDnsApi: true,
  },
  {
    id: "godaddy",
    label: "GoDaddy",
    helpUrl: "https://www.godaddy.com/help/manage-dns-records-680",
    nsHints: ["domaincontrol.com"],
    registrarHints: ["godaddy"],
    hasDnsApi: false,
  },
  {
    id: "namecheap",
    label: "Namecheap",
    helpUrl: "https://www.namecheap.com/support/knowledgebase/article.aspx/767/10/how-to-change-dns-for-a-domain/",
    nsHints: ["registrar-servers.com", "namecheap.com"],
    registrarHints: ["namecheap"],
    hasDnsApi: false,
  },
  {
    id: "squarespace",
    label: "Squarespace Domains",
    helpUrl: "https://support.squarespace.com/hc/en-us/articles/205812348",
    nsHints: ["squarespace.com"],
    registrarHints: ["squarespace"],
    hasDnsApi: false,
  },
  {
    id: "wix",
    label: "Wix",
    helpUrl: "https://support.wix.com/en/article/adding-dns-records-in-your-wix-account",
    nsHints: ["wixdns.net", "wix.com"],
    registrarHints: ["wix"],
    hasDnsApi: false,
  },
  {
    id: "shopify",
    label: "Shopify",
    helpUrl: "https://help.shopify.com/en/manual/domains/managing-domains/edit-dns-settings",
    nsHints: ["myshopify.com", "shopify.com"],
    registrarHints: ["shopify"],
    hasDnsApi: false,
  },
  {
    id: "porkbun",
    label: "Porkbun",
    helpUrl: "https://kb.porkbun.com/article/22-how-to-edit-dns-records",
    nsHints: ["porkbun.com"],
    registrarHints: ["porkbun"],
    hasDnsApi: false,
  },
  {
    id: "ionos",
    label: "IONOS",
    helpUrl: "https://www.ionos.com/help/domains/configuring-your-ip-address/configuring-an-a-record-for-a-subdomain/",
    nsHints: ["ui-dns.com", "1and1.com", "ionos.com"],
    registrarHints: ["ionos", "1&1", "1and1"],
    hasDnsApi: false,
  },
  {
    id: "networksolutions",
    label: "Network Solutions",
    helpUrl: "https://www.networksolutions.com/help/article/how-to-manage-advanced-dns-records",
    nsHints: ["worldnic.com"],
    registrarHints: ["network solutions"],
    hasDnsApi: false,
  },
  {
    id: "bluehost",
    label: "Bluehost",
    helpUrl: "https://www.bluehost.com/help/article/dns-management-add-edit-or-delete-dns-entries",
    nsHints: ["bluehost.com"],
    registrarHints: ["bluehost"],
    hasDnsApi: false,
  },
  {
    id: "hostinger",
    label: "Hostinger",
    helpUrl: "https://support.hostinger.com/en/articles/1583242-how-to-manage-dns-records",
    nsHints: ["hostinger.com"],
    registrarHints: ["hostinger"],
    hasDnsApi: false,
  },
  {
    id: "hover",
    label: "Hover",
    helpUrl: "https://help.hover.com/hc/en-us/articles/217719558-Managing-DNS-records",
    nsHints: ["hover.com"],
    registrarHints: ["hover"],
    hasDnsApi: false,
  },
  {
    id: "dreamhost",
    label: "DreamHost",
    helpUrl: "https://help.dreamhost.com/hc/en-us/articles/215089918-How-do-I-add-custom-DNS-records",
    nsHints: ["dreamhost.com"],
    registrarHints: ["dreamhost"],
    hasDnsApi: false,
  },
];

export const OTHER_PROVIDER: ProviderInfo = {
  id: "other",
  label: "Other / I'm not sure",
  helpUrl: "",
  nsHints: [],
  registrarHints: [],
  hasDnsApi: false,
};

export function providerById(id: string | null | undefined): ProviderInfo {
  return PROVIDERS.find((p) => p.id === id) || OTHER_PROVIDER;
}

export function matchProviderFromNameservers(nameservers: string[]): ProviderInfo | null {
  const joined = nameservers.map((n) => n.toLowerCase().replace(/\.$/, ""));
  for (const provider of PROVIDERS) {
    if (
      provider.nsHints.some((hint) =>
        joined.some((ns) => ns === hint || ns.endsWith(`.${hint}`)),
      )
    ) {
      return provider;
    }
  }
  return null;
}

export function matchRegistrar(name: string | null | undefined): ProviderInfo | null {
  const n = (name || "").toLowerCase();
  if (!n) return null;
  for (const provider of PROVIDERS) {
    if (provider.registrarHints.some((hint) => n.includes(hint))) return provider;
  }
  return null;
}
