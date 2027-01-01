// Runtime checks for what the data service sends about funds (#691). As in dataServiceRows, only the fields whose
// absence or wrong type would crash or mislead a page are checked; everything else passes through.

import { z } from 'zod';

export const fundRow = z.looseObject({
  scheme_code: z.number(),
  base_name: z.string(),
  fund_house: z.string(),
  category: z.string(),
});

export const fundList = z.array(fundRow);

export const fundPage = z.looseObject({ total: z.number(), limit: z.number(), offset: z.number(), items: fundList });

/** A page asked with `with_total=false`: the service sends `total: null`. */
export const uncountedFundPage = fundPage.extend({ total: z.number().nullable() });

export const navSeries = z.array(z.looseObject({ date: z.string(), nav: z.number() }));

export const fundPeerStats = z.looseObject({
  peer_group: z.string(),
  count: z.number(),
});

export const fundFacets = z.looseObject({
  categories: z.array(z.string()),
  sub_categories: z.record(z.string(), z.array(z.string())),
  fund_houses: z.array(z.string()),
});
