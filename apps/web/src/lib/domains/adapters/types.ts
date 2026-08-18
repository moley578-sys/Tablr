import type { DnsInstruction } from "@/lib/domains/hosting";

export type AdapterResult = {
  applied: boolean;
  message: string;
};

export type DomainAdapter = {
  id: string;
  /** Apply DNS records when the customer has given Tablr a legitimate API credential. */
  applyRecords(opts: {
    domain: string;
    token: string;
    records: DnsInstruction[];
  }): Promise<AdapterResult>;
};

export const manualAdapter: DomainAdapter = {
  id: "manual",
  async applyRecords() {
    return {
      applied: false,
      message: "Add the records below at your domain provider, then verify.",
    };
  },
};
