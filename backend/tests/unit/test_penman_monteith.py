import math

import pytest

from app.schemas.farm import ET0Request
from app.services.penman_monteith import PenmanMonteithService


def test_standard_conditions_et0_and_etc() -> None:
    req = ET0Request(
        temperature_c=28.0,
        humidity_pct=48.0,
        wind_speed_ms=2.4,
        solar_radiation=20.0,  # MJ/m2/day
        elevation_m=120.0,
        latitude_deg=30.0,
        day_of_year=172,
        kc=1.05,
        application_rate_mm_hr=8.0,
    )
    res = PenmanMonteithService.calculate(req)

    expected_p = 101.3 * (((293.0 - 0.0065 * 120.0) / 293.0) ** 5.26)
    assert math.isclose(res.pressure_kpa, expected_p, rel_tol=1e-3)
    assert math.isclose(res.gamma_kpa_c, 0.000665 * expected_p, rel_tol=1e-3)
    assert res.e_s_kpa > res.e_a_kpa
    assert math.isclose(res.vpd_kpa, res.e_s_kpa - res.e_a_kpa, abs_tol=1e-3)
    assert math.isclose(res.r_ns_mj_m2_day, 0.77 * 20.0, rel_tol=1e-4)
    assert math.isclose(res.r_n_mj_m2_day, res.r_ns_mj_m2_day - res.r_nl_mj_m2_day, abs_tol=1e-3)
    assert 3.5 < res.et0_mm_day < 8.5
    assert math.isclose(res.etc_mm_day, res.et0_mm_day * 1.05, abs_tol=1e-3)
    assert 10 <= res.recommended_duration_min <= 180


def test_high_wind_and_high_vpd_increases_et0() -> None:
    calm = ET0Request(
        temperature_c=25.0,
        humidity_pct=65.0,
        wind_speed_ms=0.5,
        solar_radiation=18.0,
        kc=1.0,
    )
    hot_windy = ET0Request(
        temperature_c=38.0,
        humidity_pct=18.0,
        wind_speed_ms=6.5,
        solar_radiation=24.0,
        kc=1.0,
    )
    calm_res = PenmanMonteithService.calculate(calm)
    windy_res = PenmanMonteithService.calculate(hot_windy)

    assert windy_res.vpd_kpa > calm_res.vpd_kpa * 3.0
    assert windy_res.et0_mm_day > calm_res.et0_mm_day * 1.8


def test_zero_radiation_night_edge_case() -> None:
    night_req = ET0Request(
        temperature_c=14.0,
        humidity_pct=90.0,
        wind_speed_ms=0.8,
        solar_radiation=0.0,
        kc=0.8,
    )
    res = PenmanMonteithService.calculate(night_req)

    assert res.rs_mj_m2_day == 0.0
    assert res.r_ns_mj_m2_day == 0.0
    assert res.r_nl_mj_m2_day > 0.0
    assert res.r_n_mj_m2_day < 0.0
    assert res.et0_mm_day >= 0.0
    assert res.etc_mm_day >= 0.0
    assert res.recommended_duration_min == 10


def test_wm2_to_mj_conversion_equivalence() -> None:
    wm2_val = 500.0
    mj_val = wm2_val * 0.0864  # 43.2 MJ/m2/day (<= 45 threshold)

    req_wm2 = ET0Request(
        temperature_c=30.0,
        humidity_pct=45.0,
        wind_speed_ms=2.0,
        solar_radiation=wm2_val,
        kc=1.1,
    )
    req_mj = ET0Request(
        temperature_c=30.0,
        humidity_pct=45.0,
        wind_speed_ms=2.0,
        solar_radiation=mj_val,
        kc=1.1,
    )

    res_wm2 = PenmanMonteithService.calculate(req_wm2)
    res_mj = PenmanMonteithService.calculate(req_mj)

    assert math.isclose(res_wm2.rs_mj_m2_day, mj_val, rel_tol=1e-4)
    assert res_wm2.et0_mm_day == res_mj.et0_mm_day
    assert res_wm2.etc_mm_day == res_mj.etc_mm_day
    assert res_wm2.recommended_duration_min == res_mj.recommended_duration_min


def test_duration_clamped_to_upper_bound_180() -> None:
    extreme = ET0Request(
        temperature_c=45.0,
        humidity_pct=10.0,
        wind_speed_ms=8.0,
        solar_radiation=800.0,
        kc=1.4,
        application_rate_mm_hr=2.0,
    )
    res = PenmanMonteithService.calculate(extreme)
    assert res.recommended_duration_min == 180
