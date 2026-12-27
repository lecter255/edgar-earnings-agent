/** Hand-checked reading instructions for each company's earnings release. Code finds the numbers, the model
 * explains them, so a label that stops matching shows up as a missing metric instead of a wrong one. */

export type Statement = "income" | "cashflow" | "balance" | "any";

export interface Rule {
  /** Matched against the row's label. Left out when a sentence is read instead of a table. */
  label?: RegExp;
  section?: RegExp;
  /** Which kind of table to read. Defaults to "any" table with a stated scale. */
  in?: Statement;
  /** Has to match the text above the table and its title, joined with " · ". */
  table?: RegExp;
  /** Has to match the column heading, for a table that puts GAAP and adjusted figures side by side. */
  heading?: RegExp;
  /** Has to match a sentence, for a figure that no table has. The groups are `amount` and `scale`. */
  sentence?: RegExp;
}

export type Unit = "USD" | "USD/share" | "percent";

export interface Metric {
  id: string;
  name: string;
  unit: Unit;
  rules: Rule[];
  /** Cash paid out is printed as a negative number. These are reported as positive amounts. */
  outflow?: boolean;
  /** The matching XBRL concepts, newest first, where the SEC's data API has the figure. */
  concepts?: string[];
  note?: string;
  /** Printed only now and then, so its absence isn’t worth reporting. */
  occasional?: boolean;
}

export interface Company {
  ticker: string;
  cik: number;
  name: string;
  aliases: string[];
  fiscalYearEndMonth: number;
  /** Which 8-K exhibits to read, matched against the file name. The first is the one people cite. */
  exhibits: RegExp[];
  metrics: Metric[];
  /** The parts revenue splits into, for the revenue chart. A release has only the ones it prints. */
  segments: string[];
  /** The line whose growth says most about AI demand at this company, for the growth chart. */
  growth: { metric: string; title: string };
  /** Things a reader would expect but the company doesn't report. */
  notReported: { topic: string; note: string }[];
  /** Read with general instructions that nobody has checked against this company's filings. */
  bestEffort?: boolean;
  /** The SEC's name for its industry, for a company read with general instructions. */
  industry?: string;
}

const PPE = "PaymentsToAcquirePropertyPlantAndEquipment";
const REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues"];

const usd = (id: string, name: string, rules: Rule[], extra: Partial<Metric> = {}): Metric => ({
  id,
  name,
  unit: "USD",
  rules,
  ...extra,
});

const revenue = (label: RegExp, concepts = REVENUE) =>
  usd("revenue", "Revenue", [{ label, in: "income" }], { concepts });
const operatingIncome = (label: RegExp) =>
  usd("operating_income", "Operating income", [{ label, in: "income" }], { concepts: ["OperatingIncomeLoss"] });
const netIncome = usd("net_income", "Net income", [{ label: /^net income( \(loss\))?$/, in: "income" }], {
  concepts: ["NetIncomeLoss", "ProfitLoss"],
});
const eps = (rules: Rule[]): Metric => ({
  id: "eps_diluted",
  name: "Diluted earnings per share (GAAP)",
  unit: "USD/share",
  rules,
  concepts: ["EarningsPerShareDiluted"],
});
const costOfRevenue = (label: RegExp) =>
  usd("cost_of_revenue", "Cost of revenue", [{ label, in: "income" }], {
    concepts: ["CostOfRevenue", "CostOfGoodsAndServicesSold"],
  });
const adjustedEps = (rule: Rule): Metric => ({
  id: "eps_non_gaap",
  name: "Diluted earnings per share (non-GAAP)",
  unit: "USD/share",
  rules: [rule],
  occasional: true,
  note: "The company’s own adjusted figure. It leaves out items such as stock-based compensation, and companies differ in what they leave out.",
});
const operatingCashFlow = (label: RegExp) =>
  usd("operating_cash_flow", "Cash flow from operations", [{ label, in: "cashflow" }], {
    concepts: ["NetCashProvidedByUsedInOperatingActivities"],
  });
const capex = (label: RegExp, extra: Partial<Metric> = {}) =>
  usd("capex", "Capital expenditures (purchases of property and equipment)", [{ label, in: "cashflow" }], {
    outflow: true,
    concepts: [PPE],
    ...extra,
  });
const depreciation = (label: RegExp, extra: Partial<Metric> = {}) =>
  usd("depreciation", "Depreciation and amortization", [{ label, in: "cashflow" }], extra);
const outflow = (id: string, name: string, label: RegExp, extra: Partial<Metric> = {}) =>
  usd(id, name, [{ label, in: "cashflow" }], { outflow: true, ...extra });
const inflow = (id: string, name: string, label: RegExp) => usd(id, name, [{ label, in: "cashflow" }]);
const longTermDebt = usd("long_term_debt", "Long-term debt", [{ label: /^long-term debt$/, in: "balance" }]);

const segment = (id: string, name: string, label: RegExp, section: RegExp) => usd(id, name, [{ label, section }]);

const platform = (id: string, name: string, label: RegExp) => segment(id, name, label, /^revenue by market platform$/);

const category = (id: string, name: string, label: RegExp) => segment(id, name, label, /net sales by category$/);

/** Palantir gives these in a list of highlights: "U.S. commercial revenue grew 148% year-over-year … to $984 million". */
const inSentence = (id: string, name: string, subject: string) =>
  usd(
    id,
    name,
    [
      {
        sentence: new RegExp(
          `^\\W*${subject} grew \\d+% year-over-year(?: and (?:grew |declined )?\\d+% quarter-over-quarter)? to \\$(?<amount>[\\d.]+) (?<scale>million|billion)`,
          "i",
        ),
      },
    ],
    { note: "From the release’s text. No table has it." },
  );

export const COMPANIES: Company[] = [
  {
    ticker: "MSFT",
    cik: 789019,
    name: "Microsoft",
    aliases: ["microsoft", "msft", "azure"],
    fiscalYearEndMonth: 6,
    exhibits: [/ex99_1/],
    segments: [
      "agents_infra_revenue",
      "devices_consumer_revenue",
      "productivity_revenue",
      "intelligent_cloud_revenue",
      "personal_computing_revenue",
    ],
    growth: { metric: "azure_growth", title: "Azure growth" },
    metrics: [
      revenue(/^total revenue$/),
      costOfRevenue(/^total cost of revenue$/),
      operatingIncome(/^operating income$/),
      netIncome,
      eps([{ label: /^diluted$/, section: /^earnings per share/, in: "income" }]),
      adjustedEps({ label: /^diluted earnings per share$/, heading: /as adjusted \(non-gaap\)/i }),
      {
        id: "azure_growth",
        name: "Azure revenue growth, year over year",
        unit: "percent",
        rules: [{ label: /^azure( and other cloud services)?( revenue)?( growth)?$/ }],
        note: "Reported growth, not constant currency. The wording changed from “Azure and other cloud services” to “Azure” in fiscal 2027.",
      },
      usd("azure_revenue", "Azure revenue", [{ label: /^azure$/ }], {
        note: "Microsoft first gave Azure revenue in dollars in fiscal 2027. Earlier releases give growth only.",
      }),
      segment("agents_infra_revenue", "Agents and Infra revenue", /^revenue$/, /^agents and infra$/),
      segment(
        "agents_infra_operating_income",
        "Agents and Infra operating income",
        /^operating income$/,
        /^agents and infra$/,
      ),
      usd("intelligent_cloud_revenue", "Intelligent Cloud revenue", [
        { label: /^revenue$/, section: /^intelligent cloud$/ },
        { label: /^intelligent cloud$/, section: /^revenue$/ },
      ]),
      usd("intelligent_cloud_operating_income", "Intelligent Cloud operating income", [
        { label: /^operating income$/, section: /^intelligent cloud$/ },
        { label: /^intelligent cloud$/, section: /^operating income$/ },
      ]),
      usd("productivity_revenue", "Productivity and Business Processes revenue", [
        { label: /^revenue$/, section: /^productivity and business processes$/ },
        { label: /^productivity and business processes$/, section: /^revenue$/ },
      ]),
      usd("productivity_operating_income", "Productivity and Business Processes operating income", [
        { label: /^operating income$/, section: /^productivity and business processes$/ },
        { label: /^productivity and business processes$/, section: /^operating income$/ },
      ]),
      segment("devices_consumer_revenue", "Devices and Consumer revenue", /^revenue$/, /^devices and consumer$/),
      segment(
        "devices_consumer_operating_income",
        "Devices and Consumer operating income",
        /^operating income$/,
        /^devices and consumer$/,
      ),
      usd("personal_computing_revenue", "More Personal Computing revenue", [
        { label: /^revenue$/, section: /^more personal computing$/ },
        { label: /^more personal computing$/, section: /^revenue$/ },
      ]),
      operatingCashFlow(/^net cash from operations$/),
      capex(/^additions to property and equipment$/, {
        note: "Cash paid. Microsoft also quotes a larger figure on its call that includes finance leases.",
      }),
      depreciation(/^depreciation, amortization, and other$/),
      outflow("buybacks", "Share repurchases", /^common stock repurchased$/),
      outflow("dividends", "Dividends paid", /^common stock cash dividends paid$/),
      inflow("debt_issued", "Debt issued", /^proceeds from issuance of debt/),
      outflow("debt_repaid", "Debt repaid", /^repayments of debt/),
      longTermDebt,
    ],
    notReported: [
      {
        topic: "Segment history",
        note: "Microsoft replaced its three segments with Agents and Infra and Devices and Consumer in fiscal 2027. Older segment figures aren’t comparable unless Microsoft recast them.",
      },
      {
        topic: "Guidance",
        note: "Microsoft gives revenue and capital expenditure guidance on its earnings call, which isn’t filed with the SEC.",
      },
    ],
  },
  {
    ticker: "GOOGL",
    cik: 1652044,
    name: "Alphabet",
    aliases: ["alphabet", "google", "googl", "goog", "google cloud", "youtube"],
    fiscalYearEndMonth: 12,
    exhibits: [/exhibit991/],
    segments: ["services_revenue", "cloud_revenue", "other_bets_revenue"],
    growth: { metric: "cloud_revenue", title: "Google Cloud growth" },
    metrics: [
      revenue(/^revenues$/),
      costOfRevenue(/^cost of revenues$/),
      operatingIncome(/^income from operations$/),
      netIncome,
      eps([{ label: /^diluted (net income|earnings) per (common )?share/, in: "income" }]),
      segment("cloud_revenue", "Google Cloud revenue", /^google cloud$/, /^revenues$/),
      segment(
        "cloud_operating_income",
        "Google Cloud operating income",
        /^google cloud$/,
        /^operating income \(loss\)$/,
      ),
      usd("search_revenue", "Google Search & other revenue", [{ label: /^google search & other$/ }]),
      usd("youtube_ads_revenue", "YouTube ads revenue", [{ label: /^youtube ads$/ }]),
      segment(
        "services_operating_income",
        "Google Services operating income",
        /^google services$/,
        /^operating income \(loss\)$/,
      ),
      segment("services_revenue", "Google Services revenue", /^google services$/, /^revenues$/),
      segment("other_bets_revenue", "Other Bets revenue", /^other bets$/, /^revenues$/),
      segment(
        "other_bets_operating_income",
        "Other Bets operating income (loss)",
        /^other bets$/,
        /^operating income \(loss\)$/,
      ),
      operatingCashFlow(/^net cash provided by operating activities$/),
      capex(/^purchases of property and equipment$/),
      depreciation(/^depreciation (of|and impairment of) property and equipment$/),
      outflow("buybacks", "Share repurchases", /^repurchases of stock$/),
      outflow("dividends", "Dividends paid", /^dividend payments/),
      inflow("debt_issued", "Debt issued", /^proceeds from issuance of debt/),
      outflow("debt_repaid", "Debt repaid", /^repayments of debt/),
      inflow("stock_issued", "Common stock issued for cash", /^proceeds from issuance of common stock/),
      longTermDebt,
    ],
    notReported: [],
  },
  {
    ticker: "AMZN",
    cik: 1018724,
    name: "Amazon",
    aliases: ["amazon", "amzn", "aws", "amazon.com"],
    fiscalYearEndMonth: 12,
    exhibits: [/ex991/],
    segments: ["north_america_revenue", "international_revenue", "cloud_revenue"],
    growth: { metric: "cloud_revenue", title: "AWS growth" },
    metrics: [
      revenue(/^total net sales$/),
      costOfRevenue(/^cost of sales$/),
      operatingIncome(/^operating income$/),
      netIncome,
      eps([{ label: /^diluted earnings per share$/, in: "income" }]),
      segment("cloud_revenue", "AWS revenue", /^net sales$/, /^aws$/),
      segment("cloud_operating_income", "AWS operating income", /^operating income$/, /^aws$/),
      segment(
        "north_america_operating_income",
        "North America operating income",
        /^operating income$/,
        /^north america$/,
      ),
      usd("advertising_revenue", "Advertising services revenue", [{ label: /^advertising services( \(\d\))?$/ }]),
      segment("north_america_revenue", "North America revenue", /^net sales$/, /^north america$/),
      segment("international_revenue", "International revenue", /^net sales$/, /^international$/),
      segment(
        "international_operating_income",
        "International operating income",
        /^operating income( \(loss\))?$/,
        /^international$/,
      ),
      operatingCashFlow(/^net cash provided by \(used in\) operating activities$/),
      capex(/^purchases of property and equipment$/, {
        concepts: ["PaymentsToAcquireProductiveAssets", PPE],
        note: "Gross cash purchases, before proceeds from sales and incentives. Amazon’s free cash flow uses the net figure.",
      }),
      inflow(
        "capex_proceeds",
        "Proceeds from property and equipment sales and incentives",
        /^proceeds from property and equipment sales and incentives$/,
      ),
      depreciation(/^depreciation and amortization of property/),
      inflow("debt_issued", "Long-term debt issued", /^proceeds from long-term debt/),
      outflow("debt_repaid", "Long-term debt repaid", /^repayments of long-term debt/),
      outflow("buybacks", "Share repurchases", /^common stock repurchased$/),
      longTermDebt,
    ],
    notReported: [
      {
        topic: "Share repurchases",
        note: "Amazon’s cash flow statement shows no share repurchases in recent quarters, and it pays no dividend.",
      },
    ],
  },
  {
    ticker: "META",
    cik: 1326801,
    name: "Meta",
    aliases: ["meta", "facebook", "meta platforms", "instagram"],
    fiscalYearEndMonth: 12,
    exhibits: [/xexhibit991/],
    segments: ["family_of_apps_revenue", "reality_labs_revenue"],
    growth: { metric: "advertising_revenue", title: "Advertising growth" },
    metrics: [
      revenue(/^revenue$/),
      costOfRevenue(/^cost of revenue$/),
      operatingIncome(/^income from operations$/),
      netIncome,
      eps([{ label: /^diluted$/, section: /^earnings per share/, in: "income" }]),
      usd("advertising_revenue", "Advertising revenue", [{ label: /^advertising$/ }]),
      segment(
        "family_of_apps_operating_income",
        "Family of Apps operating income",
        /^family of apps$/,
        /^income \(loss\) from operations$/,
      ),
      segment(
        "reality_labs_operating_income",
        "Reality Labs operating income (loss)",
        /^reality labs$/,
        /^income \(loss\) from operations$/,
      ),
      segment("family_of_apps_revenue", "Family of Apps revenue", /^family of apps$/, /^revenue$/),
      segment("reality_labs_revenue", "Reality Labs revenue", /^reality labs$/, /^revenue$/),
      operatingCashFlow(/^net cash provided by operating activities$/),
      capex(/^purchases of property and equipment(, net)?$/, {
        note: "Meta’s own capital expenditures figure adds principal payments on finance leases, listed separately here.",
      }),
      outflow(
        "finance_lease_principal",
        "Principal payments on finance leases",
        /^principal payments on finance leases$/,
      ),
      depreciation(/^depreciation and amortization$/),
      outflow("buybacks", "Share repurchases", /^repurchases of class a common stock$/),
      outflow("dividends", "Dividends paid", /^payments for dividends/),
      inflow("debt_issued", "Long-term debt issued", /^proceeds from issuance of long-term debt/),
      longTermDebt,
    ],
    notReported: [
      { topic: "Cloud revenue", note: "Meta has no cloud segment. It reports Family of Apps and Reality Labs." },
    ],
  },
  {
    ticker: "NVDA",
    cik: 1045810,
    name: "NVIDIA",
    aliases: ["nvidia", "nvda"],
    fiscalYearEndMonth: 1,
    exhibits: [/pr\.htm$/, /cfocommentary/],
    segments: [
      "data_center_revenue",
      "edge_computing_revenue",
      "gaming_revenue",
      "professional_visualization_revenue",
      "automotive_revenue",
    ],
    growth: { metric: "data_center_revenue", title: "Data Center growth" },
    metrics: [
      revenue(/^revenue$/, ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"]),
      costOfRevenue(/^cost of revenue$/),
      operatingIncome(/^operating income$/),
      netIncome,
      eps([{ label: /^diluted$/, section: /^net income per share/, in: "income" }]),
      adjustedEps({ label: /^non-gaap$/, section: /^diluted net income per share( \([a-z]\))?$/ }),
      usd(
        "data_center_revenue",
        "Data Center revenue",
        [{ label: /^data center$/, section: /^revenue by market platform$/ }],
        {
          note: "NVIDIA prints this in billions with one decimal from fiscal 2027, and in millions before.",
        },
      ),
      platform("edge_computing_revenue", "Edge Computing revenue", /^edge computing$/),
      platform("gaming_revenue", "Gaming revenue", /^gaming$/),
      platform(
        "professional_visualization_revenue",
        "Professional Visualization revenue",
        /^professional visualization$/,
      ),
      platform("automotive_revenue", "Automotive revenue", /^automotive( and robotics)?$/),
      usd("gross_profit", "Gross profit", [{ label: /^gross profit$/, in: "income" }], { concepts: ["GrossProfit"] }),
      operatingCashFlow(/^net cash provided by operating activities$/),
      capex(/^purchases? related to property and equipment and intangible assets$/, {
        concepts: ["PaymentsToAcquireProductiveAssets"],
        note: "Includes purchases of intangible assets.",
      }),
      depreciation(/^depreciation and amortization$/),
      outflow("buybacks", "Share repurchases", /^payments related to repurchases of common stock$/),
      outflow("dividends", "Dividends paid", /^dividends paid$/),
      longTermDebt,
    ],
    notReported: [],
  },
  {
    ticker: "AMD",
    cik: 2488,
    name: "AMD",
    aliases: ["amd", "advanced micro devices"],
    fiscalYearEndMonth: 12,
    exhibits: [/991\.htm$/],
    segments: ["data_center_revenue", "client_gaming_revenue", "client_revenue", "gaming_revenue", "embedded_revenue"],
    growth: { metric: "data_center_revenue", title: "Data Center growth" },
    metrics: [
      revenue(/^net revenue$/),
      costOfRevenue(/^total cost of sales$/),
      operatingIncome(/^operating income( \(loss\))?$/),
      netIncome,
      eps([
        { label: /^diluted earnings per share$/, in: "income" },
        { label: /^diluted$/, section: /^earnings (\(loss\) )?per share/, in: "income" },
      ]),
      adjustedEps({ label: /^diluted earnings per share$/, table: /(^|· )non-gaap\b[^·]*$/i }),
      usd("data_center_revenue", "Data Center segment revenue", [
        { label: /^data center( segment)?$/, section: /^net revenue$/ },
        { label: /^net revenue$/, section: /^data center( segment)?$/ },
      ]),
      usd("data_center_operating_income", "Data Center segment operating income", [
        { label: /^data center( segment)?$/, section: /^operating income( \(loss\))?$/ },
        { label: /^operating income( \(loss\))?$/, section: /^data center( segment)?$/ },
      ]),
      usd("client_gaming_revenue", "Client and Gaming segment revenue", [
        { label: /^total client and gaming$/, section: /^client and gaming segment$/ },
      ]),
      segment(
        "client_gaming_operating_income",
        "Client and Gaming segment operating income",
        /^client and gaming( segment)?$/,
        /^operating income( \(loss\))?$/,
      ),
      segment(
        "embedded_operating_income",
        "Embedded segment operating income",
        /^embedded( segment)?$/,
        /^operating income( \(loss\))?$/,
      ),
      segment("client_revenue", "Client revenue", /^client( segment)?$/, /^(net revenue|client and gaming segment)$/),
      segment("gaming_revenue", "Gaming revenue", /^gaming( segment)?$/, /^(net revenue|client and gaming segment)$/),
      segment(
        "embedded_revenue",
        "Embedded segment revenue",
        /^embedded( segment)?$/,
        /^(net revenue|client and gaming segment)$/,
      ),
      usd(
        "operating_cash_flow",
        "Cash flow from operations",
        [
          { label: /^net cash provided by operating activities of continuing operations$/, in: "cashflow" },
          { label: /^net cash provided by operating activities$/, in: "cashflow" },
        ],
        {
          concepts: ["NetCashProvidedByUsedInOperatingActivities"],
          note: "Continuing operations, which AMD’s own free cash flow is based on. It leaves out ZT Systems’ manufacturing business, which AMD owned for part of 2025.",
        },
      ),
      capex(/^purchases of property and equipment$/),
      depreciation(/^depreciation and amortization$/),
      outflow("buybacks", "Share repurchases", /^repurchases of common stock$/),
      usd("long_term_debt", "Long-term debt", [{ label: /^long-term debt/, in: "balance" }]),
    ],
    notReported: [],
  },
  {
    ticker: "ANET",
    cik: 1596532,
    name: "Arista Networks",
    aliases: ["arista", "anet", "arista networks"],
    fiscalYearEndMonth: 12,
    exhibits: [/ex991/],
    segments: ["product_revenue", "service_revenue"],
    growth: { metric: "revenue", title: "Revenue growth" },
    metrics: [
      revenue(/^total revenue$/),
      costOfRevenue(/^total cost of revenue$/),
      operatingIncome(/^income from operations$/),
      netIncome,
      eps([{ label: /^diluted$/, section: /^(net income|earnings) per share/, in: "income" }]),
      adjustedEps({ label: /^non-gaap diluted net income per share\d?$/ }),
      usd("gross_profit", "Gross profit", [{ label: /^(total )?gross profit$/, in: "income" }], {
        concepts: ["GrossProfit"],
      }),
      usd("product_revenue", "Product revenue", [{ label: /^product$/, section: /^revenue$/, in: "income" }]),
      usd("service_revenue", "Service revenue", [{ label: /^service$/, section: /^revenue$/, in: "income" }]),
      operatingCashFlow(/^net cash provided by operating activities$/),
      capex(/^purchases of property(,| and) equipment( and intangible assets)?$/),
      outflow("buybacks", "Share repurchases", /^repurchases? of common stock$/),
    ],
    notReported: [
      {
        topic: "Quarterly cash flow",
        note: "Arista’s release gives cash flow for the year to date only, so a quarter has to be found by subtraction.",
      },
      {
        topic: "Customer concentration by quarter",
        note: "Arista names its largest customers’ share of revenue in the 10-K, not in the release.",
      },
    ],
  },
  {
    ticker: "AAPL",
    cik: 320193,
    name: "Apple",
    aliases: ["apple", "aapl", "iphone"],
    fiscalYearEndMonth: 9,
    exhibits: [/ex991/],
    segments: ["iphone_revenue", "mac_revenue", "ipad_revenue", "wearables_revenue", "services_revenue"],
    growth: { metric: "services_revenue", title: "Services growth" },
    metrics: [
      revenue(/^total net sales$/),
      costOfRevenue(/^total cost of sales$/),
      operatingIncome(/^operating income$/),
      netIncome,
      eps([{ label: /^diluted$/, section: /^earnings per share/, in: "income" }]),
      category("iphone_revenue", "iPhone revenue", /^iphone$/),
      category("mac_revenue", "Mac revenue", /^mac$/),
      category("ipad_revenue", "iPad revenue", /^ipad$/),
      category("wearables_revenue", "Wearables, Home and Accessories revenue", /^wearables, home and accessories$/),
      category("services_revenue", "Services revenue", /^services$/),
      usd("greater_china_revenue", "Greater China revenue", [
        { label: /^greater china$/, section: /net sales by reportable segment$/ },
      ]),
      operatingCashFlow(/^cash generated by operating activities$/),
      capex(/^payments for acquisition of property, plant and equipment$/),
      depreciation(/^depreciation and amortization$/),
      outflow("buybacks", "Share repurchases", /^repurchases of common stock$/),
      outflow("dividends", "Dividends paid", /^payments for dividends and dividend equivalents$/),
      inflow("debt_issued", "Term debt issued", /^proceeds from issuance of term debt/),
      outflow("debt_repaid", "Term debt repaid", /^repayments of term debt$/),
      usd("long_term_debt", "Long-term debt", [
        { label: /^term debt$/, section: /^non-current liabilities$/, in: "balance" },
      ]),
    ],
    notReported: [
      {
        topic: "Quarterly cash flow",
        note: "Apple’s release gives cash flow for the year to date only, so a quarter has to be found by subtraction.",
      },
      {
        topic: "Guidance",
        note: "Apple gives its outlook on the earnings call, which isn’t filed with the SEC.",
      },
      {
        topic: "Profit by business line",
        note: "The release splits sales by product and by region but gives no profit for either. The 10-Q and 10-K have operating income by region.",
      },
    ],
  },
  {
    ticker: "PLTR",
    cik: 1321655,
    name: "Palantir",
    aliases: ["palantir", "pltr", "palantir technologies"],
    fiscalYearEndMonth: 12,
    exhibits: [/ex991/],
    segments: ["us_commercial_revenue", "us_government_revenue"],
    growth: { metric: "us_commercial_revenue", title: "U.S. commercial growth" },
    metrics: [
      revenue(/^revenue$/),
      costOfRevenue(/^cost of revenue$/),
      operatingIncome(/^income from operations$/),
      usd("net_income", "Net income", [{ label: /^net income attributable to common stockholders$/, in: "income" }], {
        concepts: ["NetIncomeLoss"],
        note: "Attributable to common stockholders, which is the figure Palantir quotes.",
      }),
      eps([{ label: /^(net )?earnings per share attributable to common stockholders, diluted$/, in: "income" }]),
      adjustedEps({ label: /^adjusted earnings per share, diluted$/ }),
      usd("gross_profit", "Gross profit", [{ label: /^gross profit$/, in: "income" }], { concepts: ["GrossProfit"] }),
      inSentence("us_commercial_revenue", "U.S. commercial revenue", "U\\.?S\\.? commercial revenue"),
      inSentence("us_government_revenue", "U.S. government revenue", "U\\.?S\\.? government revenue"),
      operatingCashFlow(/^net cash provided by operating activities$/),
      capex(/^purchases of property and equipment$/),
      depreciation(/^depreciation and amortization$/),
      outflow("buybacks", "Share repurchases", /^repurchases of common stock$/, { occasional: true }),
    ],
    notReported: [
      {
        topic: "Quarterly cash flow",
        note: "Palantir’s cash flow statement covers the year to date only, so a quarter has to be found by subtraction.",
      },
      {
        topic: "Business lines",
        note: "The release gives U.S. commercial and U.S. government revenue in its text. The 10-Q has the full split into government and commercial, with each one’s profit.",
      },
      { topic: "Debt", note: "Palantir’s balance sheet shows no debt." },
    ],
  },
];

export function findCompany(query: string): Company | undefined {
  const wanted = query.trim().toLowerCase();
  return COMPANIES.find(
    (c) => c.aliases.includes(wanted) || c.name.toLowerCase() === wanted || String(c.cik) === wanted.replace(/^0+/, ""),
  );
}
