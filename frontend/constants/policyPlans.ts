import type { InsuranceType, PolicyPlanType } from "@/types";
import type { Tone } from "@/constants/insurance";

export const GRACE_PERIOD_DAYS = 14;
export const POLICY_TERM_MONTHS = 12;
export const RENEWAL_WINDOW_DAYS = 30;
export const INSTALMENT_OPTIONS = [3, 6, 12] as const;
export const INSTALMENT_PERIOD_DAYS = 30;

export const POLICY_TYPE_CONFIG: Record<PolicyPlanType, { label: string; labelZh: string }> = {
  car: { label: "Car", labelZh: "汽车保险" },
  motor: { label: "Motor", labelZh: "摩托车保险" },
  travel: { label: "Travel", labelZh: "旅游保险" },
  health: { label: "Health", labelZh: "健康保险" },
};

// Claims are filed under four insurance types (car, motor, travel, health) and
// the policy module sells plans of the same four types, which are also the
// on-chain PolicyType values. A claim links to a policy of its own type.
export const CLAIM_TO_POLICY_TYPE: Record<InsuranceType, PolicyPlanType> = {
  car: "car",
  motor: "motor",
  travel: "travel",
  health: "health",
};

// The backend's GET /api/policies/plans is the source of truth for planId,
// name, tier and premium (see lib/policyApi.ts). This static table only adds
// display-only extras the API doesn't return, keyed by the same numeric
// planId (1-12) the backend uses. Travel plans are annual multi-trip plans,
// because every policy runs for 12 months on-chain. Benefit amounts are sample
// figures for the demo, not real insurer products.
export interface PlanBenefit {
  name: string;
  amount: string; // the most the plan pays for this benefit
  info: string; // what the benefit covers, shown in the (i) tooltip
}

const CAR_DOCS = ["Police report", "Repair estimate", "Photos of damage"];
const TRAVEL_DOCS = ["Itinerary or boarding pass", "Airline or hotel notice", "Receipts"];
const HEALTH_DOCS = ["Medical bills", "Doctor's report"];

const TP_INJURY: PlanBenefit = {
  name: "Third-party injury & death",
  amount: "Unlimited",
  info: "Claims from other people injured or killed in an accident you cause.",
};
const tpProperty = (amount: string): PlanBenefit => ({
  name: "Third-party property damage",
  amount,
  info: "Damage you cause to other people's vehicles or property.",
});

export const PLAN_META: Record<number, { coverageSummary: string; documentChecklist: string[]; benefits: PlanBenefit[] }> = {
  1: {
    coverageSummary: "Third-party liability up to RM 500,000",
    documentChecklist: CAR_DOCS,
    benefits: [
      TP_INJURY,
      tpProperty("RM 500,000"),
      { name: "Towing", amount: "RM 200", info: "Towing to the nearest approved workshop after a breakdown or accident." },
    ],
  },
  2: {
    coverageSummary: "Own damage + third-party liability up to RM 1,000,000",
    documentChecklist: CAR_DOCS,
    benefits: [
      { name: "Own damage", amount: "RM 80,000", info: "Repairs to your own car after an accident, fire or theft, up to its market value." },
      TP_INJURY,
      tpProperty("RM 1,000,000"),
      { name: "Driver personal accident", amount: "RM 20,000", info: "Paid if the driver dies or is permanently disabled in a car accident." },
      { name: "Towing", amount: "RM 300", info: "Towing to the nearest approved workshop after a breakdown or accident." },
    ],
  },
  3: {
    coverageSummary: "Full comprehensive cover, windscreen and flood damage included",
    documentChecklist: CAR_DOCS,
    benefits: [
      { name: "Own damage", amount: "RM 150,000", info: "Repairs to your own car after an accident, fire or theft, up to its market value." },
      { name: "Flood & natural disaster", amount: "RM 150,000", info: "Damage to your car from flood, storm, landslide or falling trees." },
      TP_INJURY,
      tpProperty("RM 3,000,000"),
      { name: "Windscreen", amount: "RM 2,000", info: "Repair or replacement of broken windscreen and windows, without losing your no-claim discount." },
      { name: "Driver & passenger accident", amount: "RM 50,000", info: "Paid per person if the driver or a passenger dies or is permanently disabled in a car accident." },
      { name: "Towing", amount: "RM 500", info: "Towing to the nearest approved workshop after a breakdown or accident." },
    ],
  },
  4: {
    coverageSummary: "Motorcycle third-party liability up to RM 100,000",
    documentChecklist: CAR_DOCS,
    benefits: [
      TP_INJURY,
      tpProperty("RM 100,000"),
      { name: "Rider personal accident", amount: "RM 5,000", info: "Paid if the rider dies or is permanently disabled in a road accident." },
    ],
  },
  5: {
    coverageSummary: "Motorcycle theft + third-party liability up to RM 250,000",
    documentChecklist: CAR_DOCS,
    benefits: [
      { name: "Theft", amount: "RM 8,000", info: "The market value of your motorcycle if it is stolen and not recovered." },
      TP_INJURY,
      tpProperty("RM 250,000"),
      { name: "Rider personal accident", amount: "RM 10,000", info: "Paid if the rider dies or is permanently disabled in a road accident." },
    ],
  },
  6: {
    coverageSummary: "Full comprehensive motorcycle cover, flood damage included",
    documentChecklist: CAR_DOCS,
    benefits: [
      { name: "Own damage & theft", amount: "RM 15,000", info: "Repairs to your motorcycle after an accident or fire, or its market value if stolen." },
      { name: "Flood & natural disaster", amount: "RM 15,000", info: "Damage to your motorcycle from flood, storm, landslide or falling trees." },
      TP_INJURY,
      tpProperty("RM 500,000"),
      { name: "Rider personal accident", amount: "RM 20,000", info: "Paid if the rider dies or is permanently disabled in a road accident." },
      { name: "Towing", amount: "RM 200", info: "Towing to the nearest approved workshop after a breakdown or accident." },
    ],
  },
  7: {
    coverageSummary: "Annual multi-trip: flight delay and baggage loss up to RM 3,000",
    documentChecklist: TRAVEL_DOCS,
    benefits: [
      { name: "Flight delay", amount: "RM 1,000", info: "RM 200 for every full 6 hours your flight is delayed, up to this amount per trip." },
      { name: "Baggage loss or damage", amount: "RM 2,000", info: "Checked baggage and personal items lost, stolen or damaged during a trip." },
      { name: "Accidental death", amount: "RM 50,000", info: "Paid to your family if you die in an accident while travelling." },
    ],
  },
  8: {
    coverageSummary: "Annual multi-trip: trip cancellation, delay and baggage up to RM 10,000",
    documentChecklist: TRAVEL_DOCS,
    benefits: [
      { name: "Trip cancellation", amount: "RM 5,000", info: "Non-refundable travel and hotel costs if you must cancel for illness, injury or a family emergency." },
      { name: "Flight delay", amount: "RM 2,000", info: "RM 200 for every full 6 hours your flight is delayed, up to this amount per trip." },
      { name: "Baggage loss or damage", amount: "RM 3,000", info: "Checked baggage and personal items lost, stolen or damaged during a trip." },
      { name: "Accidental death & disablement", amount: "RM 100,000", info: "Paid if you die or are permanently disabled in an accident while travelling." },
    ],
  },
  9: {
    coverageSummary: "Annual multi-trip: full cover plus medical emergency abroad up to RM 300,000",
    documentChecklist: TRAVEL_DOCS,
    benefits: [
      { name: "Medical expenses abroad", amount: "RM 300,000", info: "Hospital and doctor bills if you fall ill or are injured overseas." },
      { name: "Emergency evacuation", amount: "RM 200,000", info: "Medical transport to the nearest suitable hospital, or home to Malaysia." },
      { name: "Trip cancellation", amount: "RM 10,000", info: "Non-refundable travel and hotel costs if you must cancel for illness, injury or a family emergency." },
      { name: "Flight delay", amount: "RM 3,000", info: "RM 200 for every full 6 hours your flight is delayed, up to this amount per trip." },
      { name: "Baggage loss or damage", amount: "RM 5,000", info: "Checked baggage and personal items lost, stolen or damaged during a trip." },
      { name: "Accidental death & disablement", amount: "RM 250,000", info: "Paid if you die or are permanently disabled in an accident while travelling." },
    ],
  },
  10: {
    coverageSummary: "Inpatient hospitalisation up to RM 50,000/year",
    documentChecklist: HEALTH_DOCS,
    benefits: [
      { name: "Annual limit", amount: "RM 50,000", info: "The most the plan pays for all hospital claims in one policy year." },
      { name: "Hospital room & board", amount: "RM 150 / day", info: "Your daily hospital room and meals, up to this rate." },
      { name: "Surgical fees", amount: "As charged", info: "Surgeon and anaesthetist fees for an inpatient operation, within the annual limit." },
      { name: "Death benefit", amount: "RM 10,000", info: "Paid to your nominee if you die during the policy period." },
    ],
  },
  11: {
    coverageSummary: "Inpatient + outpatient cover up to RM 150,000/year",
    documentChecklist: HEALTH_DOCS,
    benefits: [
      { name: "Annual limit", amount: "RM 150,000", info: "The most the plan pays for all hospital and clinic claims in one policy year." },
      { name: "Hospital room & board", amount: "RM 250 / day", info: "Your daily hospital room and meals, up to this rate." },
      { name: "Surgical fees", amount: "As charged", info: "Surgeon and anaesthetist fees for an inpatient operation, within the annual limit." },
      { name: "Outpatient treatment", amount: "RM 5,000 / year", info: "Specialist visits, dialysis and cancer treatment that don't need a hospital stay." },
      { name: "Death benefit", amount: "RM 50,000", info: "Paid to your nominee if you die during the policy period." },
      { name: "Total & permanent disability", amount: "RM 50,000", info: "Paid if illness or injury leaves you permanently unable to work." },
    ],
  },
  12: {
    coverageSummary: "Full inpatient, outpatient and surgery cover up to RM 500,000/year",
    documentChecklist: HEALTH_DOCS,
    benefits: [
      { name: "Annual limit", amount: "RM 500,000", info: "The most the plan pays for all hospital and clinic claims in one policy year." },
      { name: "Hospital room & board", amount: "RM 400 / day", info: "Your daily hospital room and meals, up to this rate." },
      { name: "Surgical fees", amount: "As charged", info: "Surgeon and anaesthetist fees for an inpatient operation, within the annual limit." },
      { name: "Outpatient treatment", amount: "RM 15,000 / year", info: "Specialist visits, dialysis and cancer treatment that don't need a hospital stay." },
      { name: "Death benefit", amount: "RM 100,000", info: "Paid to your nominee if you die during the policy period." },
      { name: "Total & permanent disability", amount: "RM 100,000", info: "Paid if illness or injury leaves you permanently unable to work." },
      { name: "Additional accidental death", amount: "RM 100,000", info: "Paid on top of the death benefit if death is caused by an accident." },
    ],
  },
};

// Same tone vocabulary as STATUS_CONFIG in constants/insurance.ts.
export const POLICY_STATUS_CONFIG: Record<string, { label: string; labelZh: string; tone: Tone }> = {
  PendingPayment: { label: "Pending Payment", labelZh: "待付款", tone: "caution" },
  Active: { label: "Active", labelZh: "有效", tone: "success" },
  GracePeriod: { label: "Grace Period", labelZh: "宽限期", tone: "caution" },
  Lapsed: { label: "Lapsed", labelZh: "失效", tone: "critical" },
  Expired: { label: "Expired", labelZh: "已过期", tone: "neutral" },
};
