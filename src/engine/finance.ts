import type { FinancialAssumptions, FinancialSummary } from '../types/studio';

export interface FinancialKpisInput {
  totalGfaSqm: number;
  residentialNfaSqm: number;
  commercialNfaSqm: number;
  officeNfaSqm: number;
  podiumGfaSqm: number;
  towerGfaSqm: number;
  parkingBays: number;
}

/**
 * Compute Development Pro-Forma Financial Summary:
 * GDV, Hard & Soft Development Costs, S-curve Finance Cost, Total Development Cost (TDC),
 * Net Profit, Profit on Cost (PoC%), Profit on GDV%, Residual Land Value (RLV),
 * and Accommodation Value (AV per GFA m²).
 */
export function computeFinancialSummary(
  kpisBase: FinancialKpisInput,
  assumptions: FinancialAssumptions
): FinancialSummary {
  const resNfa = Math.max(0, kpisBase.residentialNfaSqm);
  const comNfa = Math.max(0, kpisBase.commercialNfaSqm);
  const offNfa = Math.max(0, kpisBase.officeNfaSqm);
  const podiumGfa = Math.max(0, kpisBase.podiumGfaSqm);
  const towerGfa = Math.max(0, kpisBase.towerGfaSqm);
  const totalGfa = Math.max(0, kpisBase.totalGfaSqm);
  const parkingBays = Math.max(0, kpisBase.parkingBays);

  // Gross Development Value (GDV) in Millions
  const gdvResidentialM = (resNfa * assumptions.resSalePricePerSqm) / 1e6;
  const gdvCommercialM = (comNfa * assumptions.comValuePerSqm) / 1e6;
  const gdvOfficeM = (offNfa * assumptions.officeValuePerSqm) / 1e6;
  const gdvCarparkM = (parkingBays * assumptions.carparkPricePerBay) / 1e6;
  const totalGdvM = gdvResidentialM + gdvCommercialM + gdvOfficeM + gdvCarparkM;

  // Hard Construction & Basement Carpark Costs in Millions
  const hardConstructionM =
    (podiumGfa * assumptions.podiumConstructionPerSqm +
      towerGfa * assumptions.towerConstructionPerSqm) /
    1e6;
  const basementCostM = (parkingBays * assumptions.basementCostPerBay) / 1e6;
  const baseHardM = hardConstructionM + basementCostM;

  // Soft / Professional Fees, Marketing & Contingency in Millions
  const professionalFeesM = baseHardM * (Math.max(0, assumptions.professionalFeesPct) / 100);
  const marketingM = totalGdvM * (Math.max(0, assumptions.marketingPct) / 100);
  const softAndMarketingM = professionalFeesM + marketingM;
  const contingencyM = baseHardM * (Math.max(0, assumptions.contingencyPct) / 100);

  // Land Cost & S-Curve Interest / Finance Cost in Millions
  const landCostM = Math.max(0, assumptions.landCostTotalM);
  const durationYears = Math.max(0, assumptions.constructionMonths) / 12;
  const financeRate = Math.max(0, assumptions.financeRatePct) / 100;
  const preFinanceTotalM = baseHardM + softAndMarketingM + contingencyM + landCostM;
  const financeCostM = preFinanceTotalM * 0.5 * financeRate * durationYears;

  const totalDevCostM = preFinanceTotalM + financeCostM;

  // Profitability
  const netProfitM = totalGdvM - totalDevCostM;
  const profitOnCostPct = totalDevCostM > 0 ? (netProfitM / totalDevCostM) * 100 : 0;
  const profitOnGdvPct = totalGdvM > 0 ? (netProfitM / totalGdvM) * 100 : 0;

  // Residual Land Value (RLV) & Accommodation Value (AV)
  const targetPocRatio = Math.max(0, assumptions.targetProfitOnCostPct) / 100;
  const nonLandTdcM = totalDevCostM - landCostM;
  const residualLandValueM = Math.max(0, totalGdvM / (1 + targetPocRatio) - nonLandTdcM);
  const accommodationValuePerSqm =
    totalGfa > 0 ? (residualLandValueM * 1e6) / Math.max(1, totalGfa) : 0;

  return {
    currencySymbol: assumptions.currencySymbol,
    gdvResidentialM,
    gdvCommercialM,
    gdvOfficeM,
    gdvCarparkM,
    totalGdvM,
    hardConstructionM,
    basementCostM,
    softAndMarketingM,
    contingencyM,
    financeCostM,
    landCostM,
    totalDevCostM,
    netProfitM,
    profitOnCostPct,
    profitOnGdvPct,
    residualLandValueM,
    accommodationValuePerSqm,
  };
}
