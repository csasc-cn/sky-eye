use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::Path, sync::Arc, time::Duration};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

const VIZIER_TAP_SYNC: &str = "https://tapvizier.cds.unistra.fr/TAPVizieR/tap/sync";
pub(crate) const VIZIER_FRANCE_ASU: &str = "https://vizier.cds.unistra.fr/viz-bin/asu-tsv";
pub(crate) const VIZIER_JAPAN_ASU: &str = "https://vizier.nao.ac.jp/viz-bin/asu-tsv";
pub(crate) const VIZIER_INDIA_ASU: &str = "https://vizier.iucaa.in/viz-bin/asu-tsv";
pub(crate) const VIZIER_RUSSIA_ASU: &str = "https://vizier.inasan.ru/viz-bin/asu-tsv";
pub(crate) const VIZIER_CHINA_ASU: &str = "https://vizier.china-vo.org/viz-bin/asu-tsv";
pub(crate) const VIZIER_USA_ASU: &str = "https://vizier.cfa.harvard.edu/viz-bin/asu-tsv";
pub(crate) const VIZIER_SOUTH_AFRICA_ASU: &str = "https://vizier.idia.ac.za/viz-bin/asu-tsv";
const ESA_GAIA_TAP_SYNC: &str = "https://gea.esac.esa.int/tap-server/tap/sync";
const GAIA_DR3_TABLE: &str = "I/355/gaiadr3";
const GAIA_DR3_TAP_SCHEMA: &str = "large_tables";
const GAIA_REFERENCE_EPOCH: f64 = 2016.0;
const J2000_JD: f64 = 2_451_545.0;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const AUTO_QUERY_BUDGET: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum GaiaCatalogMode {
    #[default]
    Auto,
    Offline,
    Online,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum GaiaOnlineProvider {
    VizierFrance,
    VizierJapan,
    VizierIndia,
    VizierRussia,
    VizierChina,
    VizierUsa,
    VizierSouthAfrica,
    #[default]
    Esa,
}

impl GaiaOnlineProvider {
    pub const ALL: [Self; 8] = [
        Self::Esa,
        Self::VizierFrance,
        Self::VizierUsa,
        Self::VizierJapan,
        Self::VizierIndia,
        Self::VizierRussia,
        Self::VizierChina,
        Self::VizierSouthAfrica,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::VizierFrance => "法国 VizieR",
            Self::VizierJapan => "日本 VizieR",
            Self::VizierIndia => "印度 VizieR",
            Self::VizierRussia => "俄罗斯 VizieR",
            Self::VizierChina => "中国 VizieR",
            Self::VizierUsa => "美国 VizieR",
            Self::VizierSouthAfrica => "南非 VizieR",
            Self::Esa => "ESA Gaia Archive",
        }
    }

    fn tap_endpoint(self) -> Option<&'static str> {
        match self {
            Self::VizierFrance => Some(VIZIER_TAP_SYNC),
            Self::Esa => Some(ESA_GAIA_TAP_SYNC),
            _ => None,
        }
    }

    fn asu_endpoint(self) -> Option<&'static str> {
        match self {
            Self::VizierFrance => Some(VIZIER_FRANCE_ASU),
            Self::VizierJapan => Some(VIZIER_JAPAN_ASU),
            Self::VizierIndia => Some(VIZIER_INDIA_ASU),
            Self::VizierRussia => Some(VIZIER_RUSSIA_ASU),
            Self::VizierChina => Some(VIZIER_CHINA_ASU),
            Self::VizierUsa => Some(VIZIER_USA_ASU),
            Self::VizierSouthAfrica => Some(VIZIER_SOUTH_AFRICA_ASU),
            Self::Esa => None,
        }
    }

    fn is_esa(self) -> bool {
        matches!(self, Self::Esa)
    }

    fn cache_code(self) -> u8 {
        match self {
            Self::VizierFrance => 1,
            Self::VizierJapan => 2,
            Self::VizierIndia => 3,
            Self::VizierRussia => 4,
            Self::VizierChina => 5,
            Self::VizierUsa => 6,
            Self::VizierSouthAfrica => 7,
            Self::Esa => 8,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct GaiaCatalogConfig {
    pub mode: GaiaCatalogMode,
    pub online_provider: GaiaOnlineProvider,
}

impl Default for GaiaCatalogConfig {
    fn default() -> Self {
        Self {
            mode: GaiaCatalogMode::Auto,
            online_provider: GaiaOnlineProvider::Esa,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct GaiaQuery {
    pub ra_deg: f64,
    pub dec_deg: f64,
    pub radius_deg: f64,
    pub observation_jd: Option<f64>,
    pub max_rows: Option<u32>,
}

impl GaiaQuery {
    pub(crate) fn validate(&self) -> Result<(), CatalogError> {
        if !self.ra_deg.is_finite() || !(0.0..360.0).contains(&self.ra_deg) {
            return Err(CatalogError::InvalidQuery("RA must be in [0, 360) degrees"));
        }
        if !self.dec_deg.is_finite() || !(-90.0..=90.0).contains(&self.dec_deg) {
            return Err(CatalogError::InvalidQuery(
                "Dec must be in [-90, 90] degrees",
            ));
        }
        if !self.radius_deg.is_finite()
            || !(0.0..=2.0).contains(&self.radius_deg)
            || self.radius_deg == 0.0
        {
            return Err(CatalogError::InvalidQuery(
                "cone radius must be in (0, 2] degrees",
            ));
        }
        if self.max_rows.unwrap_or(5_000) == 0 || self.max_rows.unwrap_or(5_000) > 50_000 {
            return Err(CatalogError::InvalidQuery("max_rows must be in [1, 50000]"));
        }
        if self.observation_jd.is_some_and(|jd| !jd.is_finite()) {
            return Err(CatalogError::InvalidQuery("observation JD must be finite"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GaiaSource {
    /// String is intentional: Gaia DR3 identifiers exceed JavaScript's exact
    /// integer range and would lose precision when serialized as JSON numbers.
    pub source_id: String,
    pub ra_deg: f64,
    pub dec_deg: f64,
    pub catalog_ra_deg: f64,
    pub catalog_dec_deg: f64,
    pub pm_ra_mas_per_year: Option<f64>,
    pub pm_dec_mas_per_year: Option<f64>,
    pub ra_error_mas: Option<f64>,
    pub dec_error_mas: Option<f64>,
    pub pm_ra_error_mas_per_year: Option<f64>,
    pub pm_dec_error_mas_per_year: Option<f64>,
    pub ra_dec_correlation: Option<f64>,
    pub parallax_mas: Option<f64>,
    pub parallax_error_mas: Option<f64>,
    pub ruwe: Option<f64>,
    pub duplicated_source: bool,
    pub astrometric_params_solved: Option<i64>,
    pub propagated_ra_error_mas: Option<f64>,
    pub propagated_dec_error_mas: Option<f64>,
    pub g_mag: Option<f32>,
    pub epoch_year: f64,
}

impl GaiaSource {
    pub(crate) fn propagated_to(&self, epoch_year: f64) -> Self {
        let (ra_deg, dec_deg) = propagate_position(
            self.catalog_ra_deg,
            self.catalog_dec_deg,
            self.pm_ra_mas_per_year,
            self.pm_dec_mas_per_year,
            epoch_year,
        );
        let years = epoch_year - GAIA_REFERENCE_EPOCH;
        let propagated_ra_error_mas = self
            .ra_error_mas
            .map(|error| error.hypot(self.pm_ra_error_mas_per_year.unwrap_or(0.0) * years.abs()));
        let propagated_dec_error_mas = self
            .dec_error_mas
            .map(|error| error.hypot(self.pm_dec_error_mas_per_year.unwrap_or(0.0) * years.abs()));
        Self {
            ra_deg,
            dec_deg,
            propagated_ra_error_mas,
            propagated_dec_error_mas,
            epoch_year,
            ..self.clone()
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct GaiaQueryResult {
    pub catalog: &'static str,
    pub endpoint: String,
    pub query: GaiaQuerySummary,
    pub sources: Vec<GaiaSource>,
    pub cached: bool,
    pub adql: String,
    pub response_sha256: String,
    pub queried_unix: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct GaiaQuerySummary {
    pub ra_deg: f64,
    pub dec_deg: f64,
    pub radius_deg: f64,
    pub epoch_year: f64,
    pub max_rows: u32,
}

#[derive(Debug, thiserror::Error)]
pub enum CatalogError {
    #[error("invalid Gaia query: {0}")]
    InvalidQuery(&'static str),
    #[error("VizieR TAP request failed: {0}")]
    Network(#[from] reqwest::Error),
    #[error("VizieR TAP returned HTTP {status}: {preview}")]
    HttpStatus { status: u16, preview: String },
    #[error("VizieR TAP request was cancelled")]
    Cancelled,
    #[error("Gaia source is missing required column {0}")]
    MissingColumn(&'static str),
    #[error("invalid Gaia row {row}: {reason}")]
    InvalidRow { row: usize, reason: String },
    #[error("invalid Gaia response: {0}")]
    InvalidResponse(String),
    #[error("invalid VizieR TAP JSON: {0}")]
    InvalidJson(#[from] serde_json::Error),
    #[error("{provider} did not return Gaia DR3 data: {reason}")]
    SourceUnavailable {
        provider: &'static str,
        reason: String,
    },
    #[error("GAIA_SOURCE_UNAVAILABLE: {0}")]
    SourcesUnavailable(String),
    #[error("{0}")]
    Offline(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct CacheKey {
    ra_microdeg: i64,
    dec_microdeg: i64,
    radius_microdeg: i64,
    epoch_milliyear: i64,
    max_rows: u32,
    mode: u8,
    provider: u8,
}

impl CacheKey {
    fn new(query: &GaiaQuery, config: &GaiaCatalogConfig) -> Self {
        let epoch = observation_epoch(query.observation_jd);
        Self {
            ra_microdeg: (query.ra_deg * 1_000_000.0).round() as i64,
            dec_microdeg: (query.dec_deg * 1_000_000.0).round() as i64,
            radius_microdeg: (query.radius_deg * 1_000_000.0).round() as i64,
            epoch_milliyear: (epoch * 1_000.0).round() as i64,
            max_rows: query.max_rows.unwrap_or(5_000),
            mode: match config.mode {
                GaiaCatalogMode::Auto => 0,
                GaiaCatalogMode::Offline => 1,
                GaiaCatalogMode::Online => 2,
            },
            provider: config.online_provider.cache_code(),
        }
    }
}

#[derive(Clone)]
pub struct VizierClient {
    http: reqwest::Client,
    cache: Arc<Mutex<HashMap<CacheKey, GaiaQueryResult>>>,
    preferred: Arc<Mutex<Option<GaiaOnlineProvider>>>,
}

impl Default for VizierClient {
    fn default() -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(4))
            .user_agent(format!("SkyEye/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            cache: Arc::new(Mutex::new(HashMap::new())),
            preferred: Arc::new(Mutex::new(None)),
        }
    }
}

impl VizierClient {
    pub async fn query_gaia(
        &self,
        query: GaiaQuery,
        config: &GaiaCatalogConfig,
        data_dir: &Path,
        cancellation: CancellationToken,
    ) -> Result<GaiaQueryResult, CatalogError> {
        query.validate()?;
        let epoch_year = observation_epoch(query.observation_jd);

        if config.mode == GaiaCatalogMode::Offline {
            return crate::catalog::local_gaia::query_local(data_dir, &query, epoch_year);
        }

        let key = CacheKey::new(&query, config);
        if let Some(mut result) = self.cache.lock().await.get(&key).cloned() {
            result.cached = true;
            return Ok(result);
        }

        let result = match config.mode {
            GaiaCatalogMode::Auto => self.query_auto(&query, epoch_year, &cancellation).await?,
            GaiaCatalogMode::Online => {
                let provider = config.online_provider;
                let result = self
                    .query_provider(provider, &query, epoch_year, &cancellation)
                    .await?;
                *self.preferred.lock().await = Some(provider);
                result
            }
            GaiaCatalogMode::Offline => unreachable!(),
        };
        self.cache.lock().await.insert(key, result.clone());
        Ok(result)
    }

    async fn query_auto(
        &self,
        query: &GaiaQuery,
        epoch_year: f64,
        cancellation: &CancellationToken,
    ) -> Result<GaiaQueryResult, CatalogError> {
        let attempt = async {
            let preferred = *self.preferred.lock().await;
            let mut providers = Vec::with_capacity(GaiaOnlineProvider::ALL.len());
            if let Some(preferred) = preferred {
                providers.push(preferred);
            }
            for provider in GaiaOnlineProvider::ALL {
                if !providers.contains(&provider) {
                    providers.push(provider);
                }
            }

            let mut errors = Vec::new();
            let mut empty_result = None;
            for provider in providers {
                if cancellation.is_cancelled() {
                    return Err(CatalogError::Cancelled);
                }
                match self
                    .query_provider(provider, query, epoch_year, cancellation)
                    .await
                {
                    Ok(result) if !result.sources.is_empty() => {
                        *self.preferred.lock().await = Some(provider);
                        return Ok(result);
                    }
                    Ok(result) => {
                        if empty_result.is_none() {
                            empty_result = Some(result);
                        }
                    }
                    Err(error) => errors.push(format!("{}: {error}", provider.label())),
                }
            }
            if let Some(result) = empty_result {
                return Ok(result);
            }
            let detail = if errors.is_empty() {
                "没有可用的在线 Gaia 来源".to_string()
            } else {
                errors.join("；")
            };
            Err(CatalogError::SourcesUnavailable(format!(
                "{detail}。可切换到 ESA，或在设置中导入 Gaia 离线数据。"
            )))
        };
        tokio::time::timeout(AUTO_QUERY_BUDGET, attempt)
            .await
            .map_err(|_| {
                CatalogError::SourcesUnavailable(
                    "自动查询在 45 秒内没有取得可用的在线 Gaia 数据。可指定 ESA，或在设置中导入 Gaia 离线数据。"
                        .to_string(),
                )
            })?
    }

    async fn query_provider(
        &self,
        provider: GaiaOnlineProvider,
        query: &GaiaQuery,
        epoch_year: f64,
        cancellation: &CancellationToken,
    ) -> Result<GaiaQueryResult, CatalogError> {
        let max_rows = query.max_rows.unwrap_or(5_000);
        let mut errors = Vec::new();

        if let Some(endpoint) = provider.tap_endpoint() {
            let adql = if provider.is_esa() {
                build_esa_adql(query, max_rows)
            } else {
                build_gaia_adql(query, max_rows)
            };
            match self
                .query_tap(provider, endpoint, &adql, epoch_year, cancellation)
                .await
            {
                Ok(sources) => {
                    return Ok(build_result(
                        query,
                        epoch_year,
                        max_rows,
                        sources,
                        endpoint.to_string(),
                        adql,
                    ));
                }
                Err(CatalogError::Cancelled) => return Err(CatalogError::Cancelled),
                Err(error) => errors.push(error.to_string()),
            }
        }

        if let Some(endpoint) = provider.asu_endpoint() {
            match self
                .query_asu(provider, endpoint, query, epoch_year, cancellation)
                .await
            {
                Ok(sources) => {
                    return Ok(build_result(
                        query,
                        epoch_year,
                        max_rows,
                        sources,
                        endpoint.to_string(),
                        asu_description(query, max_rows),
                    ));
                }
                Err(CatalogError::Cancelled) => return Err(CatalogError::Cancelled),
                Err(error) => errors.push(error.to_string()),
            }
        }

        Err(CatalogError::SourceUnavailable {
            provider: provider.label(),
            reason: if errors.is_empty() {
                "没有可用的查询接口".to_string()
            } else {
                errors.join("; ")
            },
        })
    }

    async fn query_tap(
        &self,
        provider: GaiaOnlineProvider,
        endpoint: &str,
        adql: &str,
        epoch_year: f64,
        cancellation: &CancellationToken,
    ) -> Result<Vec<GaiaSource>, CatalogError> {
        let request = self
            .http
            .post(endpoint)
            .timeout(REQUEST_TIMEOUT)
            .form(&[
                ("REQUEST", "doQuery"),
                ("LANG", "ADQL"),
                ("FORMAT", "json"),
                ("QUERY", adql),
            ])
            .send();
        let response = tokio::select! {
            _ = cancellation.cancelled() => return Err(CatalogError::Cancelled),
            response = request => response?,
        };
        let status = response.status();
        let response_url = response.url().to_string();
        let body = tokio::select! {
            _ = cancellation.cancelled() => return Err(CatalogError::Cancelled),
            body = response.text() => body?,
        };
        debug_vizier_response(&response_url, status.as_u16(), adql, &body);
        if !status.is_success() {
            return Err(CatalogError::HttpStatus {
                status: status.as_u16(),
                preview: response_preview(&body, 512),
            });
        }
        if body.trim_start().starts_with('<') {
            return Err(CatalogError::SourceUnavailable {
                provider: provider.label(),
                reason: "服务返回了 HTML 而不是 TAP JSON".to_string(),
            });
        }
        parse_gaia_json(&body, epoch_year)
    }

    async fn query_asu(
        &self,
        provider: GaiaOnlineProvider,
        endpoint: &str,
        query: &GaiaQuery,
        epoch_year: f64,
        cancellation: &CancellationToken,
    ) -> Result<Vec<GaiaSource>, CatalogError> {
        let max_rows = query.max_rows.unwrap_or(5_000);
        let coordinates = format!("{:.8}{:+.8}", query.ra_deg, query.dec_deg);
        let radius = format!("{:.4}", query.radius_deg * 3600.0);
        let max_rows = max_rows.to_string();
        let request = self
            .http
            .get(endpoint)
            .timeout(REQUEST_TIMEOUT)
            .query(&[
                ("-source", GAIA_DR3_TABLE),
                ("-c", coordinates.as_str()),
                ("-c.rs", radius.as_str()),
                ("-out", GAIA_OUTPUT_COLUMNS),
                ("-out.max", max_rows.as_str()),
                ("-sort", "Gmag"),
                ("-order", "I"),
            ])
            .send();
        let response = tokio::select! {
            _ = cancellation.cancelled() => return Err(CatalogError::Cancelled),
            response = request => response?,
        };
        let status = response.status();
        let response_url = response.url().to_string();
        let body = tokio::select! {
            _ = cancellation.cancelled() => return Err(CatalogError::Cancelled),
            body = response.text() => body?,
        };
        debug_vizier_response(&response_url, status.as_u16(), "ASU", &body);
        if !status.is_success() {
            return Err(CatalogError::HttpStatus {
                status: status.as_u16(),
                preview: response_preview(&body, 512),
            });
        }
        if body.trim_start().starts_with('<') {
            return Err(CatalogError::SourceUnavailable {
                provider: provider.label(),
                reason: "服务返回了 HTML 而不是 VizieR TSV".to_string(),
            });
        }
        parse_asu_tsv(&body, epoch_year).map_err(|error| match error {
            CatalogError::SourceUnavailable { reason, .. } => CatalogError::SourceUnavailable {
                provider: provider.label(),
                reason,
            },
            other => other,
        })
    }
}

const GAIA_OUTPUT_COLUMNS: &str =
    "Source,RA_ICRS,DE_ICRS,e_RA_ICRS,e_DE_ICRS,pmRA,pmDE,e_pmRA,e_pmDE,RADEcor,Plx,e_Plx,RUWE,Dup,Solved,Gmag";

fn asu_description(query: &GaiaQuery, max_rows: u32) -> String {
    format!(
        "VizieR ASU: source={GAIA_DR3_TABLE}, center={:.8} {:+.8}, radius={:.8} deg, max={max_rows}",
        query.ra_deg, query.dec_deg, query.radius_deg
    )
}

fn build_result(
    query: &GaiaQuery,
    epoch_year: f64,
    max_rows: u32,
    sources: Vec<GaiaSource>,
    endpoint: String,
    adql: String,
) -> GaiaQueryResult {
    let encoded = serde_json::to_vec(&sources).unwrap_or_default();
    GaiaQueryResult {
        catalog: GAIA_DR3_TABLE,
        endpoint,
        query: GaiaQuerySummary {
            ra_deg: query.ra_deg,
            dec_deg: query.dec_deg,
            radius_deg: query.radius_deg,
            epoch_year,
            max_rows,
        },
        sources,
        cached: false,
        adql,
        response_sha256: hex::encode(Sha256::digest(encoded)),
        queried_unix: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    }
}

fn build_gaia_adql(query: &GaiaQuery, max_rows: u32) -> String {
    format!(
        "SELECT TOP {max_rows} Source, RA_ICRS, DE_ICRS, e_RA_ICRS, e_DE_ICRS, \
         pmRA, pmDE, e_pmRA, e_pmDE, RADEcor, Plx, e_Plx, RUWE, Dup, Solved, Gmag \
         FROM \"{GAIA_DR3_TAP_SCHEMA}\".\"{GAIA_DR3_TABLE}\" \
         WHERE Gmag IS NOT NULL AND 1=CONTAINS(POINT('ICRS', RA_ICRS, DE_ICRS), \
         CIRCLE('ICRS', {:.10}, {:.10}, {:.10})) ORDER BY Gmag ASC",
        query.ra_deg, query.dec_deg, query.radius_deg
    )
}

pub(crate) fn build_esa_adql(query: &GaiaQuery, max_rows: u32) -> String {
    format!(
        "SELECT TOP {max_rows} source_id, ra, dec, ra_error, dec_error, pmra, pmdec, \
         pmra_error, pmdec_error, ra_dec_corr, parallax, parallax_error, ruwe, \
         duplicated_source, astrometric_params_solved, phot_g_mean_mag \
         FROM gaiadr3.gaia_source \
         WHERE phot_g_mean_mag IS NOT NULL AND 1=CONTAINS(POINT('ICRS', ra, dec), \
         CIRCLE('ICRS', {:.10}, {:.10}, {:.10})) ORDER BY phot_g_mean_mag ASC",
        query.ra_deg, query.dec_deg, query.radius_deg
    )
}

fn observation_epoch(jd: Option<f64>) -> f64 {
    jd.map_or(GAIA_REFERENCE_EPOCH, |value| {
        2000.0 + (value - J2000_JD) / 365.25
    })
}

#[derive(Debug, Deserialize)]
struct TapJson {
    metadata: Vec<TapColumn>,
    data: Vec<Vec<Value>>,
}

#[derive(Debug, Deserialize)]
struct TapColumn {
    name: String,
}

fn parse_gaia_json(body: &str, epoch_year: f64) -> Result<Vec<GaiaSource>, CatalogError> {
    let response: TapJson = serde_json::from_str(body)?;
    let columns: Vec<String> = response
        .metadata
        .into_iter()
        .map(|column| column.name)
        .collect();
    parse_gaia_rows(&columns, &response.data, epoch_year, false).map(|(sources, _)| sources)
}

fn parse_asu_tsv(body: &str, epoch_year: f64) -> Result<Vec<GaiaSource>, CatalogError> {
    let lines: Vec<&str> = body.lines().collect();
    let Some(header_index) = lines.iter().position(|line| {
        let line = line.trim();
        !line.is_empty() && !line.starts_with('#') && line.contains('\t')
    }) else {
        return Err(CatalogError::SourceUnavailable {
            provider: "VizieR",
            reason: "该镜像没有返回 Gaia DR3 表数据".to_string(),
        });
    };
    let columns: Vec<String> = lines[header_index]
        .split('\t')
        .map(|column| column.trim().to_string())
        .collect();
    let Some(separator_index) = lines
        .iter()
        .enumerate()
        .skip(header_index + 1)
        .find_map(|(index, line)| line.trim_start().starts_with("---").then_some(index))
    else {
        return Err(CatalogError::SourceUnavailable {
            provider: "VizieR",
            reason: "TSV 响应缺少数据表头".to_string(),
        });
    };
    let rows: Vec<Vec<Value>> = lines
        .iter()
        .skip(separator_index + 1)
        .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
        .map(|line| {
            line.split('\t')
                .map(|value| Value::String(value.trim().to_string()))
                .collect()
        })
        .collect();
    parse_gaia_rows(&columns, &rows, epoch_year, false).map(|(sources, _)| sources)
}

pub(crate) fn parse_gaia_rows(
    columns: &[String],
    rows: &[Vec<Value>],
    epoch_year: f64,
    skip_invalid: bool,
) -> Result<(Vec<GaiaSource>, usize), CatalogError> {
    let indices = ColumnIndices::resolve(columns)?;
    let mut sources = Vec::with_capacity(rows.len());
    let mut skipped = 0;
    for (index, row) in rows.iter().enumerate() {
        match indices.parse(row, index, epoch_year) {
            Ok(source) => sources.push(source),
            Err(_) if skip_invalid => skipped += 1,
            Err(error) => return Err(error),
        }
    }
    Ok((sources, skipped))
}

#[derive(Debug)]
struct ColumnIndices {
    source: usize,
    ra: usize,
    dec: usize,
    pm_ra: Option<usize>,
    pm_dec: Option<usize>,
    ra_error: Option<usize>,
    dec_error: Option<usize>,
    pm_ra_error: Option<usize>,
    pm_dec_error: Option<usize>,
    ra_dec_correlation: Option<usize>,
    parallax: Option<usize>,
    parallax_error: Option<usize>,
    ruwe: Option<usize>,
    duplicated: Option<usize>,
    solved: Option<usize>,
    g_mag: usize,
}

impl ColumnIndices {
    fn resolve(columns: &[String]) -> Result<Self, CatalogError> {
        let find = |aliases: &[&str]| {
            columns.iter().position(|column| {
                aliases
                    .iter()
                    .any(|alias| column.eq_ignore_ascii_case(alias))
            })
        };
        let required = |name: &'static str, aliases: &[&str]| {
            find(aliases).ok_or(CatalogError::MissingColumn(name))
        };
        Ok(Self {
            source: required("Source", &["Source", "source_id"])?,
            ra: required("RA_ICRS", &["RA_ICRS", "ra"])?,
            dec: required("DE_ICRS", &["DE_ICRS", "dec"])?,
            pm_ra: find(&["pmRA", "pmra"]),
            pm_dec: find(&["pmDE", "pmdec"]),
            ra_error: find(&["e_RA_ICRS", "ra_error"]),
            dec_error: find(&["e_DE_ICRS", "dec_error"]),
            pm_ra_error: find(&["e_pmRA", "pmra_error"]),
            pm_dec_error: find(&["e_pmDE", "pmdec_error"]),
            ra_dec_correlation: find(&["RADEcor", "ra_dec_correlation", "ra_dec_corr"]),
            parallax: find(&["Plx", "parallax"]),
            parallax_error: find(&["e_Plx", "parallax_error"]),
            ruwe: find(&["RUWE", "ruwe"]),
            duplicated: find(&["Dup", "duplicated_source"]),
            solved: find(&["Solved", "astrometric_params_solved"]),
            g_mag: required("Gmag", &["Gmag", "phot_g_mean_mag"])?,
        })
    }

    fn parse(
        &self,
        row: &[Value],
        row_index: usize,
        epoch_year: f64,
    ) -> Result<GaiaSource, CatalogError> {
        let value = |column: Option<usize>| {
            column
                .and_then(|column| row.get(column))
                .unwrap_or(&Value::Null)
        };
        let invalid = |reason: String| CatalogError::InvalidRow {
            row: row_index + 1,
            reason,
        };
        let source_id = match value(Some(self.source)) {
            Value::Number(number) => number.to_string(),
            Value::String(text) if !text.trim().is_empty() => text.trim().to_string(),
            _ => return Err(invalid("Source is not an integer or string".to_string())),
        };
        let catalog_ra = required_f64(value(Some(self.ra)))
            .ok_or_else(|| invalid("RA is not a number".to_string()))?
            .rem_euclid(360.0);
        let catalog_dec = required_f64(value(Some(self.dec)))
            .ok_or_else(|| invalid("Dec is not a number".to_string()))?;
        if !(-90.0..=90.0).contains(&catalog_dec) {
            return Err(invalid("Dec is outside [-90, 90] degrees".to_string()));
        }
        let pm_ra = optional_f64(value(self.pm_ra));
        let pm_dec = optional_f64(value(self.pm_dec));
        let ra_error = optional_f64(value(self.ra_error));
        let dec_error = optional_f64(value(self.dec_error));
        let pm_ra_error = optional_f64(value(self.pm_ra_error));
        let pm_dec_error = optional_f64(value(self.pm_dec_error));
        let (ra_deg, dec_deg) =
            propagate_position(catalog_ra, catalog_dec, pm_ra, pm_dec, epoch_year);
        let years = epoch_year - GAIA_REFERENCE_EPOCH;
        let propagated_ra_error_mas =
            ra_error.map(|error| error.hypot(pm_ra_error.unwrap_or(0.0) * years.abs()));
        let propagated_dec_error_mas =
            dec_error.map(|error| error.hypot(pm_dec_error.unwrap_or(0.0) * years.abs()));
        Ok(GaiaSource {
            source_id,
            ra_deg,
            dec_deg,
            catalog_ra_deg: catalog_ra,
            catalog_dec_deg: catalog_dec,
            pm_ra_mas_per_year: pm_ra,
            pm_dec_mas_per_year: pm_dec,
            ra_error_mas: ra_error,
            dec_error_mas: dec_error,
            pm_ra_error_mas_per_year: pm_ra_error,
            pm_dec_error_mas_per_year: pm_dec_error,
            ra_dec_correlation: optional_f64(value(self.ra_dec_correlation)),
            parallax_mas: optional_f64(value(self.parallax)),
            parallax_error_mas: optional_f64(value(self.parallax_error)),
            ruwe: optional_f64(value(self.ruwe)),
            duplicated_source: optional_bool(value(self.duplicated)).unwrap_or(false),
            astrometric_params_solved: optional_i64(value(self.solved)),
            propagated_ra_error_mas,
            propagated_dec_error_mas,
            g_mag: optional_f64(value(Some(self.g_mag))).map(|value| value as f32),
            epoch_year,
        })
    }
}

fn required_f64(value: &Value) -> Option<f64> {
    optional_f64(value)
}

fn optional_f64(value: &Value) -> Option<f64> {
    match value {
        Value::Number(number) => number.as_f64().filter(|value| value.is_finite()),
        Value::String(text) => text
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|value| value.is_finite()),
        _ => None,
    }
}

fn optional_bool(value: &Value) -> Option<bool> {
    match value {
        Value::Bool(value) => Some(*value),
        Value::Number(value) => value.as_i64().map(|value| value != 0),
        Value::String(value) => match value.trim().to_ascii_lowercase().as_str() {
            "true" | "t" | "1" | "yes" => Some(true),
            "false" | "f" | "0" | "no" => Some(false),
            _ => None,
        },
        _ => None,
    }
}

fn optional_i64(value: &Value) -> Option<i64> {
    match value {
        Value::Number(number) => number.as_i64(),
        Value::String(text) => text.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn propagate_position(
    ra_deg: f64,
    dec_deg: f64,
    pm_ra: Option<f64>,
    pm_dec: Option<f64>,
    epoch_year: f64,
) -> (f64, f64) {
    let years = epoch_year - GAIA_REFERENCE_EPOCH;
    let ra = ra_deg.to_radians();
    let dec = dec_deg.to_radians();
    let direction = [dec.cos() * ra.cos(), dec.cos() * ra.sin(), dec.sin()];
    let p = [-ra.sin(), ra.cos(), 0.0];
    let q = [-dec.sin() * ra.cos(), -dec.sin() * ra.sin(), dec.cos()];
    let mas_to_rad = std::f64::consts::PI / (180.0 * 3_600_000.0);
    let delta_ra = pm_ra.unwrap_or(0.0) * years * mas_to_rad;
    let delta_dec = pm_dec.unwrap_or(0.0) * years * mas_to_rad;
    let mut propagated = [
        direction[0] + p[0] * delta_ra + q[0] * delta_dec,
        direction[1] + p[1] * delta_ra + q[1] * delta_dec,
        direction[2] + p[2] * delta_ra + q[2] * delta_dec,
    ];
    let norm = (propagated[0].powi(2) + propagated[1].powi(2) + propagated[2].powi(2)).sqrt();
    propagated
        .iter_mut()
        .for_each(|component| *component /= norm);
    let propagated_ra = propagated[1]
        .atan2(propagated[0])
        .to_degrees()
        .rem_euclid(360.0);
    let propagated_dec = propagated[2].asin().to_degrees();
    (propagated_ra, propagated_dec)
}

fn response_preview(body: &str, max_chars: usize) -> String {
    let mut preview: String = body.chars().take(max_chars).collect();
    if body.chars().count() > max_chars {
        preview.push_str("\n... [truncated]");
    }
    preview
}

#[cfg(debug_assertions)]
fn debug_vizier_response(url: &str, status: u16, adql: &str, body: &str) {
    log::debug!(
        "[sky-eye][VizieR TAP] response\nURL: {url}\nHTTP: {status}\nQuery: {adql}\nBytes: {}\n--- body (first 16 KiB) ---\n{}\n--- end body ---",
        body.len(),
        response_preview(body, 16 * 1024)
    );
}

#[cfg(not(debug_assertions))]
fn debug_vizier_response(_url: &str, _status: u16, _adql: &str, _body: &str) {}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{
      "metadata": [
        {"name":"Source","datatype":"LONG"},
        {"name":"RA_ICRS","datatype":"DOUBLE","unit":"deg"},
        {"name":"DE_ICRS","datatype":"DOUBLE","unit":"deg"},
        {"name":"pmRA","datatype":"DOUBLE","unit":"mas/yr"},
        {"name":"pmDE","datatype":"DOUBLE","unit":"mas/yr"},
        {"name":"Gmag","datatype":"DOUBLE","unit":"mag"}
      ],
      "data": [
        [2427494801073181184,3.021862006,-11.45276601287,-0.825,-28.487,18.322544],
        [987654321,11.0,21.0,null,null,15.1]
      ]
    }"#;

    #[test]
    fn parses_tap_json_without_losing_source_id_precision() {
        let sources = parse_gaia_json(SAMPLE, 2026.0).unwrap();
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[0].source_id, "2427494801073181184");
        assert_ne!(sources[0].ra_deg, sources[0].catalog_ra_deg);
        assert!((sources[1].ra_deg - sources[1].catalog_ra_deg).abs() < 1.0e-12);
    }

    #[test]
    fn builds_bounded_adql_cone_query() {
        let query = GaiaQuery {
            ra_deg: 3.05999,
            dec_deg: -11.370018,
            radius_deg: 0.5,
            observation_jd: None,
            max_rows: Some(10_000),
        };
        let adql = build_gaia_adql(&query, 10_000);
        assert!(adql.contains("TOP 10000"));
        assert!(adql.contains("FROM \"large_tables\".\"I/355/gaiadr3\""));
        assert!(adql.contains("CIRCLE('ICRS', 3.0599900000, -11.3700180000, 0.5000000000)"));
    }

    #[test]
    fn builds_esa_adql_with_valid_correlation_column() {
        let query = GaiaQuery {
            ra_deg: 3.04981438,
            dec_deg: -10.74457239,
            radius_deg: 0.14106532,
            observation_jd: None,
            max_rows: Some(10_000),
        };
        let adql = build_esa_adql(&query, 10_000);
        assert!(adql.contains("ra_dec_corr"));
        assert!(!adql.contains("ra_dec_correlation"));
    }

    #[test]
    fn parses_vizier_asu_tsv_with_aliases() {
        let body = "#Table I_355_gaiadr3:\n\
Source\tRA_ICRS\tDE_ICRS\tGmag\n\
---\tdeg\tdeg\tmag\n\
123\t10.0\t-20.0\t15.0\n";
        let sources = parse_asu_tsv(body, 2016.0).unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].source_id, "123");
        assert_eq!(sources[0].g_mag, Some(15.0));
    }

    #[test]
    fn rejects_unsafe_cone_sizes() {
        let query = GaiaQuery {
            ra_deg: 1.0,
            dec_deg: 2.0,
            radius_deg: 5.0,
            observation_jd: None,
            max_rows: None,
        };
        assert!(matches!(
            query.validate(),
            Err(CatalogError::InvalidQuery(_))
        ));
    }
}
