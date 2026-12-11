import math
from typing import Optional

from app.schemas.farm import ET0Request, ET0Result, WeatherTelemetry


class PenmanMonteithService:
    """FAO-56 Penman-Monteith reference (ET0) and crop (ETc) evapotranspiration calculator."""

    SOLAR_CONSTANT_GSC = 0.0820  # MJ m-2 min-1
    STEFAN_BOLTZMANN = 4.903e-9  # MJ K-4 m-2 day-1
    ALBEDO = 0.23
    WM2_TO_MJM2DAY = 0.0864

    @staticmethod
    def atmospheric_pressure_kpa(elevation_m: float) -> float:
        """Compute atmospheric pressure P(z) in kPa per FAO-56 Eq. 7."""
        return 101.3 * (((293.0 - 0.0065 * elevation_m) / 293.0) ** 5.26)

    @staticmethod
    def psychrometric_constant(pressure_kpa: float) -> float:
        """Compute psychrometric constant gamma in kPa/C per FAO-56 Eq. 8."""
        return 0.000665 * pressure_kpa

    @staticmethod
    def saturation_vapor_pressure(temp_c: float) -> float:
        """Compute saturation vapor pressure e_o(T) in kPa per FAO-56 Eq. 11."""
        return 0.6108 * math.exp((17.27 * temp_c) / (temp_c + 237.3))

    @staticmethod
    def vapor_pressure_slope(temp_c: float) -> float:
        """Compute slope of saturation vapor pressure curve Delta in kPa/C per FAO-56 Eq. 13."""
        e_t = PenmanMonteithService.saturation_vapor_pressure(temp_c)
        return (4098.0 * e_t) / ((temp_c + 237.3) ** 2)

    @classmethod
    def extraterrestrial_radiation(cls, latitude_deg: float, day_of_year: int) -> float:
        """Compute extraterrestrial radiation Ra in MJ/m2/day per FAO-56 Eq. 21-25."""
        lat_rad = math.radians(latitude_deg)
        angle = (2.0 * math.pi / 365.0) * day_of_year
        d_r = 1.0 + 0.033 * math.cos(angle)
        solar_dec = 0.409 * math.sin(angle - 1.39)
        cos_arg = max(-1.0, min(1.0, -math.tan(lat_rad) * math.tan(solar_dec)))
        omega_s = math.acos(cos_arg)
        ra = (
            (24.0 * 60.0 / math.pi)
            * cls.SOLAR_CONSTANT_GSC
            * d_r
            * (
                omega_s * math.sin(lat_rad) * math.sin(solar_dec)
                + math.cos(lat_rad) * math.cos(solar_dec) * math.sin(omega_s)
            )
        )
        return max(0.1, ra)

    @classmethod
    def convert_solar_radiation_to_mj(cls, solar_radiation: float) -> float:
        """Convert W/m2 to MJ/m2/day if input > 45; otherwise preserve MJ/m2/day."""
        if solar_radiation > 45.0:
            return solar_radiation * cls.WM2_TO_MJM2DAY
        return max(0.0, solar_radiation)

    @classmethod
    def calculate(
        cls,
        request: ET0Request,
    ) -> ET0Result:
        """Execute full FAO-56 Penman-Monteith ET0, ETc, and irrigation duration calculation."""
        t_min = request.temp_min_c if request.temp_min_c is not None else request.temperature_c
        t_max = request.temp_max_c if request.temp_max_c is not None else request.temperature_c
        if t_min > t_max:
            t_min, t_max = t_max, t_min
        t_mean = (
            (t_min + t_max) / 2.0
            if (request.temp_min_c is not None and request.temp_max_c is not None)
            else request.temperature_c
        )

        pressure_kpa = cls.atmospheric_pressure_kpa(request.elevation_m)
        gamma = cls.psychrometric_constant(pressure_kpa)

        if request.temp_min_c is not None and request.temp_max_c is not None:
            e_s = (
                cls.saturation_vapor_pressure(t_max)
                + cls.saturation_vapor_pressure(t_min)
            ) / 2.0
        else:
            e_s = cls.saturation_vapor_pressure(t_mean)

        e_a = e_s * (request.humidity_pct / 100.0)
        vpd = max(0.0, e_s - e_a)
        delta = cls.vapor_pressure_slope(t_mean)

        r_s = cls.convert_solar_radiation_to_mj(request.solar_radiation)
        r_ns = (1.0 - cls.ALBEDO) * r_s

        r_a = cls.extraterrestrial_radiation(request.latitude_deg, request.day_of_year)
        r_so = max(0.1, (0.75 + 2e-5 * request.elevation_m) * r_a)
        rs_rso_ratio = max(0.3, min(1.0, r_s / r_so))

        t_max_k4 = (t_max + 273.16) ** 4
        t_min_k4 = (t_min + 273.16) ** 4
        net_emissivity = max(0.05, 0.34 - 0.14 * math.sqrt(max(0.0, e_a)))
        cloud_factor = max(0.05, 1.35 * rs_rso_ratio - 0.35)
        r_nl = (
            cls.STEFAN_BOLTZMANN
            * ((t_max_k4 + t_min_k4) / 2.0)
            * net_emissivity
            * cloud_factor
        )
        r_n = r_ns - r_nl

        u_2 = max(0.0, request.wind_speed_ms)
        numerator = (0.408 * delta * r_n) + (
            gamma * (900.0 / (t_mean + 273.0)) * u_2 * vpd
        )
        denominator = delta + gamma * (1.0 + 0.34 * u_2)
        et0 = max(0.0, numerator / denominator)
        etc = et0 * request.kc

        raw_minutes = (etc / request.application_rate_mm_hr) * 60.0
        recommended_duration_min = int(max(10, min(180, round(raw_minutes))))

        return ET0Result(
            pressure_kpa=round(pressure_kpa, 4),
            gamma_kpa_c=round(gamma, 6),
            e_s_kpa=round(e_s, 4),
            e_a_kpa=round(e_a, 4),
            vpd_kpa=round(vpd, 4),
            delta_kpa_c=round(delta, 4),
            rs_mj_m2_day=round(r_s, 4),
            r_ns_mj_m2_day=round(r_ns, 4),
            r_nl_mj_m2_day=round(r_nl, 4),
            r_n_mj_m2_day=round(r_n, 4),
            et0_mm_day=round(et0, 4),
            etc_mm_day=round(etc, 4),
            kc=request.kc,
            recommended_duration_min=recommended_duration_min,
        )

    @classmethod
    def calculate_from_weather(
        cls,
        weather: WeatherTelemetry,
        kc: float = 1.0,
        application_rate_mm_hr: float = 8.0,
    ) -> ET0Result:
        """Convenience helper to compute ET0/ETc directly from WeatherTelemetry."""
        req = ET0Request(
            temperature_c=weather.temperature_c,
            temp_min_c=weather.temp_min_c,
            temp_max_c=weather.temp_max_c,
            humidity_pct=weather.humidity_pct,
            wind_speed_ms=weather.wind_speed_ms,
            solar_radiation=weather.solar_radiation,
            elevation_m=weather.elevation_m,
            latitude_deg=weather.latitude_deg,
            day_of_year=weather.day_of_year,
            kc=kc,
            application_rate_mm_hr=application_rate_mm_hr,
        )
        return cls.calculate(req)
