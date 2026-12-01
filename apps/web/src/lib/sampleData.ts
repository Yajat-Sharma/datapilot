const SAMPLE_SALES_CSV = `Order ID,Order Date,Region,Plan,Units Sold,Revenue,Customer Note
1001,2026-10-01,North,Pro Plan,12,1440,Repeat enterprise buyer
1002,2026-10-02,South,Starter,5,250,New signup
1003,2026-10-03,West,Pro Plan,15,1800,Annual contract
1004,2026-10-04,East,pro plan,8,960,  Needs onboarding call  
1005,2026-10-05,North,Enterprise,30,6000,Multi-team rollout
1006,2026-10-06,South,Starter,4,200,Self-serve checkout
1007,2026-10-07,West,PRO PLAN,10,,Missing revenue check
1008,2026-10-08,East,Pro Plan,11,1320,Standard renewal
1009,2026-10-09,North,Enterprise,25,5000,Quarterly expansion
1010,2026-10-10,South,Starter,6,300,Referral lead
1011,2026-10-11,West,Enterprise,95,28500,Major flagship deal
1012,2026-10-12,East,Pro Plan,14,1680,Upgraded from Starter
1012,2026-10-12,East,Pro Plan,14,1680,Upgraded from Starter
1013,2026-10-13,North,Starter,7,350,Monthly billing
`;

export function createSampleCsvFile(): File {
  return new File([SAMPLE_SALES_CSV], "sample_sales_data.csv", {
    type: "text/csv",
  });
}
