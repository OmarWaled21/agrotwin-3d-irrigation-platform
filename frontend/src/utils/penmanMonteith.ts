import type { ET0Result, FertigationRecipe, RecipePreset, WeatherTelemetry } from '@/types/farm';

const STEFAN_BOLTZMANN_MJ = 4.903e-9;
const ALBEDO = 0.23;

export const RECIPE_PRESETS: Record<FertigationRecipe, RecipePreset> = {
  Balanced: {
    name: 'Balanced',
    targetEcMsCm: 1.85,
    targetPh: 6.1,
    npkRatio: '20-20-20 + TE',
    ec1DosingMlMin: 120,
    ec2DosingMlMin: 85,
    phDosingMlMin: 22,
    description: 'General maintenance nutrient profile for established canopies.',
  },
  Vegetative: {
    name: 'Vegetative',
    targetEcMsCm: 1.65,
    targetPh: 5.9,
    npkRatio: '28-14-14 + Mg',
    ec1DosingMlMin: 145,
    ec2DosingMlMin: 70,
    phDosingMlMin: 26,
    description: 'Nitrogen-forward ratio supporting rapid leaf and stem expansion.',
  },
  Flowering: {
    name: 'Flowering',
    targetEcMsCm: 2.1,
    targetPh: 6.0,
    npkRatio: '15-30-15 + B',
    ec1DosingMlMin: 110,
    ec2DosingMlMin: 125,
    phDosingMlMin: 24,
    description: 'Phosphorus and calcium enrichment for blossom initiation.',
  },
  Fruiting: {
    name: 'Fruiting',
    targetEcMsCm: 2.45,
    targetPh: 6.2,
    npkRatio: '12-12-36 + Ca',
    ec1DosingMlMin: 135,
    ec2DosingMlMin: 140,
    phDosingMlMin: 28,
    description: 'High-potassium finish formula for fruit density and brix.',
  },
};

/**
 * Saturation vapor pressure (kPa) at air temperature T (deg C).
 */
export function saturationVaporPressureKpa(tempC: number): number {
  return 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
}

/**
 * Slope of saturation vapor pressure curve Delta (kPa / deg C).
 */
export function vaporPressureSlope(tempC: number): number {
  const es = saturationVaporPressureKpa(tempC);
  const denom = tempC + 237.3;
  return (4098 * es) / (denom * denom);
}

/**
 * Atmospheric pressure (kPa) from elevation (m) per FAO-56 Eq. 7.
 */
export function atmosphericPressureFromElevation(elevationM: number): number {
  return 101.3 * Math.pow((293 - 0.0065 * elevationM) / 293, 5.26);
}

/**
 * Psychrometric constant gamma (kPa / deg C) per FAO-56 Eq. 8.
 */
export function psychrometricConstant(pressureKpa: number): number {
  return 0.000665 * pressureKpa;
}

/**
 * Computes FAO-56 Penman-Monteith reference evapotranspiration (ET0)
 * and crop evapotranspiration (ETc).
 */
export function calculatePenmanMonteithET0(
  weather: WeatherTelemetry,
  kc: number,
  applicationRateMmHr = 8.5,
): ET0Result {
  const tempC = weather.temperatureC;
  const rh = Math.min(100, Math.max(5, weather.relativeHumidityPct));
  const windMs = Math.max(0.1, weather.windSpeedMs);
  const rs = Math.max(0, weather.solarRadiationMjM2Day);
  const pressureKpa =
    weather.atmosphericPressureKpa > 0
      ? weather.atmosphericPressureKpa
      : atmosphericPressureFromElevation(weather.elevationM);

  const es = saturationVaporPressureKpa(tempC);
  const ea = es * (rh / 100);
  const vpdKpa = Math.max(0, es - ea);

  const delta = vaporPressureSlope(tempC);
  const gamma = psychrometricConstant(pressureKpa);

  // Net shortwave radiation Rns = (1 - albedo) * Rs
  const rns = (1 - ALBEDO) * rs;

  // Estimate clear-sky radiation Rso (~30 MJ/m2/day nominal mid-latitude clear day scaled by elevation)
  const rso = Math.max(rs, (0.75 + 2e-5 * weather.elevationM) * 32.0);
  const rsRatio = Math.min(1.0, Math.max(0.25, rs / rso));

  // Net longwave radiation Rnl (FAO-56 Eq. 39)
  const tempK = tempC + 273.16;
  const tempK4 = Math.pow(tempK, 4);
  const rnl =
    STEFAN_BOLTZMANN_MJ *
    tempK4 *
    (0.34 - 0.14 * Math.sqrt(Math.max(0.01, ea))) *
    (1.35 * rsRatio - 0.35);

  const netRadiationMjM2Day = Math.max(0, rns - rnl);

  // Soil heat flux G = 0 for daily calculation
  const numerator =
    0.408 * delta * netRadiationMjM2Day +
    gamma * (900 / (tempC + 273)) * windMs * vpdKpa;
  const denominator = delta + gamma * (1 + 0.34 * windMs);

  const et0MmDay = Math.max(0, numerator / denominator);
  const safeKc = Math.max(0.1, kc);
  const etcMmDay = et0MmDay * safeKc;
  const safeAppRate = Math.max(0.5, applicationRateMmHr);
  const recommendedIrrigationMin = (etcMmDay / safeAppRate) * 60;

  return {
    et0MmDay: Number(et0MmDay.toFixed(2)),
    etcMmDay: Number(etcMmDay.toFixed(2)),
    cropCoefficientKc: Number(safeKc.toFixed(2)),
    vpdKpa: Number(vpdKpa.toFixed(2)),
    netRadiationMjM2Day: Number(netRadiationMjM2Day.toFixed(2)),
    recommendedIrrigationMin: Math.round(recommendedIrrigationMin),
  };
}
