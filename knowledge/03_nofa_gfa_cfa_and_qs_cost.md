# NOFA → GFA → CFA Conversion Matrix, UGC Norms & RLB QS Cost Modeling

## Institutional Area Efficiency Benchmarks

Understanding the three nested area metrics is critical because **Briefs specify NOFA**, **Town Planning / OZP caps regulate GFA**, and **3D Massing + QS Construction Cost are priced on CFA**:

| Typology / Benchmark | NOFA / CFA | GFA / CFA | NOFA / GFA | CFA / GFA Uplift |
|---|---:|---:|---:|---:|
| **PolyU / RLB Academic & Research (HSK Standard)** | **0.5200** (52%) | **0.8200** (82%) | **0.6341** (63.4%) | **1.2195×** |
| **WT Arch Working Academic (`261124` / `261127`)** | **0.5200** (52%) | **0.8100** (81%) | **0.6300** | **1.2346×** |
| **PolyU / RLB Accommodation (Hostel & Staff)** | **0.7500** (75%) | **0.8824** | **0.8500** (85%) | **1.1333×** |
| **WT Arch Working Accommodation** | **0.7500** (75%) | **0.8800** (88%) | **0.8523** | **1.1364×** |
| **PolyU HMT Slope Ref (Academic / Hostel)** | 0.5171 | 0.8243 / 0.8709 | 0.6273 | 1.213× / 1.148× |
| **CUHK School of Medicine TRC (`29k / 56k / 56.67k`)** | 0.5117 | 0.9882 | 0.5179 | 1.012× |
| **HKUST Medical School (`17.85k / 31.35k / 31.24k`)** | 0.5712 | 1.0035 | 0.5693 | 0.997× |
| **HKSYU Campus (Academic / Hostel)** | 0.5220 / 0.5053 | 1.0150 / 1.0330 | 0.5142 / 0.4891 | ~0.98× |
| **New Acute Hospital (`167.3k / 492.7k / 573.6k`)** | 0.2917 | 0.8589 | 0.3396 | 1.164× |

*(Why PolyU HSK uses GFA/CFA = `0.81–0.82`: CFA includes ~18–19% GFA-exempt green features, sky gardens/refuge floors, E&M plant rooms, and covered podium circulation.)*

## PolyU Combo 1 (Phase 1, PR 2.01) Space Program

- **Target Cohort**: 50% of 3 Faculties (FENG + FCMS + FCE) = **5,640 students** (3,670 UG, 470 TPg, 1,500 RPg) + **900 Research Staff** + **160 NAU Staff**.
- **Phase 1 Area Split (`PR 2.0066`)**:
  - **Academic & Research**: `45,220 m²` NOFA → `71,310 m²` GFA (`32.6%` of ultimate) → **`86,970 m²` CFA** (General Teaching `26,010`, Wet/Research Lab `20,870`, Office `15,000`, Innovation Hub `4,820`, Amenity & Library `20,270`).
  - **Accommodation (50% of Hostel Cap)**: `~13,967 m²` NOFA → `16,380 m²` GFA (`7.5%` of ultimate) → **`18,600 m²` CFA** (`9,280–9,300` Hostel + `9,300–9,320` Staff).
  - **Half-Basement Carpark (GFA-Exempt)**: **`5,000 m²` CFA** in Phase 1 (`20,000 m²` across 4 phases).
  - **Total Phase 1 Building CFA**: **`110,570 m²` CFA** (`87,690 m²` GFA).

## RLB QS Unit Rates (Q3 2026 Constant Prices, `HK$/m² CFA`)

| Cost Element | Unit Rate (HK$/m² CFA) | Trade Breakdown (`Struct / BS / Fit-Out / ABWF`) |
|---|---:|---|
| **Site Works & Foundation** | **7,100** | Site Works `400` + Piling/Foundation `6,700` (100% Structure) |
| **External Works & Drainage** | **8,300** *(per m² ext. area)* | `20,000 m²` in Phase 1 (100% ABWF) |
| **Carpark (Half-Basement)** | **25,000** | `80% Struct / 15% BS / 5% ABWF` (vs `33,000` full bsmt, `18,000` above ground) |
| **General Teaching (B&BS)** | **30,000** | `Struct 5,000 / BS 12,500 / Fit-Out 3,600 / ABWF 8,900` |
| **Laboratory — Dry Lab (B&BS)** | **36,490** | `Struct 5,000 / BS 18,000 / Fit-Out 4,500 / ABWF 9,000` |
| **Laboratory — Wet Lab (B&BS)** | **40,000** | `Struct 5,000 / BS 23,300 / Fit-Out 4,700 / ABWF 7,000` |
| **Office (B&BS)** | **29,000** | `Struct 5,000 / BS 12,000 / Fit-Out 3,400 / ABWF 8,600` |
| **Amenity & Library (B&BS)** | **30,000** | `Struct 5,000 / BS 12,500 / Fit-Out 3,600 / ABWF 8,900` |
| **Indoor Sports / Innov. Hub** | **36,000** | `Struct 5,000 / BS 15,500 / Fit-Out 2,600 / ABWF 12,900` |
| **Student Hostel & Staff Acc.** | **28,620** | `Struct 5,000 / BS 11,800 / Fit-Out 3,400 / ABWF 8,400` |

### On-Costs, MOD Escalation & 40-Year Lifecycle Model
- **Furniture & Equipment (F&E)**: **16.5%** of Academic B&BW · **12.5%** of Accommodation B&BW.
- **Consultancy Fees**: **8.0%** of Total Construction Cost.
- **Contingencies**: **10.0%** compounded on `(Construction + F&E + Consultancy)`.
- **Phase 1 Constant Total (`WT Reduced Scheme`)**: `HK$5,025.90M` (Acad) + `HK$862.49M` (Acc) = **`HK$5,888.39M`** (`HK$53,255/m²` across `110,570 m²` CFA).
- **MOD Escalation (FY 2027–2032, 6-yr S-curve `[6%, 18%, 34%, 28%, 14%]` rescaled, Yr 1 cap `HK$50M`)**:
  - Step 1 (Q3 2026 → Q3 2027): **`+2.0%`**.
  - Step 2 (FY 2027–28 onward): **`3.5% p.a.` Base Case** → **`HK$6,717.59M`** (`+14.08%`, `HK$60,754/m²` CFA). Sensitivity: `3.0%` = `HK$6,611.98M`; `4.0%` = `HK$6,824.60M`.
- **40-Year Replacement Lifecycle**: `1.528×` initial capex (`40-yr` 46.2% + `20-yr` 45.9% + `5-yr ×7` + `3-yr ×13`).

## Critical Audit Traps Discovered in `J033590` Spreadsheets & 3D Models
1. **3D-to-Schedule Drift**: `20261209_Massing_Option 2.3dm` Phase 1A yielded `107,304 m²` CFA vs target `105,570 m²`, with Accommodation (`23,001 m²`) `+23.7%` over target (`18,600 m²`) and zeroed `Podium = 0` rows.
2. **Inverted MOD Sensitivity Bug**: Mixing phase dates across `3.0%` vs `3.5%` sheets in `HSK - 20261209 cost b.xlsx` caused `MOD(3.0%) > MOD(3.5%)`. Always verify strict monotonicity (`mod30 < mod35 < mod40`)!
3. **Wrong CFA Denominator**: Dividing Phase 1+2 cost by 4-phase total CFA (`369,790 m²`) artificially halved unit cost to `HK$29,718/m²`.
4. **Copy-Paste Offset Formulas**: `Q7` referencing `P8` in `Area Calculation_261124.xlsx` understated Phase 3 GFA by `1,246 m²`. Automated QA checks prevent all four traps.
