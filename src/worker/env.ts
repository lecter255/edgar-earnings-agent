import type { Budget } from "./budget.ts";
import type { CompanyFilings } from "./company-filings.ts";
import type { Conversation } from "./conversation.ts";
import type { Directory } from "./directory.ts";
import type { LockEnv } from "./lock.ts";
import type { McpEndpoint } from "./mcp-endpoint.ts";
import type { SecGate } from "./sec-gate.ts";

export interface Env extends LockEnv {
  ASSETS: Fetcher;
  COMPANY: DurableObjectNamespace<CompanyFilings>;
  DIRECTORY: DurableObjectNamespace<Directory>;
  SEC_GATE: DurableObjectNamespace<SecGate>;
  MCP: DurableObjectNamespace<McpEndpoint>;
  CONVERSATION: DurableObjectNamespace<Conversation>;
  BUDGET: DurableObjectNamespace<Budget>;
  ANTHROPIC_API_KEY: string;
  /** Sent to the SEC with every request, as it asks. Kept as a secret so it never shows up in the code. */
  SEC_CONTACT_EMAIL: string;
  /** Dollars of Claude use a day, once the testing period in config.ts is over. 0 turns live runs off and leaves the saved briefs. */
  DAILY_BUDGET_USD?: string;
}
