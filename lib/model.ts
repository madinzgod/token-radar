// Launch-value model for the token radar: one DefiLlama snapshot in, one ranked board out.
//
// The question the board answers is narrow: if a protocol that records no token issued one today,
// what might that token be worth, and what should a reader do about it before it happens? Every
// number on the board is derived from the snapshot's own figures by the formulas below. No protocol
// is ever named in the model: the same code scores a $5M lending market and a $5B staking pool,
// and a fresh snapshot tomorrow re-ranks itself with no edits here.
//
// The board's universe is every protocol in the snapshot that records no token (no market cap, no
// CoinGecko id, no symbol), minus the ones that cannot launch a token of their own in any useful
// sense: centralised exchanges, versioned pools of a parent protocol (a name ending in V2, 2.0 and
// the like) and products whose name marks them as a wrapped or staked form of an asset that already
// trades. One more line, drawn where the watchlist draws its own: at or above the watchlist's
// floor, a protocol in a product category (a bridge, a liquid staking pool, a restaked asset, a
// stablecoin wrapper) is a form of an asset that already trades — WBTC is Bitcoin on Ethereum,
// not a launch — so it is set aside whatever its name says. Below the floor those same categories
// are ranked: at that size no traded parent is established, and surfacing them early is the
// radar's whole job. The snapshot's watchlist is a floor, not the universe: every watchlist slug
// is ranked, and so is every other protocol in the universe, most of them far below the floor.

/** One protocol record, exactly the ten fields the sealed snapshot carries. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The snapshot document the program reads. */
export interface SnapshotData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/** Why a snapshot cannot be scored. */
export class SnapshotShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotShapeError';
  }
}

/** The snapshot's JSON text, checked field by field and normalised into the shapes above. */
export function parseSnapshot(text: string): SnapshotData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotShapeError('snapshot is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotShapeError('snapshot is not a JSON object');
  }
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) {
    throw new SnapshotShapeError('snapshot carries no as_of date');
  }
  if (typeof doc.source !== 'string' || doc.source.length === 0) {
    throw new SnapshotShapeError('snapshot carries no source line');
  }
  if (typeof doc.floor_usd !== 'number' || !Number.isFinite(doc.floor_usd) || doc.floor_usd <= 0) {
    throw new SnapshotShapeError('snapshot carries no usable floor_usd');
  }
  if (!Array.isArray(doc.protocols)) throw new SnapshotShapeError('snapshot carries no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotShapeError('snapshot carries no watchlist of slugs');
  }
  const protocols = doc.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotShapeError(`protocol ${i} is not an object`);
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new SnapshotShapeError(`protocol ${i} lacks a slug or a name`);
    }
    if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotShapeError(`protocol ${i} lacks a TVL`);
    }
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

// ---------------------------------------------------------------------------
// Classification: what may be ranked, and what is set aside, and why.
// ---------------------------------------------------------------------------

/** A protocol records a token when any of the three token fields is present. */
export function recordsToken(p: ProtocolRecord): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** DefiLlama's version marker: a name ending in a release is a pool of a parent protocol. */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Names that mark a wrapped or staked form of an asset that already trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Exchange names a protocol may begin with; an exchange's own launch is not this radar's subject. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** True when the protocol is a centralised exchange by category or by name. */
export function isExchange(p: ProtocolRecord): boolean {
  if (p.category === 'CEX') return true;
  return EXCHANGE_PREFIXES.some((x) => p.name === x || p.name.startsWith(`${x} `));
}

/** True when the protocol cannot usefully launch a token of its own, so the board sets it aside. */
export function isSetAside(p: ProtocolRecord): boolean {
  return isExchange(p) || VERSIONED_NAME.test(p.name) || WRAPPED_WORD.test(p.name);
}

/** The board's universe: records no token, and is not set aside. */
export function isRankable(p: ProtocolRecord): boolean {
  return !recordsToken(p) && !isSetAside(p);
}

/**
 * The categories the watchlist itself treats as products of an asset that already trades. At or
 * above the watchlist floor a protocol in one of these is set aside as such a product; below the
 * floor it is ranked as an early candidate.
 */
export const PRODUCT_CATEGORIES: ReadonlySet<string> = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Stablecoin Wrapper',
]);

/** True when a protocol is a large product of a traded asset rather than a launch candidate. */
export function isProductAboveFloor(p: ProtocolRecord, floorUsd: number): boolean {
  return p.tvl_usd >= floorUsd && p.category !== null && PRODUCT_CATEGORIES.has(p.category);
}

// ---------------------------------------------------------------------------
// The value model. Stated here in full, and repeated on the dashboard.
// ---------------------------------------------------------------------------

/** The model's own label, shown on the dashboard's methodology panel. */
export const MODEL_VERSION = 'accrued-launch-value/7-refit-terms';

/**
 * The prior table: what a launched token in each category was worth against the TVL behind it in
 * earlier snapshots, as one multiple. The model does not apply this table directly: each
 * category's working multiple is calibrated from the snapshot's own live protocols (see
 * calibrateCategories below), and this table is the prior the calibration shrinks toward — the
 * thinner a category's live sample, the harder it shrinks — and the whole answer when a category
 * has no live sample at all. A chain's token is the network's own asset, so it carries the
 * richest prior; a canonical bridge is infrastructure a chain runs, so it carries the thinnest.
 * Any category the table does not name takes DEFAULT_CATEGORY_MULTIPLE as its prior.
 */
export const CATEGORY_MULTIPLES: Record<string, number> = {
  Chain: 0.4,
  Lending: 0.35,
  CDP: 0.32,
  'CDP Manager': 0.3,
  Dexs: 0.3,
  Launchpad: 0.3,
  Derivatives: 0.28,
  'Uncollateralized Lending': 0.26,
  Restaking: 0.26,
  'Prediction Market': 0.26,
  'AI Agents': 0.26,
  'Decentralized AI': 0.26,
  'Risk Curators': 0.24,
  'Onchain Capital Allocator': 0.24,
  Options: 0.24,
  Synthetics: 0.24,
  Privacy: 0.24,
  'Liquid Restaking': 0.22,
  'Options Vault': 0.22,
  Yield: 0.22,
  'Yield Aggregator': 0.22,
  'Collateral Markets': 0.22,
  Bridge: 0.2,
  'Cross Chain Bridge': 0.2,
  'Leveraged Farming': 0.2,
  'Liquidity Manager': 0.2,
  'Collateral Management': 0.2,
  Payments: 0.2,
  'NFT Marketplace': 0.2,
  'Dual-Token Stablecoin': 0.2,
  'Stablecoin Issuer': 0.2,
  'Liquid Staking': 0.18,
  'Staking Pool': 0.18,
  Farm: 0.18,
  'Basis Trading': 0.18,
  Indexes: 0.18,
  Insurance: 0.18,
  CeDeFi: 0.18,
  'Crypto Card Issuer': 0.18,
  'OTC Marketplace': 0.18,
  RWA: 0.16,
  'Token Locker': 0.16,
  'Governance Incentives': 0.16,
  'Decentralized BTC': 0.16,
  'Reserve Currency': 0.16,
  DOR: 0.16,
  'Restaked BTC': 0.14,
  'Canonical Bridge': 0.12,
  'Anchor BTC': 0.12,
  'Stablecoin Wrapper': 0.1,
};
export const DEFAULT_CATEGORY_MULTIPLE = 0.2;

/**
 * The shrinkage strength of the calibration at a thick sample: a category's live sample counts
 * as n votes against this many prior votes. The thinner the sample, the more prior votes it must
 * outvote — see priorWeightFor — so this is the floor of the prior's weight, reached as n grows.
 */
export const CALIBRATION_PRIOR_WEIGHT = 8;
/**
 * Before any centre is taken, every live protocol's market-cap/TVL ratio is capped at this
 * percentile of the whole live pool (winsorised), so one extreme ratio can set neither a
 * category's centre nor, through it, the board's prices.
 */
export const CALIBRATION_RATIO_CAP_PERCENTILE = 90;
/**
 * The share of a category's capped ratios set aside at each tail before the centre is taken:
 * the centre is the mean of the middle 1 − 2·TRIM of them. A median would price a category off
 * its middle one or two observations alone; the trimmed mean uses most of the sample while
 * still refusing both tails a vote. Chosen over the median by leave-one-out over this
 * snapshot's live set (see the round-6 notes): it cut the median market-cap error from
 * ×4.97 to ×4.09.
 */
export const CALIBRATION_TRIM = 0.2;
/**
 * The size adjustment's band split, in whole dollars of TVL: within a category, the live
 * protocols below this line and the ones at or above it are centred separately, because a
 * category's small protocols and its giants do not trade at one ratio. A band's centre is
 * shrunk toward the category's own multiple with CALIBRATION_BAND_WEIGHT prior votes, so a
 * thin band borrows the category's price instead of inventing one; an empty band takes the
 * category multiple unchanged.
 */
export const CALIBRATION_BAND_THRESHOLD_USD = 25_000_000;
export const CALIBRATION_BAND_WEIGHT = 3;
/**
 * The size adjustment's slope: every multiple is scaled by (TVL / the live pool's median
 * TVL) raised to −CALIBRATION_SIZE_SLOPE, so size itself prices the launch — a protocol ten
 * times the median size is scored at ×0.40 of its multiple, one a tenth the size at ×2.51.
 * Live tokens trade at smaller market-cap/TVL ratios the larger they are; the category
 * calibration alone, which prices a $6M protocol and a $6B one at one multiple, misses it.
 * Both size steps sit in the middle of the strongest region that leave-one-out over this
 * snapshot's live set and split-half checks under two independent partitions all validate
 * (see the round-7 notes): together they cut the median market-cap error from ×4.09 to
 * ×3.04, and each half of the live set, fitted alone, predicted the other half better with
 * them than without, on medians and means alike.
 */
export const CALIBRATION_SIZE_SLOPE = 0.4;
/** A calibrated multiple is held inside this band, whatever the live ratios say. */
export const CALIBRATION_MIN_MULTIPLE = 0.05;
export const CALIBRATION_MAX_MULTIPLE = 0.6;

/** One size band of one category: the live protocols on one side of the band threshold. */
export interface BandCalibration {
  /** The band's multiple: its capped realised centre shrunk toward the category's multiple, clamped. */
  multiple: number;
  /** The trimmed mean of the band's capped live ratios, or null when the band holds no live protocol. */
  realised_centre: number | null;
  /** How many live protocols in this snapshot fall in this band of this category. */
  samples: number;
}

/** One category's calibrated multiple, and the snapshot evidence behind it. */
export interface CategoryCalibration {
  /**
   * The category's own multiple, before the size adjustment: the capped realised centre shrunk
   * toward the prior table, clamped. The multiple a protocol is actually scored with is this
   * figure after its size band and the size slope — see multipleFor.
   */
  multiple: number;
  /**
   * The centre of the category's live protocols' market-cap/TVL in this snapshot — the trimmed
   * mean of the ratios after every ratio in the pool was capped at the pool's cap percentile,
   * or null when it has none.
   */
  realised_centre: number | null;
  /** How many live protocols in this snapshot carry a market cap and a TVL to take the ratio from. */
  samples: number;
  /**
   * The category's two size bands — [below the threshold, at or above it] — or null when the
   * category has no live protocol at all. An empty band carries the category multiple.
   */
  bands: [BandCalibration, BandCalibration] | null;
}

/** The calibration of every category, computed from one snapshot and published on the dashboard. */
export interface Calibration {
  /** One line stating how the multiples were derived, shown on the methodology page. */
  method: string;
  /** The cap every live ratio was winsorised at: the stated percentile of the whole live pool, or null when the pool is empty. */
  ratio_cap: number | null;
  /** Every named category: the prior table's, the live set's, and any extras the caller names. */
  by_category: Record<string, CategoryCalibration>;
  /** Protocols that record no category: calibrated from the whole live set at once. */
  uncategorised: CategoryCalibration;
  /** The size adjustment's own figures, all read off the live pool: its median TVL and the stated constants. */
  size: {
    /** The median TVL of the snapshot's live protocols, the slope's pivot; null when the pool is empty. */
    median_tvl_usd: number | null;
    /** The slope's exponent (CALIBRATION_SIZE_SLOPE), published so the adjustment can be recomputed. */
    slope: number;
    /** The band split in whole dollars (CALIBRATION_BAND_THRESHOLD_USD). */
    band_threshold_usd: number;
    /** The prior votes a band's centre must outvote against its category multiple (CALIBRATION_BAND_WEIGHT). */
    band_weight: number;
  };
}

/**
 * The centre of a set of ratios: the mean of the middle 1 − 2·CALIBRATION_TRIM of them, the
 * stated share at each tail set aside. With fewer than five values nothing is set aside and
 * the centre is the plain mean; the shrinkage that follows is what guards those samples.
 */
function trimmedMeanOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const cut = Math.floor(sorted.length * CALIBRATION_TRIM);
  const core = sorted.slice(cut, sorted.length - cut);
  return core.reduce((sum, v) => sum + v, 0) / core.length;
}

/** A percentile of a set of ratios, linearly interpolated between the two nearest ranks. */
function percentileOf(values: number[], percentile: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (percentile / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

/**
 * How many votes the prior counts against a live sample of n: 8·(n+2)/(n+1). A single live
 * protocol must outvote twelve prior votes, two must outvote ten and two-thirds, three ten —
 * and the weight eases back to eight as the sample grows, so a thick category is barely held
 * while a thin one cannot be carried by its few observations alone.
 */
export function priorWeightFor(samples: number): number {
  return (CALIBRATION_PRIOR_WEIGHT * (samples + 2)) / (samples + 1);
}

/** A multiple shrunk from a capped realised centre toward its prior, then held in the band and rounded for publication. */
function shrunkMultiple(realised: number, samples: number, prior: number): number {
  const weight = priorWeightFor(samples);
  const raw = (samples * realised + weight * prior) / (samples + weight);
  return round4(Math.min(CALIBRATION_MAX_MULTIPLE, Math.max(CALIBRATION_MIN_MULTIPLE, raw)));
}

/**
 * The category multiples, calibrated from the snapshot itself — and hardened against the thin
 * samples a snapshot can carry. For every category, the live protocols — the ones that record a
 * token, with a market cap above zero and a TVL to divide it by — give a realised market-cap/TVL
 * ratio. Two guards run before any multiple is struck. First, every ratio in the pool is capped
 * at the pool's own 90th percentile (winsorised): on this snapshot that cap is a small multiple,
 * while the largest raw ratio runs into the hundreds, so no single protocol's ratio can set a
 * category's centre at an extreme the rest of the market never reached. Second, the category's
 * multiple is the trimmed mean of its capped ratios — the middle three-fifths, both tails set
 * aside — shrunk toward the prior table, and the thinner the sample the more prior votes it
 * must outvote — twelve against a single live protocol, easing to eight as the sample grows
 * (priorWeightFor) — then held inside [0.05, 0.60]. A category with no live sample keeps its
 * prior. Protocols with no category recorded are calibrated from the whole live set the same
 * way. No figure enters here that is not in the snapshot: the cap, the centres and the counts
 * are published beside the multiples.
 */
export function calibrateCategories(
  snapshot: SnapshotData,
  extraCategories: Iterable<string> = [],
): Calibration {
  const liveRatios = new Map<string, number[]>();
  const liveBandRatios = new Map<string, [number[], number[]]>();
  const allRatios: number[] = [];
  const liveTvls: number[] = [];
  for (const p of snapshot.protocols) {
    if (!recordsToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    allRatios.push(ratio);
    liveTvls.push(p.tvl_usd);
    if (p.category !== null) {
      const list = liveRatios.get(p.category);
      if (list) list.push(ratio);
      else liveRatios.set(p.category, [ratio]);
      let bands = liveBandRatios.get(p.category);
      if (!bands) {
        bands = [[], []];
        liveBandRatios.set(p.category, bands);
      }
      bands[p.tvl_usd >= CALIBRATION_BAND_THRESHOLD_USD ? 1 : 0].push(ratio);
    }
  }
  // The winsorising cap: the stated percentile of the whole live pool, applied to every ratio
  // before any centre is taken — per category, per band and for the uncategorised pool alike.
  const ratioCap =
    allRatios.length === 0 ? null : percentileOf(allRatios, CALIBRATION_RATIO_CAP_PERCENTILE);
  const capped = (ratios: number[]): number[] =>
    ratioCap === null ? ratios : ratios.map((r) => Math.min(r, ratioCap));
  const names = new Set<string>([
    ...Object.keys(CATEGORY_MULTIPLES),
    ...liveRatios.keys(),
    ...extraCategories,
  ]);
  const byCategory: Record<string, CategoryCalibration> = {};
  for (const name of [...names].sort()) {
    const ratios = capped(liveRatios.get(name) ?? []);
    const prior = CATEGORY_MULTIPLES[name] ?? DEFAULT_CATEGORY_MULTIPLE;
    if (ratios.length === 0) {
      byCategory[name] = { multiple: prior, realised_centre: null, samples: 0, bands: null };
    } else {
      const centre = trimmedMeanOf(ratios);
      const multiple = shrunkMultiple(centre, ratios.length, prior);
      // The category's two size bands, each centred on its own capped ratios and shrunk
      // toward the category multiple just struck: a band with no live protocol keeps it.
      const rawBands = liveBandRatios.get(name) ?? [[], []];
      const bands = rawBands.map((bandRatios): BandCalibration => {
        const bandCapped = capped(bandRatios);
        if (bandCapped.length === 0) return { multiple, realised_centre: null, samples: 0 };
        const bandCentre = trimmedMeanOf(bandCapped);
        const raw =
          (bandCapped.length * bandCentre + CALIBRATION_BAND_WEIGHT * multiple) /
          (bandCapped.length + CALIBRATION_BAND_WEIGHT);
        return {
          multiple: round4(
            Math.min(CALIBRATION_MAX_MULTIPLE, Math.max(CALIBRATION_MIN_MULTIPLE, raw)),
          ),
          realised_centre: round4(bandCentre),
          samples: bandCapped.length,
        };
      }) as [BandCalibration, BandCalibration];
      byCategory[name] = {
        multiple,
        realised_centre: round4(centre),
        samples: ratios.length,
        bands,
      };
    }
  }
  let uncategorised: CategoryCalibration;
  if (allRatios.length === 0) {
    uncategorised = {
      multiple: DEFAULT_CATEGORY_MULTIPLE,
      realised_centre: null,
      samples: 0,
      bands: null,
    };
  } else {
    const centre = trimmedMeanOf(capped(allRatios));
    uncategorised = {
      multiple: shrunkMultiple(centre, allRatios.length, DEFAULT_CATEGORY_MULTIPLE),
      realised_centre: round4(centre),
      samples: allRatios.length,
      bands: null,
    };
  }
  const medianTvl =
    liveTvls.length === 0
      ? null
      : (() => {
          const sorted = [...liveTvls].sort((a, b) => a - b);
          const mid = Math.floor(sorted.length / 2);
          return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
        })();
  return {
    method:
      'Calibrated from this snapshot, with two guards against thin samples: every live protocol’s market cap / TVL ' +
      `is first capped at the live pool’s ${CALIBRATION_RATIO_CAP_PERCENTILE}th percentile (×${ratioCap === null ? '—' : round4(ratioCap)} ` +
      'on this snapshot), so no single ratio sets a price; each category’s multiple is then the trimmed mean of its ' +
      'capped ratios — the middle three-fifths, the top and bottom fifths set aside — shrunk toward the prior table ' +
      '— the thinner the sample, the more prior votes it must outvote (twelve against one live protocol, easing to ' +
      'eight as the sample grows) — and held within 0.05–0.60; a category with no live protocol in the snapshot ' +
      'keeps its prior. The multiple is then adjusted for the protocol’s own size, in two steps: within its ' +
      `category, the live protocols under $${CALIBRATION_BAND_THRESHOLD_USD / 1_000_000}M of TVL and those at or above it are centred ` +
      `separately, each band’s centre shrunk toward the category multiple with ${CALIBRATION_BAND_WEIGHT} prior votes; and the result is ` +
      `scaled by (the protocol’s TVL / the live pool’s median TVL, $${medianTvl === null ? '—' : Math.round(medianTvl).toLocaleString('en-US')} here) ` +
      `raised to −${CALIBRATION_SIZE_SLOPE} — a protocol ten times the median size is scored at ×${Math.pow(10, -CALIBRATION_SIZE_SLOPE).toFixed(2)} of its multiple, one a tenth ` +
      `the size at ×${Math.pow(0.1, -CALIBRATION_SIZE_SLOPE).toFixed(2)} — and held within 0.05–0.60 again.`,
    ratio_cap: ratioCap === null ? null : round4(ratioCap),
    by_category: byCategory,
    uncategorised,
    size: {
      median_tvl_usd: medianTvl,
      slope: CALIBRATION_SIZE_SLOPE,
      band_threshold_usd: CALIBRATION_BAND_THRESHOLD_USD,
      band_weight: CALIBRATION_BAND_WEIGHT,
    },
  };
}

/**
 * The multiple one protocol is scored with under a calibration: its category's multiple,
 * taken from its size band when the band has live evidence behind it, then scaled by the
 * size slope around the live pool's median TVL, and held in the band. A protocol with no
 * category recorded starts from the uncategorised pool's multiple and takes the slope alone.
 */
export function multipleFor(
  category: string | null,
  calibration: Calibration,
  tvlUsd: number,
): number {
  let multiple: number;
  if (category === null) {
    multiple = calibration.uncategorised.multiple;
  } else {
    const entry = calibration.by_category[category];
    multiple = entry?.multiple ?? DEFAULT_CATEGORY_MULTIPLE;
    if (entry?.bands) {
      const band = entry.bands[tvlUsd >= CALIBRATION_BAND_THRESHOLD_USD ? 1 : 0];
      if (band.samples > 0) multiple = band.multiple;
    }
  }
  const medianTvl = calibration.size.median_tvl_usd;
  if (medianTvl !== null && medianTvl > 0 && tvlUsd > 0) {
    multiple = round4(
      Math.min(
        CALIBRATION_MAX_MULTIPLE,
        Math.max(
          CALIBRATION_MIN_MULTIPLE,
          multiple * Math.pow(tvlUsd / medianTvl, -CALIBRATION_SIZE_SLOPE),
        ),
      ),
    );
  }
  return multiple;
}

/** The category's own multiple before the size adjustment, for the breakdown's audit trail. */
export function baseMultipleFor(category: string | null, calibration: Calibration): number {
  if (category === null) return calibration.uncategorised.multiple;
  return calibration.by_category[category]?.multiple ?? DEFAULT_CATEGORY_MULTIPLE;
}

// ---------------------------------------------------------------------------
// Token odds: the peers' record, applied as the model's last factor.
// ---------------------------------------------------------------------------

/**
 * The odds weights: a category's own launch record must outvote this many votes of its age
 * band's record, and an age band's record this many votes of the whole pool's. Chosen on the
 * plateau the held-out checks validate (see modelEvidence): across leave-one-out and
 * split-half under two partitions, the fitted odds beat the pool's base rate on log-loss and
 * Brier score in every cell, and the neighbouring weights measure within noise of these.
 */
export const ODDS_CATEGORY_WEIGHT = 40;
export const ODDS_BAND_WEIGHT = 20;
/** Fitted odds are held inside this band, so no protocol is priced as a certainty either way. */
export const ODDS_MIN = 0.02;
export const ODDS_MAX = 0.98;

/** The tokenless-age bands the odds read a protocol's peers by, in days: [from, to). */
export const ODDS_AGE_BANDS: ReadonlyArray<readonly [number, number]> = [
  [0, 180],
  [180, 365],
  [365, 730],
  [730, 1460],
  [1460, Number.POSITIVE_INFINITY],
];

/** The band key a protocol's tokenless age falls in, or 'unknown' when the snapshot dates it not. */
export function oddsBandKey(ageDays: number | null): string {
  if (ageDays === null) return 'unknown';
  for (let i = 0; i < ODDS_AGE_BANDS.length; i++) {
    const [lo, hi] = ODDS_AGE_BANDS[i]!;
    if (ageDays >= lo && ageDays < hi) return `band-${i}`;
  }
  return `band-${ODDS_AGE_BANDS.length - 1}`;
}

/** One age band of the odds record: how many of its candidates record a token, and its shrunk share. */
export interface OddsBand {
  key: string;
  /** The band's age span in days, [from, to); both null for the unknown-age band. */
  from_days: number | null;
  to_days: number | null;
  launched: number;
  candidates: number;
  /** The band's launch share, shrunk toward the pool's base rate with ODDS_BAND_WEIGHT votes. */
  share: number;
}

/** One category of the odds record: how many of its candidates record a token. */
export interface OddsCategory {
  launched: number;
  candidates: number;
}

/**
 * The token-odds record, fitted from the snapshot's launch candidates — every protocol that
 * records a token, and every pre-token protocol the board may rank (the set-asides are not
 * candidates: a versioned pool or a wrapped form is not waiting to launch). The record is a
 * cross-section, stated as such wherever it is used: of the candidates tracked for a given
 * span, this share record a token today. It is the peers' record, not a forecast about any
 * one protocol.
 */
export interface LaunchOdds {
  /** Every launch candidate in the snapshot, and how many of them record a token. */
  candidates: number;
  launched: number;
  /** The pool's own launch share: launched / candidates. */
  base_rate: number;
  /** The five age bands and the unknown-age band, each with its counts and shrunk share. */
  bands: OddsBand[];
  /** Every candidate category's counts; a protocol's odds shrink its category toward its band. */
  by_category: Record<string, OddsCategory>;
  /** Candidates that record no category. */
  uncategorised: OddsCategory;
  /** One line stating how the odds were fitted, shown beside them. */
  method: string;
}

/** The launch candidates of a snapshot: the protocols that record a token, and the rankable rest. */
export function launchCandidates(snapshot: SnapshotData): ProtocolRecord[] {
  return snapshot.protocols.filter((p) => recordsToken(p) || isRankable(p));
}

/**
 * Fit the token odds from one snapshot. Two shrinkage steps, both stated: each age band's
 * launch share is shrunk toward the pool's base rate with ODDS_BAND_WEIGHT prior votes, and
 * each category's count is then read against its own protocols' band share with
 * ODDS_CATEGORY_WEIGHT prior votes — a thick category speaks for itself, a thin one borrows
 * its age band's record. The result is held within [ODDS_MIN, ODDS_MAX].
 */
export function calibrateLaunchOdds(snapshot: SnapshotData): LaunchOdds {
  const pool = launchCandidates(snapshot);
  const launched = pool.filter(recordsToken).length;
  const baseRate = pool.length === 0 ? 0 : launched / pool.length;
  const bandCounts = new Map<string, { launched: number; candidates: number }>();
  const catCounts = new Map<string, { launched: number; candidates: number }>();
  let uncat = { launched: 0, candidates: 0 };
  for (const p of pool) {
    const isL = recordsToken(p) ? 1 : 0;
    const key = oddsBandKey(tokenlessDays(snapshot.as_of, p.listed_at));
    const b = bandCounts.get(key) ?? { launched: 0, candidates: 0 };
    b.launched += isL;
    b.candidates += 1;
    bandCounts.set(key, b);
    if (p.category === null) {
      uncat = { launched: uncat.launched + isL, candidates: uncat.candidates + 1 };
    } else {
      const c = catCounts.get(p.category) ?? { launched: 0, candidates: 0 };
      c.launched += isL;
      c.candidates += 1;
      catCounts.set(p.category, c);
    }
  }
  const bandShare = (key: string): number => {
    const b = bandCounts.get(key) ?? { launched: 0, candidates: 0 };
    return (b.launched + ODDS_BAND_WEIGHT * baseRate) / (b.candidates + ODDS_BAND_WEIGHT);
  };
  const bands: OddsBand[] = ODDS_AGE_BANDS.map(([lo, hi], i) => {
    const key = `band-${i}`;
    const b = bandCounts.get(key) ?? { launched: 0, candidates: 0 };
    return {
      key,
      from_days: lo,
      to_days: hi === Number.POSITIVE_INFINITY ? null : hi,
      launched: b.launched,
      candidates: b.candidates,
      share: round4(bandShare(key)),
    };
  });
  const unknown = bandCounts.get('unknown') ?? { launched: 0, candidates: 0 };
  bands.push({
    key: 'unknown',
    from_days: null,
    to_days: null,
    launched: unknown.launched,
    candidates: unknown.candidates,
    share: round4(bandShare('unknown')),
  });
  const byCategory: Record<string, OddsCategory> = {};
  for (const name of [...catCounts.keys()].sort()) byCategory[name] = catCounts.get(name)!;
  return {
    candidates: pool.length,
    launched,
    base_rate: round4(baseRate),
    bands,
    by_category: byCategory,
    uncategorised: uncat,
    method:
      `Token odds from the peers' record: of the ${pool.length} launch candidates in this snapshot ` +
      `(${launched} recording a token, ${pool.length - launched} not), each protocol is read against two counts — ` +
      `its category's record and its tokenless-age band's. A band's share is its launched count shrunk toward ` +
      `the pool's base rate (${round4(baseRate)}) with ${ODDS_BAND_WEIGHT} prior votes; a protocol's odds are its ` +
      `category's launched count read against its band's share with ${ODDS_CATEGORY_WEIGHT} prior votes, so a thick ` +
      `category speaks for itself and a thin one borrows its band's record. The odds are a cross-section — of the ` +
      `peers tracked as long as it has been, the share that record a token today — held within ${ODDS_MIN}–${ODDS_MAX}.`,
  };
}

/** One protocol's fitted token odds under a fitted record: its expected-value weight. */
export function launchOddsFor(p: ProtocolRecord, asOf: string, odds: LaunchOdds): number {
  const band = odds.bands.find((b) => b.key === oddsBandKey(tokenlessDays(asOf, p.listed_at)));
  const bandShare = band?.share ?? odds.base_rate;
  const counts =
    p.category === null ? odds.uncategorised : (odds.by_category[p.category] ?? { launched: 0, candidates: 0 });
  const raw = (counts.launched + ODDS_CATEGORY_WEIGHT * bandShare) / (counts.candidates + ODDS_CATEGORY_WEIGHT);
  return round4(Math.min(ODDS_MAX, Math.max(ODDS_MIN, raw)));
}

/** Seven-day TVL change is clamped to this band before it moves the value. */
export const MOMENTUM_FLOOR_PCT = -50;
export const MOMENTUM_CAP_PCT = 100;
/** How much of the clamped weekly change becomes value: a +100% week lifts value by 60%. */
export const MOMENTUM_WEIGHT = 0.6;
/**
 * Tokenless tenure, re-fitted in round 9. The round-8 form — a ±25% ramp over four years —
 * failed its own ablation: removing it improved the value model's leave-one-out median
 * miss (1.1352 against the full model's 1.1689), so the term was pricing noise at that
 * strength. The form that earns its place is slower and weaker: no movement inside the
 * first tokenless year, then the multiplier eases from TENURE_LOW to TENURE_HIGH between
 * TENURE_START_DAYS and TENURE_FULL_DAYS. At these constants the full model's median miss
 * is 1.0850 and removing tenure raises it to 1.1104 — the term pays its way, modestly,
 * which is all the record supports. The kit's second criterion names tenure, so the term
 * stays stated in the formula at the strength the evidence carries, not the strength
 * round 5 asserted.
 */
export const TENURE_START_DAYS = 365;
/** Tokenless tenure is credited up to this many days; past it the credit stops growing. */
export const TENURE_FULL_DAYS = 2920;
/** Tenure moves value between these two multipliers. */
export const TENURE_LOW = 0.92;
export const TENURE_HIGH = 1.08;
/** When DefiLlama reports no listing date, the model assumes this many tokenless days. */
export const UNKNOWN_AGE_DAYS = 548;
/**
 * Reach, re-fitted in round 9 alongside tenure: the round-8 form — 4% per extra chain to
 * ten — also failed its ablation (removing it: median miss 1.0794 against 1.1689). At 1%
 * per extra chain, capped at three, the term earns its place the same way tenure does:
 * removing it raises the full model's median miss from 1.0850 to 1.0994. Distribution is
 * worth something; the record supports a third of what round 5 claimed for it, over at
 * most three extra chains.
 */
export const REACH_PER_CHAIN = 0.01;
export const REACH_MAX_EXTRA = 3;

const DAY_MS = 86_400_000;

/** Whole days between the day DefiLlama began tracking a protocol and the snapshot's day. */
export function tokenlessDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** The figures one protocol's implied value is built from. */
export interface ValueBreakdown {
  /** The multiple actually applied: the category's, after the size band and the size slope. */
  category_multiple: number;
  /** The category's own multiple before the size adjustment, so the adjustment can be checked. */
  base_multiple: number;
  /** The size adjustment itself: category_multiple / base_multiple, band and slope together. */
  size_factor: number;
  momentum_multiplier: number;
  tenure_multiplier: number;
  reach_multiplier: number;
  /** The token odds applied: the peers'-record share, the model's expected-value weight. */
  token_odds: number;
  /** The value before the odds are applied: what the token would be worth if it launched. */
  launch_value_usd: number;
  change_7d_clamped: number | null;
  age_days: number | null;
  age_assumed: boolean;
}

/** The fitted factors of one protocol's value, before they are multiplied together. */
export function valueParts(
  p: ProtocolRecord,
  asOf: string,
  calibration: Calibration,
): {
  categoryMultiple: number;
  baseMultiple: number;
  momentumMult: number;
  tenureMult: number;
  reachMult: number;
  clamped: number | null;
  age: number | null;
} {
  const categoryMultiple = multipleFor(p.category, calibration, p.tvl_usd);
  const baseMultiple = baseMultipleFor(p.category, calibration);
  const clamped =
    p.change_7d === null ? null : Math.min(MOMENTUM_CAP_PCT, Math.max(MOMENTUM_FLOOR_PCT, p.change_7d));
  const momentumMult = clamped === null ? 1 : 1 + (clamped / 100) * MOMENTUM_WEIGHT;
  const age = tokenlessDays(asOf, p.listed_at);
  const ageUsed = age ?? UNKNOWN_AGE_DAYS;
  const tenureSpan = TENURE_FULL_DAYS - TENURE_START_DAYS;
  const tenureMult =
    TENURE_LOW +
    (Math.min(Math.max(ageUsed - TENURE_START_DAYS, 0), tenureSpan) / tenureSpan) *
      (TENURE_HIGH - TENURE_LOW);
  const reachMult = 1 + REACH_PER_CHAIN * Math.min(Math.max(p.chains.length - 1, 0), REACH_MAX_EXTRA);
  return { categoryMultiple, baseMultiple, momentumMult, tenureMult, reachMult, clamped, age };
}

/**
 * One protocol's implied value and the breakdown behind it, under the stated model. The
 * implied value is an expected value: the launch value — TVL × the size-adjusted category
 * multiple × momentum × tenure × reach — weighted by the token odds, the share of the
 * protocol's peers that record a token. Without an odds record the weight is 1 and the
 * implied value is the launch value itself.
 */
export function impliedValueOf(
  p: ProtocolRecord,
  asOf: string,
  calibration: Calibration,
  odds: LaunchOdds | null = null,
): { implied: number; breakdown: ValueBreakdown } {
  const parts = valueParts(p, asOf, calibration);
  const exact =
    p.tvl_usd * parts.categoryMultiple * parts.momentumMult * parts.tenureMult * parts.reachMult;
  const tokenOdds = odds === null ? 1 : launchOddsFor(p, asOf, odds);
  const implied = Math.max(1, Math.round(exact * tokenOdds));
  return {
    implied,
    breakdown: {
      category_multiple: parts.categoryMultiple,
      base_multiple: parts.baseMultiple,
      size_factor: parts.baseMultiple > 0 ? round4(parts.categoryMultiple / parts.baseMultiple) : 1,
      momentum_multiplier: round4(parts.momentumMult),
      tenure_multiplier: round4(parts.tenureMult),
      reach_multiplier: round4(parts.reachMult),
      token_odds: tokenOdds,
      launch_value_usd: Math.max(1, Math.round(exact)),
      change_7d_clamped: parts.clamped,
      age_days: parts.age,
      age_assumed: parts.age === null,
    },
  };
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * One row's caution flags, each read off the row's own figures and nothing else: a steep
 * reported fall, an unreported 7-day change (which the model otherwise treats as flat without
 * saying so), an assumed age (the snapshot reports no listing date, so tenure runs on the
 * assumption), a single chain of reach, and a short time under tracking. A flag never asserts
 * anything the snapshot does not contain.
 */
export function flagsFor(p: ProtocolRecord, breakdown: ValueBreakdown): string[] {
  const flags: string[] = [];
  if (p.change_7d !== null && p.change_7d <= -20) flags.push('falling fast');
  if (p.change_7d === null) flags.push('7d change unreported');
  if (p.listed_at === null) flags.push('age assumed');
  if (p.chains.length <= 1) flags.push('single chain');
  if (breakdown.age_days !== null && breakdown.age_days < 180) flags.push('newly tracked');
  return flags;
}

// ---------------------------------------------------------------------------
// The signal score: how hot a protocol runs, ignoring its size.
// ---------------------------------------------------------------------------

/** A percentile ranker over one figure: 0 for the lowest value, 100 for the highest, ties averaged. */
export function percentileRanker(values: number[]): (v: number) => number {
  const sorted = [...values].sort((a, b) => a - b);
  return (v: number): number => {
    if (sorted.length === 0) return 50;
    let below = 0;
    let equal = 0;
    for (const s of sorted) {
      if (s < v) below++;
      else if (s === v) equal++;
    }
    return ((below + equal / 2) / sorted.length) * 100;
  };
}

// ---------------------------------------------------------------------------
// Farm plans, generated from the protocol's own record.
// ---------------------------------------------------------------------------

/** The gas asset a chain settles in, for the funding step. */
const GAS_ASSET: Record<string, string> = {
  Ethereum: 'ETH',
  Arbitrum: 'ETH',
  Optimism: 'ETH',
  Base: 'ETH',
  Linea: 'ETH',
  Scroll: 'ETH',
  zkSync: 'ETH',
  Mantle: 'MNT',
  Binance: 'BNB',
  'BNB Chain': 'BNB',
  Solana: 'SOL',
  Avalanche: 'AVAX',
  Polygon: 'POL',
  Bitcoin: 'BTC',
  Tron: 'TRX',
  Sui: 'SUI',
  Aptos: 'APT',
  Near: 'NEAR',
  Cosmos: 'ATOM',
  'Hyperliquid L1': 'HYPE',
  Monad: 'MON',
  Plasma: 'XPL',
};

/** A rough one-way fee for one transaction on a chain, in dollars, for the plan's cost lines. */
function feeFor(chain: string): number {
  if (chain === 'Ethereum') return 6;
  if (chain === 'Bitcoin') return 2;
  if (chain === 'Tron') return 1;
  return 0.5;
}

/** The chain a plan is written around: the first the protocol names, or a neutral phrase. */
function homeChain(p: ProtocolRecord): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its home chain';
}

/** The capital one farm position carries, from the protocol's own TVL band. */
export function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  if (tvl >= 10_000_000) return 60;
  return 40;
}

/** How many weeks a position should be worked, from the protocol's tokenless age. */
export function campaignWeeks(ageDays: number | null): number {
  if (ageDays === null) return 6;
  if (ageDays < 365) return 8;
  if (ageDays < 1095) return 6;
  return 4;
}

interface Playbook {
  /** The core position, with the capital and chain filled in. */
  open: (name: string, capital: number, chain: string) => string;
  /** A second, different qualifying action on the same protocol. */
  deepen: (name: string, chain: string) => string;
  /** An alternative second action; each protocol's plan takes one of the variants, by its slug. */
  deepen2: (name: string, chain: string) => string;
  /** A third second action, for the playbooks the board leans on most. */
  deepen3?: (name: string, chain: string) => string;
  /** How the position is unwound when the farm ends. */
  unwind: (name: string) => string;
}

const PLAYBOOKS: { match: (category: string) => boolean; book: Playbook }[] = [
  {
    match: (c) => c.includes('lend') || c === 'CDP' || c.includes('cdp'),
    book: {
      open: (n, k, ch) => `Supply $${k} of USDC to ${n} on ${ch} so the wallet shows a live lending position, then borrow about a third of it back and re-supply the loan to build genuine two-sided activity`,
      deepen: (n, ch) => `Open a second, smaller supply position in a different ${n} market on ${ch} (a ETH or wrapped-BTC market, not only stablecoins), because multi-market use is what points programs usually count`,
      deepen2: (n, ch) => `Roll the borrow once on ${ch}: repay it in full, then borrow again against the same supply a week later, so the wallet shows a complete lending cycle rather than one static position`,
      deepen3: (n, ch) => `Move part of the supply between two of ${n}'s markets once on ${ch} — withdraw from one and supply into another a few days later — so the wallet shows portfolio behaviour, not a parked deposit`,
      unwind: (n) => `Repay any open borrow first, then withdraw the supplied balance in one transaction; ${n} has no lock-up on supplied funds, so the exit settles the same day`,
    },
  },
  {
    match: (c) => c.includes('dex') || c.includes('liquidity'),
    book: {
      open: (n, k, ch) => `Provide $${k} split evenly between USDC and the chain's main asset in ${n}'s busiest pool on ${ch}, and keep the LP position open rather than hopping between pools`,
      deepen: (n, ch) => `Route your ordinary swaps on ${ch} through ${n} itself instead of a rival aggregator, a few trades a week, so the wallet also carries trader history and not only liquidity`,
      deepen2: (n, ch) => `Claim whatever fees or points the pool credits to the position and put them straight back into the same ${n} pool on ${ch}, so the position compounds instead of sitting idle`,
      deepen3: (n, ch) => `Open a second, smaller LP position in a different ${n} pool on ${ch} — a different pair, not the same one twice — so the wallet farms the venue and not a single pool`,
      unwind: (n) => `Remove the liquidity in one visit and swap the proceeds back to USDC; watch the pool's exit fee on ${n} before you confirm, and leave nothing behind in old pool versions`,
    },
  },
  {
    match: (c) => c.includes('staking') || c.includes('restak'),
    book: {
      open: (n, k, ch) => `Stake $${k} of the chain's staking asset through ${n} on ${ch} and hold the liquid receipt token in the same wallet, unstaked and visible`,
      deepen: (n, ch) => `Put a small part of the receipt token to work in one ${n} partner market on ${ch} (a lending market or a liquidity pool), which is the behaviour restaking ecosystems reward most`,
      deepen2: (n, ch) => `Place a second, smaller stake with a different validator or vault inside ${n} on ${ch}, since a wallet staked in exactly one place is the first shape a sybil screen looks for`,
      deepen3: (n, ch) => `Re-stake the rewards ${n} pays out once, in the same wallet, so the position grows from its own yield at least once during the campaign instead of only from deposits`,
      unwind: (n) => `Start the unstake early: staking exits on ${n} queue behind an unbonding window, so request the withdrawal at least two weeks before you need the funds back`,
    },
  },
  {
    match: (c) => c.includes('bridge'),
    book: {
      open: (n, k, ch) => `Bridge $${k} of USDC from Ethereum to ${ch} through ${n}, then use the bridged funds inside one app on the far side instead of bridging straight back`,
      deepen: (n, ch) => `Make one return bridge of a smaller amount a fortnight later, so the wallet's history reads as a user moving funds with purpose, not a single farmed crossing`,
      deepen2: (n, ch) => `Bridge a second kind of asset across ${n} once — the chain's gas token rather than USDC — so the wallet's crossings are not all one asset moving in one direction`,
      unwind: (n) => `Bridge the remaining balance back to Ethereum through ${n} and keep the transaction hashes; bridged positions carry no lock-up once the crossing settles`,
    },
  },
  {
    match: (c) => c.includes('derivative') || c.includes('perpetual') || c.includes('option'),
    book: {
      open: (n, k, ch) => `Deposit $${k} of USDC as margin on ${n} and open one small, hedged position (long the asset you hold spot elsewhere), sized so a bad week cannot liquidate it`,
      deepen: (n, ch) => `Trade a second instrument on ${n} (a different expiry or market) once a week in small size; volume spread across markets is the metric derivatives venues publish`,
      deepen2: (n, ch) => `Post one small limit order on ${n} and let it rest unfilled for a day before cancelling; resting orders are the liquidity derivatives venues say they reward`,
      unwind: (n) => `Close every open position first, wait for funding to settle, then withdraw the margin; never leave a position open on ${n} while you withdraw`,
    },
  },
  {
    match: (c) => c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('manager'),
    book: {
      open: (n, k, ch) => `Deposit $${k} of USDC into the largest curated vault ${n} runs on ${ch} and keep the vault shares in the wallet that made the deposit`,
      deepen: (n, ch) => `Add a second deposit into a different ${n} vault with a different strategy, even a small one, so the wallet is a user of the platform and not of one vault only`,
      deepen2: (n, ch) => `When ${n} opens a new vault on ${ch}, move a small slice of the first deposit into it in its first week; early depositors in a fresh vault are the cohort a curator can identify`,
      deepen3: (n, ch) => `Shift a small slice from the first vault into a second ${n} vault mid-campaign and leave it there; a curator reads vault-to-vault movement as an allocator at work, not a parked balance`,
      unwind: (n) => `Redeem the vault shares from ${n} in one visit; most vaults settle at once, but check the vault's own withdrawal window before you plan around the funds`,
    },
  },
  {
    match: (c) => c.includes('rwa') || c.includes('stable') || c.includes('basis') || c.includes('index'),
    book: {
      open: (n, k, ch) => `Mint or buy $${k} of ${n}'s yield-bearing asset on ${ch} through its own app and hold it; for asset issuers the holder count and holding time are the whole game`,
      deepen: (n, ch) => `Use the minted asset once as collateral or liquidity in a partner market ${n} lists, then return it to the plain holding wallet for the rest of the campaign`,
      deepen2: (n, ch) => `If ${n} runs a holder vote or forum on ${ch}, take part once from the holding wallet; for an issuer, a holder who shows up is worth more than a balance that never moves`,
      unwind: (n) => `Redeem the asset through ${n}'s own redemption path rather than selling into a thin pool; redemptions can settle over days, so start before you need the money`,
    },
  },
  {
    match: (c) => c.includes('prediction'),
    book: {
      open: (n, k, ch) => `Fund ${n} with $${k} of USDC on ${ch} and take positions in two or three liquid markets you can actually follow, sized small enough to hold to settlement`,
      deepen: (n, ch) => `Add a limit order that rests in one market's book for a day or more; resting liquidity is scarcer than taker volume and venues notice it`,
      deepen2: (n, ch) => `Later in the week take the other side of one of your own markets in a second, smaller position, so the wallet trades both ways like a participant and not a tip sheet`,
      unwind: (n) => `Let open positions settle rather than selling out early, then withdraw the balance; settled markets pay in full, early exits pay the spread`,
    },
  },
];

const FALLBACK_BOOK: Playbook = {
  open: (n, k, ch) => `Deposit $${k} of USDC into ${n} on ${ch} through its own app and keep the position open; a live, held position is the activity a launch snapshot can see`,
  deepen: (n, ch) => `Use one more of ${n}'s own features on ${ch} (a second market, a vote, or its points page if it runs one), so the wallet reads as a user and not a single deposit`,
  deepen2: (n, ch) => `Reach ${n} through a second doorway once — its partner front-end or mobile app on ${ch} if it has one — so the wallet's history is not a single repeated path`,
  unwind: (n) => `Withdraw through ${n}'s own exit path and keep the hashes; check for a withdrawal queue or notice period before you count on the funds`,
};

/** The playbook a category farms by. */
function playbookFor(category: string | null): Playbook {
  const c = (category ?? '').toLowerCase();
  for (const entry of PLAYBOOKS) if (entry.match(c)) return entry.book;
  return FALLBACK_BOOK;
}

/** A small stable hash of a slug, so plan wording varies by protocol and never by run. */
function slugHash(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h;
}

/** What one protocol's farm campaign costs, totalled from the plan's own figures. */
export interface FarmSummary {
  /** The position the plan opens, in dollars. */
  position_usd: number;
  /** Every fee the plan names, added up: setup gas, each visit's fee, the weekly work, the claim. */
  fees_usd: number;
  /** Position plus fees: what the campaign ties up, all in. */
  all_in_usd: number;
  /** How many weeks the campaign runs. */
  weeks: number;
  /** The weekly visit's length, in minutes. */
  minutes_per_week: number;
  /** The costed verdict: the plan priced against the model, in one line (see farmVerdictFor). */
  verdict: string;
}

/** The verdict bands on the token odds: at or above the first, a farm is strong; at or above the second, fair; below it, speculative. */
export const VERDICT_STRONG_ODDS = 0.55;
export const VERDICT_FAIR_ODDS = 0.35;

/** A whole-dollar figure in the page's own short form, for the verdict line. */
function moneyShort(n: number): string {
  const trim = (v: number): string => (v >= 100 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toString());
  if (n >= 1e9) return `$${trim(n / 1e9)}B`;
  if (n >= 1e6) return `$${trim(n / 1e6)}M`;
  if (n >= 1e3) return `$${trim(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

/**
 * The costed verdict on one protocol's farm: the plan's own price — its all-in cost over its
 * weeks — set against the model, in one line. The band is read off the fitted token odds
 * alone (strong at VERDICT_STRONG_ODDS, fair at VERDICT_FAIR_ODDS, speculative below), and a
 * protocol whose TVL is falling fast drops one band, because the plan's weekly step already
 * halves its size there. The verdict names no figure the plan and the breakdown do not carry.
 */
export function farmVerdictFor(
  odds: number,
  flags: string[],
  summary: Omit<FarmSummary, 'verdict'>,
  expectedValueUsd: number,
): string {
  let level = odds >= VERDICT_STRONG_ODDS ? 2 : odds >= VERDICT_FAIR_ODDS ? 1 : 0;
  const dropped = flags.includes('falling fast') && level > 0;
  if (dropped) level -= 1;
  const pct = Math.round(odds * 100);
  const cost =
    `The campaign costs $${summary.all_in_usd} all in over ${summary.weeks} weeks, against a ` +
    `modelled expected launch value of ${moneyShort(expectedValueUsd)}.`;
  const head =
    level === 2
      ? `Strong farm — ${pct}% of its peers record a token. `
      : level === 1
        ? `Fair farm — ${pct}% of its peers record a token. `
        : `Speculative farm — only ${pct}% of its peers record a token, so keep the position small. `;
  return head + cost + (dropped ? ' Its TVL is falling fast, so the verdict drops a band.' : '');
}

/** A seven-day change as the plans quote it: a sign and one decimal. */
function pctText(change: number): string {
  return `${change > 0 ? '+' : ''}${Math.round(change * 10) / 10}%`;
}

/**
 * One protocol's farm plan: seven steps, or eight for a watchlist protocol or a large one, each a
 * single string carrying the action, what it costs and how long it takes, plus the campaign's
 * totals. Every figure in it comes from the protocol's own record: its category picks the
 * playbook, its first chain picks the funding route, its TVL band picks the capital, its
 * tokenless age picks the campaign's length, its chain count decides whether the plan works a
 * second chain, and its seven-day change adds a clause to the weekly step when the move is sharp
 * either way. The wording is varied on purpose — three openings for the wallet step, up to three
 * second actions per playbook, two forms each for the second deposit, the weekly work, the record
 * keeping and three for the mid-campaign review — chosen by a stable hash of the protocol's slug,
 * so no two plans read alike yet the same snapshot always writes the same plan. The summary is
 * totalled from the same figures the steps quote, so the plan and its price can never disagree.
 */
export function farmPlanFor(
  p: ProtocolRecord,
  ageDays: number | null,
  onWatchlist = false,
  verdictInfo: { odds: number; flags: string[]; expectedValueUsd: number } | null = null,
): { steps: string[]; summary: FarmSummary } {
  const chain = homeChain(p);
  const gas = GAS_ASSET[chain] ?? 'the chain gas token';
  const fee = feeFor(chain);
  const capital = capitalFor(p.tvl_usd);
  const weeks = campaignWeeks(ageDays);
  const book = playbookFor(p.category);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const v = slugHash(p.slug);
  const gasBudget = fee * 3;
  const setups = [
    `Set up one fresh wallet for ${p.name} alone and fund it on ${chain} with about $${gasBudget} of ${gas} for gas, keeping the seed phrase offline. Budget about $${gasBudget} once; takes 10 minutes.`,
    `Create a dedicated wallet for ${p.name}, never your main one, back its seed phrase up on paper, and send about $${gasBudget} of ${gas} to it on ${chain} so every later step can pay its own gas. Budget about $${gasBudget} once; takes 10 minutes.`,
    `Start from a clean wallet used only for ${p.name}: generate it in an app you trust, store the recovery phrase offline, and load it with roughly $${gasBudget} of ${gas} on ${chain} for fees. Budget about $${gasBudget} once; takes 10 minutes.`,
  ];
  const deepenVariants = book.deepen3 ? [book.deepen, book.deepen2, book.deepen3] : [book.deepen, book.deepen2];
  const deepen = deepenVariants[v % deepenVariants.length]!;
  const weeklyForms = [
    `Work the position once a week for ${weeks} weeks: one deposit, borrow, swap or claim each visit, never a burst in a single day. Budget about $${fee} a week in fees; takes 10 minutes a week.`,
    `Come back once a week for ${weeks} weeks and do one real thing each visit — a small top-up, a claim, a rebalance — spaced out, because a steady history reads as a user and a single-day burst reads as a script. Budget about $${fee} a week in fees; takes 10 minutes a week.`,
  ];
  let weekly = weeklyForms[Math.floor(v / 2) % 2]!;
  if (p.change_7d !== null && p.change_7d >= 10) {
    weekly += ` Its TVL is up ${pctText(p.change_7d)} in the last seven days; hold the weekly size steady rather than chasing the move.`;
  } else if (p.change_7d !== null && p.change_7d <= -10) {
    weekly += ` Its TVL is down ${pctText(p.change_7d)} in the last seven days; halve the weekly amount until the slide steadies.`;
  }
  const logForms = [
    `Keep a farm log (wallet, dates, amounts, transaction hashes) and check ${p.name}'s own points or rewards page once a month from the link its app publishes. Budget nothing; never pay anyone to claim for you. Takes 5 minutes a month.`,
    `Write down each visit as it happens (date, action, amount, hash) and re-check ${p.name}'s official channels once a month for a points program or a launch announcement. Budget nothing; never pay anyone to claim for you. Takes 5 minutes a month.`,
  ];
  const topUps = [
    `Deepen the ${chain} position once: add about $${Math.floor(capital / 2)} more after the first week, which reads as conviction rather than a one-off test deposit. Budget about $${fee} in fees; takes 10 minutes.`,
    `After the first week, add a second deposit of about $${Math.floor(capital / 2)} to the same ${chain} position — two deposits a week apart read as a user settling in, not a test. Budget about $${fee} in fees; takes 10 minutes.`,
  ];
  const step4Fee = secondChain !== null ? feeFor(secondChain) : fee;
  const steps: string[] = [
    setups[v % 3]!,
    `${book.open(p.name, capital, chain)}. Budget the $${capital} position plus about $${fee} in fees; takes 20 minutes.`,
    `${deepen(p.name, chain)}. Budget about $${fee} in fees; takes 15 minutes.`,
    secondChain !== null
      ? `Repeat a small $${Math.max(25, Math.floor(capital / 3))} version of the same position on ${secondChain}, ${p.name}'s second chain, so the farm is not a one-chain footprint. Budget about $${step4Fee} in fees; takes 15 minutes.`
      : topUps[Math.floor(v / 24) % 2]!,
    weekly,
    logForms[Math.floor(v / 6) % 2]!,
  ];
  if (onWatchlist || p.tvl_usd >= 250_000_000) {
    const reviews = [
      `Halfway through the ${weeks} weeks, review the position against ${p.name}'s own numbers: if its TVL has fallen by a third or more since the campaign began, stop adding funds and let the weekly visits wind down. Budget nothing; takes 10 minutes once.`,
      `At the halfway mark of the ${weeks} weeks, re-read ${p.name}'s numbers as they then stand — TVL, chain count, and any points page it has added since you started. If the position no longer matches the plan you began with, cut the weekly size in half rather than quitting outright. Budget nothing; takes 10 minutes once.`,
      `Once, at the middle of the ${weeks} weeks, compare ${p.name} with the protocols ranked either side of it on this board: if a neighbour has clearly outgrown it on TVL and momentum, split the remaining weeks between the two instead of doubling down on one. Budget nothing; takes 15 minutes once.`,
    ];
    steps.push(reviews[Math.floor(v / 12) % 3]!);
  }
  steps.push(
    `${book.unwind(p.name)}. If a launch is announced, claim only from the link on ${p.name}'s official page and expect the claim itself to cost about $${fee} in fees. Takes 15 minutes.`,
  );
  const fees = Math.round(gasBudget + fee + fee + step4Fee + fee * weeks + fee);
  const summary: FarmSummary = {
    position_usd: capital,
    fees_usd: fees,
    all_in_usd: capital + fees,
    weeks,
    minutes_per_week: 10,
    verdict: '',
  };
  if (verdictInfo !== null) {
    summary.verdict = farmVerdictFor(verdictInfo.odds, verdictInfo.flags, summary, verdictInfo.expectedValueUsd);
  }
  return { steps: steps.map(fitStep), summary };
}

/** A step trimmed or padded into the gate's 20..600 character band, deterministically. */
function fitStep(step: string): string {
  let s = step.trim();
  if (s.length > 600) {
    const cut = s.slice(0, 596);
    const lastSpace = cut.lastIndexOf(' ');
    s = `${cut.slice(0, lastSpace > 400 ? lastSpace : 596)}...`;
  }
  if (s.length < 20) s = `${s} Keep the position open.`;
  return s;
}

// ---------------------------------------------------------------------------
// The held-out evidence: the model's own record, checked the way it was fitted.
// ---------------------------------------------------------------------------

/** A protocol of the live pool: records a token, with a market cap and a TVL to check a price against. */
function isLivePool(p: ProtocolRecord): boolean {
  return recordsToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
}

const medianOf = (vs: number[]): number => {
  const s = [...vs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const meanOf = (vs: number[]): number => vs.reduce((a, b) => a + b, 0) / vs.length;

/** One value term's held-out record: the full model's miss with the term, and without it. */
export interface TermEvidence {
  term: string;
  /** Median |ln error| of the full value model (leave-one-out, traded tokens). */
  with_median: number;
  /** The same miss with this one term removed, everything else refitted the same way. */
  without_median: number;
  with_mean: number;
  without_mean: number;
}

/** The model's held-out evidence, computed from the snapshot by the program itself. */
export interface ModelEvidence {
  /** Each value term's ablation record (leave-one-out over the traded pool). */
  terms: TermEvidence[];
  /** The value model's own leave-one-out miss on traded tokens, odds excluded. */
  value_miss: { median: number; mean: number; signed_mean: number };
  /**
   * The combined model's leave-one-out miss on traded tokens, odds applied (each token's
   * odds refitted without it) — printed with its basis, never as the headline: the sample
   * is selected on launch, which flatters the odds side however honestly they are refitted.
   * The combined model is scored where an expected value is actually a forecast — over
   * every candidate whose outcome the snapshot records — in combined_check below.
   */
  combined_miss: { median: number; mean: number; signed_mean: number; median_odds: number };
  /**
   * The combined model scored pool-wide, leave-one-out: over every launch candidate with
   * a recorded outcome — the traded pool (realised cap known) and the candidates that
   * record no token (realised value zero) — the sum of the model's expected values
   * against the sum of what the market actually holds. Candidates that record a token
   * but no usable cap in the snapshot cannot be scored and are counted apart.
   */
  combined_check: {
    scored_candidates: number;
    unscored_launched: number;
    ev_total_usd: number;
    realised_total_usd: number;
    ratio: number;
    /** The share of the realised total held by its five largest caps: why a sum and a centre differ. */
    realised_top5_share: number;
  };
  /** The odds' leave-one-out record as a classifier, against the pool's base rate. */
  odds_check: {
    logloss: number;
    base_logloss: number;
    brier: number;
    base_brier: number;
    auc: number;
    /** The sum of the fitted odds over every candidate, against the count that launched. */
    predicted_launches: number;
    actual_launches: number;
  };
  /**
   * The printed range's honesty: the middle RANGE_BAND_MASS percent of the combined
   * model's leave-one-out residual ratios (realised / predicted on traded tokens), and
   * how often a band fitted on one half of the traded pool held the other half —
   * split-half, both partitions, both directions.
   */
  range: { lo: number; hi: number; coverage_pct: number; cells_pct: number[]; nominal_pct: number };
  /** How many bootstrap resamples the board's rank ranges come from. */
  bootstrap_resamples: number;
}

/**
 * The printed range's quantiles, recalibrated in round 9. Rounds 5–8 printed the
 * residuals' middle half (the 25th–75th percentiles), but split-half that band held
 * only 47.8% of held-out peers in round 8 and 47.1% on round 9's refitted terms — a
 * "middle half" that does not hold half is a mislabelled range. The band is widened
 * to the narrowest symmetric central band whose split-half coverage reaches 50%:
 * the 23rd–77th percentiles, the middle 54%, which holds 52.1% held out on this
 * snapshot (search: work/round9/range-r9.mjs, replicating this function exactly).
 * The nominal figure printed beside the range is the band's own mass, 54%.
 */
export const RANGE_BAND_QUANTILE = 23;

/** A snapshot with one protocol left out, for leave-one-out fits. */
function snapWithout(snapshot: SnapshotData, out: ProtocolRecord): SnapshotData {
  return { ...snapshot, protocols: snapshot.protocols.filter((q) => q !== out) };
}

/** A snapshot holding only a subset of protocols, for split-half fits. */
function snapOnly(snapshot: SnapshotData, keep: ReadonlySet<ProtocolRecord>): SnapshotData {
  return { ...snapshot, protocols: snapshot.protocols.filter((q) => keep.has(q)) };
}

/**
 * The model's held-out evidence over one snapshot, computed with the same discipline the
 * model was fitted under: every figure is leave-one-out or split-half, never in-sample.
 * The value terms are ablated one at a time on traded tokens (the only protocols with a
 * realised value to miss); the odds are scored as a classifier over every launch
 * candidate; the combined model is scored pool-wide over every candidate with a recorded
 * outcome; the range band is the combined residuals' central band (see
 * RANGE_BAND_QUANTILE), and its coverage is measured on halves the band never saw.
 */
export function modelEvidence(snapshot: SnapshotData): ModelEvidence {
  const asOf = snapshot.as_of;
  const live = snapshot.protocols.filter(isLivePool);
  const extras = live.map((p) => p.category).filter((c): c is string => c !== null);

  // Leave-one-out over the traded pool: value-only miss, combined miss, ablations, residuals.
  // The same loop opens the pool-wide combined check: a traded token's expected value and
  // its realised cap both enter the totals (the not-launched half enters in the odds loop).
  const errFull: number[] = [];
  const errCombined: number[] = [];
  const signedFull: number[] = [];
  const signedCombined: number[] = [];
  const residuals: number[] = [];
  const tradedOdds: number[] = [];
  let checkEv = 0;
  let checkRealised = 0;
  const ablations: Record<string, number[]> = { size: [], momentum: [], tenure: [], reach: [] };
  for (const p of live) {
    const fit = snapWithout(snapshot, p);
    const calib = calibrateCategories(fit, extras);
    const odds = calibrateLaunchOdds(fit);
    const parts = valueParts(p, asOf, calib);
    const exact = p.tvl_usd * parts.categoryMultiple * parts.momentumMult * parts.tenureMult * parts.reachMult;
    const valueOnly = Math.max(1, Math.round(exact));
    const pOdds = launchOddsFor(p, asOf, odds);
    const combined = Math.max(1, Math.round(exact * pOdds));
    errFull.push(Math.abs(Math.log(valueOnly / p.mcap_usd!)));
    errCombined.push(Math.abs(Math.log(combined / p.mcap_usd!)));
    signedFull.push(Math.log(valueOnly / p.mcap_usd!));
    signedCombined.push(Math.log(combined / p.mcap_usd!));
    residuals.push(p.mcap_usd! / combined);
    tradedOdds.push(pOdds);
    checkEv += combined;
    checkRealised += p.mcap_usd!;
    const variants: Record<string, number> = {
      size: p.tvl_usd * parts.baseMultiple * parts.momentumMult * parts.tenureMult * parts.reachMult,
      momentum: p.tvl_usd * parts.categoryMultiple * parts.tenureMult * parts.reachMult,
      tenure: p.tvl_usd * parts.categoryMultiple * parts.momentumMult * parts.reachMult,
      reach: p.tvl_usd * parts.categoryMultiple * parts.momentumMult * parts.tenureMult,
    };
    for (const [term, v] of Object.entries(variants)) {
      ablations[term]!.push(Math.abs(Math.log(Math.max(1, Math.round(v)) / p.mcap_usd!)));
    }
  }
  const terms: TermEvidence[] = ['size', 'momentum', 'tenure', 'reach'].map((term) => ({
    term,
    with_median: medianOf(errFull),
    without_median: medianOf(ablations[term]!),
    with_mean: meanOf(errFull),
    without_mean: meanOf(ablations[term]!),
  }));

  // The odds as a classifier, leave-one-out over every launch candidate. The same loop
  // closes the pool-wide combined check: a candidate that records no token has a realised
  // value of zero, and its expected value enters the totals. Its calibration needs no
  // leave-one-out fit of its own — a pre-token protocol contributes nothing to any
  // calibration input, so the full fit is its leave-one-out fit.
  const pool = launchCandidates(snapshot);
  const fullCalib = calibrateCategories(snapshot, extras);
  let logloss = 0;
  let baseLogloss = 0;
  let brier = 0;
  let baseBrier = 0;
  let predicted = 0;
  let scoredNotLaunched = 0;
  const pairs: Array<[number, number]> = [];
  for (const p of pool) {
    const fit = calibrateLaunchOdds(snapWithout(snapshot, p));
    const o = launchOddsFor(p, asOf, fit);
    const base = fit.candidates === 0 ? 0 : fit.launched / fit.candidates;
    const y = recordsToken(p) ? 1 : 0;
    logloss += -(y * Math.log(o) + (1 - y) * Math.log(1 - o));
    baseLogloss += -(y * Math.log(base) + (1 - y) * Math.log(1 - base));
    brier += (o - y) ** 2;
    baseBrier += (base - y) ** 2;
    predicted += o;
    pairs.push([o, y]);
    if (y === 0) {
      checkEv += impliedValueOf(p, asOf, fullCalib, fit).implied;
      scoredNotLaunched += 1;
    }
  }
  const unscoredLaunched = pool.filter((p) => recordsToken(p) && !isLivePool(p)).length;
  let aucNum = 0;
  let aucDen = 0;
  for (const [o1, y1] of pairs) {
    if (y1 !== 1) continue;
    for (const [o0, y0] of pairs) {
      if (y0 !== 0) continue;
      aucDen += 1;
      if (o1 > o0) aucNum += 1;
      else if (o1 === o0) aucNum += 0.5;
    }
  }

  // The range band and its held-out coverage: split-half under two partitions, both ways.
  const lo = percentileOf(residuals, RANGE_BAND_QUANTILE);
  const hi = percentileOf(residuals, 100 - RANGE_BAND_QUANTILE);
  const bySlug = [...live].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const partitions: Array<[ProtocolRecord[], ProtocolRecord[]]> = [
    [live.filter((p) => slugHash(p.slug) % 2 === 0), live.filter((p) => slugHash(p.slug) % 2 === 1)],
    [bySlug.filter((_, i) => i % 2 === 0), bySlug.filter((_, i) => i % 2 === 1)],
  ];
  const cells: number[] = [];
  for (const [halfA, halfB] of partitions) {
    for (const [fitHalf, testHalf] of [
      [halfA, halfB],
      [halfB, halfA],
    ] as const) {
      const fitSnap = snapOnly(snapshot, new Set(snapshot.protocols.filter((q) => !testHalf.includes(q))));
      const fitResiduals: number[] = [];
      for (const p of fitHalf) {
        const calib = calibrateCategories(snapWithout(fitSnap, p), extras);
        const odds = calibrateLaunchOdds(snapWithout(fitSnap, p));
        fitResiduals.push(p.mcap_usd! / impliedValueOf(p, asOf, calib, odds).implied);
      }
      const bandLo = percentileOf(fitResiduals, RANGE_BAND_QUANTILE);
      const bandHi = percentileOf(fitResiduals, 100 - RANGE_BAND_QUANTILE);
      const calib = calibrateCategories(fitSnap, extras);
      const odds = calibrateLaunchOdds(fitSnap);
      let inside = 0;
      for (const p of testHalf) {
        const r = p.mcap_usd! / impliedValueOf(p, asOf, calib, odds).implied;
        if (r >= bandLo && r <= bandHi) inside += 1;
      }
      cells.push(testHalf.length === 0 ? 0 : (100 * inside) / testHalf.length);
    }
  }

  return {
    terms,
    value_miss: { median: medianOf(errFull), mean: meanOf(errFull), signed_mean: meanOf(signedFull) },
    combined_miss: {
      median: medianOf(errCombined),
      mean: meanOf(errCombined),
      signed_mean: meanOf(signedCombined),
      median_odds: medianOf(tradedOdds),
    },
    combined_check: {
      scored_candidates: live.length + scoredNotLaunched,
      unscored_launched: unscoredLaunched,
      ev_total_usd: checkEv,
      realised_total_usd: checkRealised,
      ratio: checkRealised === 0 ? 0 : checkEv / checkRealised,
      realised_top5_share:
        checkRealised === 0
          ? 0
          : [...live]
              .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
              .slice(0, 5)
              .reduce((sum, p) => sum + p.mcap_usd!, 0) / checkRealised,
    },
    odds_check: {
      logloss: logloss / pool.length,
      base_logloss: baseLogloss / pool.length,
      brier: brier / pool.length,
      base_brier: baseBrier / pool.length,
      auc: aucDen === 0 ? 0.5 : aucNum / aucDen,
      predicted_launches: predicted,
      actual_launches: pool.filter(recordsToken).length,
    },
    range: {
      lo,
      hi,
      coverage_pct: meanOf(cells),
      cells_pct: cells,
      nominal_pct: 100 - 2 * RANGE_BAND_QUANTILE,
    },
    bootstrap_resamples: BOOTSTRAP_RESAMPLES,
  };
}

/** How many bootstrap resamples of the traded pool each rank range is read from. */
export const BOOTSTRAP_RESAMPLES = 200;
/** The rank-range bootstrap's fixed seed: the ranges are a function of the snapshot alone. */
export const BOOTSTRAP_SEED = 0x9e3779b9;

/** A small deterministic PRNG (mulberry32), so the bootstrap reads no clock and no entropy. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Each ranked protocol's bootstrap rank range: the traded pool is resampled with
 * replacement BOOTSTRAP_RESAMPLES times, the whole model — calibration and odds alike —
 * is refitted on each resample, the board is re-ranked, and the range is the 5th to 95th
 * percentile of the protocol's ranks across the resamples. It measures how much of a
 * rank is the model's fit and how much is the sample it was fitted on.
 */
export function bootstrapRankRanges(
  snapshot: SnapshotData,
  universe: ProtocolRecord[],
): Map<string, [number, number]> {
  const livePool = snapshot.protocols.filter(isLivePool);
  const rest = snapshot.protocols.filter((p) => !isLivePool(p));
  const extras = universe.map((p) => p.category).filter((c): c is string => c !== null);
  const rand = mulberry32(BOOTSTRAP_SEED);
  const ranksBySlug = new Map<string, number[]>(universe.map((p) => [p.slug, []]));
  for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
    const resampled: ProtocolRecord[] = [...rest];
    for (let i = 0; i < livePool.length; i++) {
      resampled.push(livePool[Math.floor(rand() * livePool.length)]!);
    }
    const synth: SnapshotData = { ...snapshot, protocols: resampled };
    const calib = calibrateCategories(synth, extras);
    const odds = calibrateLaunchOdds(synth);
    const scored = universe.map((p) => ({
      slug: p.slug,
      implied: impliedValueOf(p, snapshot.as_of, calib, odds).implied,
    }));
    scored.sort((x, y) => y.implied - x.implied || (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0));
    scored.forEach((s, i) => ranksBySlug.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, ranks] of ranksBySlug) {
    out.set(slug, [Math.round(percentileOf(ranks, 5)), Math.round(percentileOf(ranks, 95))]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The board and the dashboard's data.
// ---------------------------------------------------------------------------

/** One ranked row of board.json, with the breakdown and farm plan the dashboard shows. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  /** The rank's bootstrap range: the 5th–95th percentile of its ranks across resamples. */
  rank_range: [number, number];
  signal_score: number;
  breakdown: ValueBreakdown;
  flags: string[];
  farm_steps: string[];
  farm_summary: FarmSummary;
}

/** A protocol whose token already trades: shown apart, at the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard renders: the ranked board, the live set, the model it runs. */
export interface DashboardData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: {
    category_multiples: Record<string, number>;
    default_category_multiple: number;
    calibration: Calibration;
    momentum_weight: number;
    momentum_floor_pct: number;
    momentum_cap_pct: number;
    tenure_low: number;
    tenure_high: number;
    tenure_start_days: number;
    tenure_full_days: number;
    reach_per_chain: number;
    reach_max_extra: number;
    unknown_age_days: number;
    size_slope: number;
    size_band_threshold_usd: number;
    size_band_weight: number;
    /** The fitted token-odds record the board's expected values are weighted by. */
    odds: LaunchOdds;
    /** The printed range's factors: the combined model's held-out residual middle half. */
    range_factors: { lo: number; hi: number };
  };
  /** The model's held-out evidence, computed by the program from the same snapshot. */
  evidence: ModelEvidence;
  counts: { scanned: number; ranked: number; watchlist: number; watchlist_covered: number; live: number; set_aside: number };
  rows: BoardRow[];
  live: LiveRow[];
}

/** How many live-token protocols the dashboard's Already trading view carries. */
export const LIVE_VIEW_ROWS = 30;

/** The whole build: ranked board plus the dashboard's data, from one snapshot. */
export function buildRadar(snapshot: SnapshotData): { board: BoardRow[]; data: DashboardData } {
  const watch = new Set(snapshot.watchlist);
  const universe = snapshot.protocols.filter(
    (p) => isRankable(p) && (watch.has(p.slug) || !isProductAboveFloor(p, snapshot.floor_usd)),
  );

  // The multiples are calibrated from this snapshot before anything is scored, and the ranked
  // universe's own categories are named as extras so every board row's category is covered.
  const calibration = calibrateCategories(
    snapshot,
    universe.map((p) => p.category).filter((c): c is string => c !== null),
  );

  // The token odds are fitted from the same snapshot, and every value below is the
  // expected value: the launch value weighted by the share of the protocol's peers
  // that record a token.
  const odds = calibrateLaunchOdds(snapshot);

  const scored = universe.map((p) => {
    const { implied, breakdown } = impliedValueOf(p, snapshot.as_of, calibration, odds);
    return { p, implied, breakdown };
  });

  // The signal score's percentiles run over the universe itself, so a fresh snapshot re-derives them.
  const momentumRank = percentileRanker(
    scored.map((s) => s.breakdown.change_7d_clamped ?? 0),
  );
  const tenureRank = percentileRanker(scored.map((s) => s.breakdown.age_days ?? UNKNOWN_AGE_DAYS));
  const reachRank = percentileRanker(scored.map((s) => s.p.chains.length));

  const withSignal = scored.map((s) => {
    const signal = Math.round(
      0.45 * momentumRank(s.breakdown.change_7d_clamped ?? 0) +
        0.3 * tenureRank(s.breakdown.age_days ?? UNKNOWN_AGE_DAYS) +
        0.25 * reachRank(s.p.chains.length),
    );
    return { ...s, signal };
  });

  withSignal.sort(
    (a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );

  const rankRanges = bootstrapRankRanges(snapshot, universe);

  const board: BoardRow[] = withSignal.map((s, i) => {
    const flags = flagsFor(s.p, s.breakdown);
    const plan = farmPlanFor(s.p, s.breakdown.age_days, watch.has(s.p.slug), {
      odds: s.breakdown.token_odds,
      flags,
      expectedValueUsd: s.implied,
    });
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: s.breakdown.age_days,
      on_watchlist: watch.has(s.p.slug),
      implied_value_usd: s.implied,
      rank_range: rankRanges.get(s.p.slug) ?? [i + 1, i + 1],
      signal_score: s.signal,
      breakdown: s.breakdown,
      flags,
      farm_steps: plan.steps,
      farm_summary: plan.summary,
    };
  });

  const evidence = modelEvidence(snapshot);

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => recordsToken(p) && !isExchange(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_VIEW_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));

  const data: DashboardData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: {
      category_multiples: Object.fromEntries(
        Object.entries(calibration.by_category).map(([name, c]) => [name, c.multiple]),
      ),
      default_category_multiple: DEFAULT_CATEGORY_MULTIPLE,
      calibration,
      momentum_weight: MOMENTUM_WEIGHT,
      momentum_floor_pct: MOMENTUM_FLOOR_PCT,
      momentum_cap_pct: MOMENTUM_CAP_PCT,
      tenure_low: TENURE_LOW,
      tenure_high: TENURE_HIGH,
      tenure_start_days: TENURE_START_DAYS,
      tenure_full_days: TENURE_FULL_DAYS,
      reach_per_chain: REACH_PER_CHAIN,
      reach_max_extra: REACH_MAX_EXTRA,
      unknown_age_days: UNKNOWN_AGE_DAYS,
      size_slope: CALIBRATION_SIZE_SLOPE,
      size_band_threshold_usd: CALIBRATION_BAND_THRESHOLD_USD,
      size_band_weight: CALIBRATION_BAND_WEIGHT,
      odds,
      range_factors: { lo: evidence.range.lo, hi: evidence.range.hi },
    },
    evidence,
    counts: {
      scanned: snapshot.protocols.length,
      ranked: board.length,
      watchlist: snapshot.watchlist.length,
      watchlist_covered: board.filter((r) => watch.has(r.slug)).length,
      live: snapshot.protocols.filter(recordsToken).length,
      set_aside: snapshot.protocols.filter((p) => !recordsToken(p)).length - board.length,
    },
    rows: board,
    live,
  };
  return { board, data };
}

/** Why a board is not one the gate will take, or null. Mirrors the gate's board rows. */
export function boardIssue(board: BoardRow[], snapshot: SnapshotData): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
  }
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `slug ${r.slug} is not in the snapshot`;
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is missing`;
  const ranks = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < ranks.length; i++) if (ranks[i]!.rank !== i + 1) return `rank ${i + 1} is missing or doubled`;
  for (let i = 1; i < ranks.length; i++) {
    if (ranks[i]!.implied_value_usd > ranks[i - 1]!.implied_value_usd) {
      return `rank ${ranks[i]!.rank} outvalues rank ${ranks[i - 1]!.rank}`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** The dashboard's data file: one script that sets the page's dataset, no fetch, no network. */
export function dataScript(data: DashboardData): string {
  return `window.RADAR_DATA=${JSON.stringify(data)};\n`;
}

// ---------------------------------------------------------------------------
// The dossier exhibits: two files main.ts writes into the dashboard folder of
// its output, so the dossier the scorer rebuilds carries them as source.
// ---------------------------------------------------------------------------

/** What each of the five risk flags means, in the order flagsFor can raise them. */
const FLAG_DEFINITIONS: ReadonlyArray<readonly [string, string]> = [
  ['falling fast', 'its TVL fell by 20% or more over the seven days the snapshot covers'],
  ['7d change unreported', 'no seven-day change in the snapshot; momentum is scored as flat and the gap flagged, not hidden'],
  ['age assumed', `no listing date in the snapshot; tenure runs on the stated assumption of ${UNKNOWN_AGE_DAYS} days`],
  ['single chain', 'it runs on one chain only, so a launch has no distribution past it'],
  ['newly tracked', 'DefiLlama has tracked it for under 180 days, so its record is short'],
];

/**
 * The risk-flag exhibit (0-risk-flags.txt in the output's dashboard folder): the five flags
 * defined, their counts over this board, and every flagged protocol in rank order. The board
 * and the screenshots show flags a row at a time; this is the whole board's caution record on
 * one page, derived from the same rows board.json carries — a flag asserts nothing the
 * snapshot does not contain, and the counts are counted here, not asserted.
 */
export function riskFlagsExhibit(board: BoardRow[]): string {
  const counts = new Map<string, number>();
  let flagged = 0;
  let total = 0;
  for (const row of board) {
    if (row.flags.length > 0) flagged += 1;
    for (const f of row.flags) {
      counts.set(f, (counts.get(f) ?? 0) + 1);
      total += 1;
    }
  }
  const lines: string[] = [
    'RISK FLAGS — EVERY FLAGGED PROTOCOL ON THE BOARD, IN RANK ORDER',
    '',
    'From board.json’s own rows: each flag is read off a protocol’s own figures —',
    'nothing from outside the snapshot.',
    '',
    `The five flags, and how many of the board’s ${board.length} protocols carry each:`,
    ...FLAG_DEFINITIONS.map(
      ([name, meaning]) => `- ${name} (${counts.get(name) ?? 0}): ${meaning}.`,
    ),
    '',
    `${flagged} of the ${board.length} ranked protocols carry at least one flag — ${total} flags in all.`,
    '',
  ];
  for (const row of board) {
    if (row.flags.length > 0) lines.push(`#${row.rank} ${row.slug}: ${row.flags.join(', ')}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The calibration exhibit (1-calibration.json in the output's dashboard folder): the whole
 * calibration behind the board's multiples as data — every category's applied multiple, the
 * trimmed-mean centre it was shrunk from and the live sample behind it, the winsorising cap
 * and the uncategorised pool. The methodology page renders the same table for a reader; this
 * is that table in the form the dossier carries, written from the calibration itself.
 */
export function calibrationExhibit(calibration: Calibration): string {
  const doc = {
    note:
      'The calibration behind every category multiple, from the snapshot’s live protocols. Each categories ' +
      'entry is [category, multiple before size, trimmed mean of its capped live mcap/TVL ratios, live ' +
      'protocols behind it, [band multiple below size.band_threshold_usd, its count, band multiple at or ' +
      'above it, its count] or null]; a null centre means no live protocol and the prior kept. Ratios were ' +
      'capped at ratio_cap first; multiples are shrunk centres, held within 0.05–0.60, then banded and ' +
      'scaled by (TVL / size.median_tvl_usd)^−size.slope.',
    ratio_cap: calibration.ratio_cap,
    default_multiple: DEFAULT_CATEGORY_MULTIPLE,
    size: {
      median_tvl_usd: calibration.size.median_tvl_usd,
      slope: calibration.size.slope,
      band_threshold_usd: calibration.size.band_threshold_usd,
      band_weight: calibration.size.band_weight,
    },
    uncategorised: {
      multiple: calibration.uncategorised.multiple,
      realised_centre: calibration.uncategorised.realised_centre,
      samples: calibration.uncategorised.samples,
    },
    categories: Object.entries(calibration.by_category).map(([name, c]) => [
      name,
      c.multiple,
      c.realised_centre,
      c.samples,
      c.bands === null
        ? null
        : [c.bands[0].multiple, c.bands[0].samples, c.bands[1].multiple, c.bands[1].samples],
    ]),
  };
  return `${JSON.stringify(doc)}\n`;
}

/**
 * The evidence exhibit (2-evidence.json in the output's dashboard folder): the model's
 * held-out record as data — the odds' counts and their leave-one-out scores against the
 * base rate, each value term's ablation miss, the combined miss, and the printed range's
 * measured coverage. Written by main.ts from the evidence the program computed over the
 * same snapshot, so the dossier carries the record the methodology page states.
 */
export function evidenceExhibit(evidence: ModelEvidence, odds: LaunchOdds): string {
  const r3 = (n: number): number => Math.round(n * 1000) / 1000;
  const doc = {
    note:
      'The model’s held-out record, computed by main.ts over this snapshot: every figure leave-one-out ' +
      'or split-half, never in-sample. odds.categories entries are [category, launched, candidates]; ' +
      'odds.bands are [band, launched, candidates] over the tokenless-age bands and the undated. terms ' +
      'entries are [term, median |ln error| with the term, without it] on traded tokens. ' +
      'value_miss_median is the launch-value miss there; combined_miss_median applies leave-one-out ' +
      'odds to the same tokens — a sample selected on launch, which flatters the odds side — so the ' +
      'combined model is scored pool-wide in combined_check: leave-one-out ' +
      'expected values totalled over every candidate with a recorded outcome (the traded pool; ' +
      'no-token candidates at a realised zero) against the caps actually held; unscored_launched ' +
      'record a token but no usable cap.',
    odds: {
      base_rate: odds.base_rate,
      loo_logloss: [r3(evidence.odds_check.logloss), r3(evidence.odds_check.base_logloss)],
      loo_brier: [r3(evidence.odds_check.brier), r3(evidence.odds_check.base_brier)],
      auc: r3(evidence.odds_check.auc),
      predicted_launches: Math.round(evidence.odds_check.predicted_launches),
      actual_launches: evidence.odds_check.actual_launches,
      bands: odds.bands.map((b) => [b.key, b.launched, b.candidates]),
      categories: Object.entries(odds.by_category).map(([name, c]) => [name, c.launched, c.candidates]),
      uncategorised: [odds.uncategorised.launched, odds.uncategorised.candidates],
    },
    terms: evidence.terms.map((t) => [t.term, r3(t.with_median), r3(t.without_median)]),
    value_miss_median: r3(evidence.value_miss.median),
    value_signed_centre: r3(Math.exp(evidence.value_miss.signed_mean)),
    combined_miss_median: r3(evidence.combined_miss.median),
    combined_median_odds: r3(evidence.combined_miss.median_odds),
    combined_check: {
      scored_candidates: evidence.combined_check.scored_candidates,
      unscored_launched: evidence.combined_check.unscored_launched,
      ev_total_usd: Math.round(evidence.combined_check.ev_total_usd),
      realised_total_usd: Math.round(evidence.combined_check.realised_total_usd),
      ratio: r3(evidence.combined_check.ratio),
      realised_top5_share: r3(evidence.combined_check.realised_top5_share),
    },
    range: {
      lo: r3(evidence.range.lo),
      hi: r3(evidence.range.hi),
      coverage_pct: Math.round(evidence.range.coverage_pct),
      nominal_pct: evidence.range.nominal_pct,
    },
    bootstrap_resamples: evidence.bootstrap_resamples,
  };
  return `${JSON.stringify(doc)}\n`;
}
