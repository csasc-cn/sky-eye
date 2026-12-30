use super::vizier::{
    parse_gaia_rows, CatalogError, GaiaQuery, GaiaQueryResult, GaiaQuerySummary, GaiaSource,
};
use flate2::read::GzDecoder;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const CATALOG_DIR: &str = "gaia";
const MAX_IMPORT_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GaiaLocalCatalog {
    pub id: String,
    pub name: String,
    pub imported_unix: u64,
    pub source_count: usize,
    pub skipped_count: usize,
    pub sha256: String,
    pub ra_min_deg: f64,
    pub ra_max_deg: f64,
    pub dec_min_deg: f64,
    pub dec_max_deg: f64,
}

fn catalog_root(data_dir: &Path) -> PathBuf {
    data_dir.join(CATALOG_DIR)
}

pub fn import_catalog(data_dir: &Path, source_path: &Path) -> Result<GaiaLocalCatalog, String> {
    import_catalog_named(data_dir, source_path, None)
}

pub fn import_catalog_named(
    data_dir: &Path,
    source_path: &Path,
    name: Option<&str>,
) -> Result<GaiaLocalCatalog, String> {
    let metadata = fs::metadata(source_path)
        .map_err(|error| format!("无法读取离线文件 {}：{error}", source_path.display()))?;
    if !metadata.is_file() {
        return Err("离线导入路径不是文件".to_string());
    }
    if metadata.len() > MAX_IMPORT_BYTES {
        return Err("离线文件超过 512 MB；请只下载目标天区的 Gaia 数据".to_string());
    }
    let bytes = fs::read(source_path)
        .map_err(|error| format!("无法读取离线文件 {}：{error}", source_path.display()))?;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let text = decode_text(&bytes)?;
    let (columns, rows) = parse_file(&text)?;
    let (sources, skipped_count) = parse_gaia_rows(&columns, &rows, 2016.0, true)
        .map_err(|error| format!("文件不是可用的 Gaia DR3 星表：{error}"))?;
    if sources.is_empty() {
        return Err("文件中没有有效的 Gaia 源。需要 source_id、ra、dec 和 phot_g_mean_mag（或 Source、RA_ICRS、DE_ICRS、Gmag）列".to_string());
    }

    let id = uuid::Uuid::new_v4().to_string();
    let directory = catalog_root(data_dir).join(&id);
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建离线星表目录：{error}"))?;
    let manifest = GaiaLocalCatalog {
        id: id.clone(),
        name: name.map(str::to_string).unwrap_or_else(|| {
            source_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Gaia offline catalog")
                .to_string()
        }),
        imported_unix: now_unix(),
        source_count: sources.len(),
        skipped_count,
        sha256,
        ra_min_deg: sources
            .iter()
            .map(|source| source.catalog_ra_deg)
            .fold(f64::INFINITY, f64::min),
        ra_max_deg: sources
            .iter()
            .map(|source| source.catalog_ra_deg)
            .fold(f64::NEG_INFINITY, f64::max),
        dec_min_deg: sources
            .iter()
            .map(|source| source.catalog_dec_deg)
            .fold(f64::INFINITY, f64::min),
        dec_max_deg: sources
            .iter()
            .map(|source| source.catalog_dec_deg)
            .fold(f64::NEG_INFINITY, f64::max),
    };
    let write_result = (|| -> Result<(), String> {
        fs::write(
            directory.join("manifest.json"),
            serde_json::to_vec_pretty(&manifest).map_err(|error| error.to_string())?,
        )
        .map_err(|error| format!("无法保存离线星表清单：{error}"))?;
        fs::write(
            directory.join("sources.json"),
            serde_json::to_vec(&sources).map_err(|error| error.to_string())?,
        )
        .map_err(|error| format!("无法保存离线星表数据：{error}"))?;
        Ok(())
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_dir_all(&directory);
        return Err(error);
    }
    Ok(manifest)
}

pub fn list_catalogs(data_dir: &Path) -> Result<Vec<GaiaLocalCatalog>, String> {
    let root = catalog_root(data_dir);
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut catalogs = Vec::new();
    for entry in fs::read_dir(&root).map_err(|error| format!("无法读取离线星表目录：{error}"))?
    {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_dir()
        {
            continue;
        }
        let manifest_path = entry.path().join("manifest.json");
        let Ok(bytes) = fs::read(&manifest_path) else {
            continue;
        };
        if let Ok(manifest) = serde_json::from_slice::<GaiaLocalCatalog>(&bytes) {
            catalogs.push(manifest);
        }
    }
    catalogs.sort_by_key(|catalog| std::cmp::Reverse(catalog.imported_unix));
    Ok(catalogs)
}

pub fn remove_catalog(data_dir: &Path, id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("无效的离线星表标识".to_string());
    }
    let directory = catalog_root(data_dir).join(id);
    if !directory.exists() {
        return Ok(());
    }
    fs::remove_dir_all(directory).map_err(|error| format!("无法删除离线星表：{error}"))
}

pub fn query_local(
    data_dir: &Path,
    query: &GaiaQuery,
    epoch_year: f64,
) -> Result<GaiaQueryResult, CatalogError> {
    let catalogs = list_catalogs(data_dir).map_err(CatalogError::Offline)?;
    if catalogs.is_empty() {
        return Err(CatalogError::Offline(
            "当前为离线模式，但还没有本地 Gaia 数据。请在“设置 → 数据与更新 → Gaia 参考星表”中从 ESA 下载并导入。".to_string(),
        ));
    }

    let mut matched: Vec<(String, GaiaSource)> = Vec::new();
    let mut used_ids = Vec::new();
    for catalog in &catalogs {
        let path = catalog_root(data_dir)
            .join(&catalog.id)
            .join("sources.json");
        let bytes = fs::read(&path).map_err(|error| {
            CatalogError::Offline(format!("无法读取离线星表 {}：{error}", catalog.name))
        })?;
        let sources: Vec<GaiaSource> = serde_json::from_slice(&bytes).map_err(|error| {
            CatalogError::Offline(format!("离线星表 {} 已损坏：{error}", catalog.name))
        })?;
        let mut used = false;
        for source in sources {
            if source.g_mag.is_none() {
                continue;
            }
            let source = source.propagated_to(epoch_year);
            if angular_distance_deg(query.ra_deg, query.dec_deg, source.ra_deg, source.dec_deg)
                <= query.radius_deg
            {
                matched.push((catalog.id.clone(), source));
                used = true;
            }
        }
        if used {
            used_ids.push(catalog.id.clone());
        }
    }

    matched.sort_by(|(_, left), (_, right)| {
        left.g_mag
            .unwrap_or(f32::INFINITY)
            .total_cmp(&right.g_mag.unwrap_or(f32::INFINITY))
            .then_with(|| left.source_id.cmp(&right.source_id))
    });
    let max_rows = query.max_rows.unwrap_or(5_000) as usize;
    let mut seen = HashSet::new();
    let mut sources = Vec::new();
    for (_, source) in matched {
        if seen.insert(source.source_id.clone()) {
            sources.push(source);
            if sources.len() == max_rows {
                break;
            }
        }
    }
    if sources.is_empty() {
        return Err(CatalogError::Offline(
            "本地 Gaia 数据没有覆盖当前天区。请在设置中下载包含该中心坐标和搜索半径的数据后重试。"
                .to_string(),
        ));
    }

    let encoded = serde_json::to_vec(&sources).unwrap_or_default();
    Ok(GaiaQueryResult {
        catalog: "I/355/gaiadr3 (local)",
        endpoint: format!("local:{}", used_ids.join(",")),
        query: GaiaQuerySummary {
            ra_deg: query.ra_deg,
            dec_deg: query.dec_deg,
            radius_deg: query.radius_deg,
            epoch_year,
            max_rows: max_rows as u32,
        },
        sources,
        cached: false,
        adql: "离线本地 Gaia 锥形查询".to_string(),
        response_sha256: hex::encode(Sha256::digest(encoded)),
        queried_unix: now_unix(),
    })
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn angular_distance_deg(ra1: f64, dec1: f64, ra2: f64, dec2: f64) -> f64 {
    let dec1 = dec1.to_radians();
    let dec2 = dec2.to_radians();
    let delta_ra = (ra1 - ra2).to_radians();
    (dec1.sin() * dec2.sin() + dec1.cos() * dec2.cos() * delta_ra.cos())
        .clamp(-1.0, 1.0)
        .acos()
        .to_degrees()
}

fn decode_text(bytes: &[u8]) -> Result<String, String> {
    let decoded = if bytes.starts_with(&[0x1f, 0x8b]) {
        let mut decoder = GzDecoder::new(bytes);
        let mut text = String::new();
        decoder
            .read_to_string(&mut text)
            .map_err(|error| format!("无法解压 gzip 离线文件：{error}"))?;
        text
    } else {
        String::from_utf8(bytes.to_vec()).map_err(|_| "离线文件不是 UTF-8 文本".to_string())?
    };
    Ok(decoded.trim_start_matches('\u{feff}').to_string())
}

fn parse_file(text: &str) -> Result<(Vec<String>, Vec<Vec<Value>>), String> {
    let trimmed = text.trim_start();
    if trimmed.starts_with('<') {
        parse_votable(trimmed)
    } else if trimmed.starts_with('{') || trimmed.starts_with('[') {
        parse_json_table(trimmed)
    } else {
        parse_delimited_table(trimmed)
    }
}

fn parse_json_table(text: &str) -> Result<(Vec<String>, Vec<Vec<Value>>), String> {
    let value: Value =
        serde_json::from_str(text).map_err(|error| format!("JSON 解析失败：{error}"))?;
    let metadata = value
        .get("metadata")
        .and_then(Value::as_array)
        .ok_or_else(|| "JSON 星表缺少 metadata".to_string())?;
    let columns = metadata
        .iter()
        .map(|column| {
            column
                .get("name")
                .and_then(Value::as_str)
                .map(str::to_string)
                .ok_or_else(|| "JSON 星表列缺少 name".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    let rows = value
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "JSON 星表缺少 data".to_string())?
        .iter()
        .map(|row| {
            row.as_array()
                .cloned()
                .ok_or_else(|| "JSON 星表 data 行不是数组".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok((columns, rows))
}

fn parse_delimited_table(text: &str) -> Result<(Vec<String>, Vec<Vec<Value>>), String> {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim_end)
        .filter(|line| {
            let trimmed = line.trim_start();
            !trimmed.is_empty() && !trimmed.starts_with('#')
        })
        .collect();
    let Some(header_index) = lines.iter().position(|line| !line.trim().is_empty()) else {
        return Err("文件中没有表头".to_string());
    };
    let header = lines[header_index];
    let delimiter = if header.matches('\t').count() >= header.matches(',').count() {
        '\t'
    } else {
        ','
    };
    let columns = parse_delimited_line(header, delimiter)
        .into_iter()
        .map(|column| column.trim().to_string())
        .collect::<Vec<_>>();
    if columns.len() < 2 {
        return Err("无法识别 CSV/TSV 列分隔符".to_string());
    }
    let mut data_start = header_index + 1;
    if delimiter == '\t'
        && lines
            .get(data_start + 1)
            .is_some_and(|line| line.trim_start().starts_with("---"))
    {
        data_start += 2;
    } else if lines
        .get(data_start)
        .is_some_and(|line| line.trim_start().starts_with("---"))
    {
        data_start += 1;
    }
    let rows = lines
        .iter()
        .skip(data_start)
        .map(|line| {
            parse_delimited_line(line, delimiter)
                .into_iter()
                .map(|value| Value::String(value.trim().to_string()))
                .collect()
        })
        .collect();
    Ok((columns, rows))
}

fn parse_delimited_line(line: &str, delimiter: char) -> Vec<String> {
    let mut fields = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut characters = line.chars().peekable();
    while let Some(character) = characters.next() {
        if character == '"' {
            if quoted && characters.peek() == Some(&'"') {
                field.push('"');
                characters.next();
            } else {
                quoted = !quoted;
            }
        } else if character == delimiter && !quoted {
            fields.push(std::mem::take(&mut field));
        } else {
            field.push(character);
        }
    }
    fields.push(field);
    fields
}

fn parse_votable(text: &str) -> Result<(Vec<String>, Vec<Vec<Value>>), String> {
    let mut reader = Reader::from_str(text);
    reader.config_mut().trim_text(true);
    let mut columns = Vec::new();
    let mut rows = Vec::new();
    let mut current_row: Option<Vec<Value>> = None;
    let mut current_cell: Option<String> = None;
    let mut in_table_data = false;

    loop {
        match reader
            .read_event()
            .map_err(|error| format!("VOTable 解析失败：{error}"))?
        {
            Event::Eof => break,
            Event::Start(event) => match event.local_name().as_ref() {
                b"FIELD" => {
                    if let Some(name) = event
                        .attributes()
                        .flatten()
                        .find(|attribute| attribute.key.local_name().as_ref() == b"name")
                        .and_then(|attribute| {
                            attribute
                                .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                                .ok()
                        })
                    {
                        columns.push(name.to_string());
                    }
                }
                b"TABLEDATA" => in_table_data = true,
                b"TR" if in_table_data => current_row = Some(Vec::new()),
                b"TD" if in_table_data => current_cell = Some(String::new()),
                _ => {}
            },
            Event::Empty(event) if event.local_name().as_ref() == b"FIELD" => {
                if let Some(name) = event
                    .attributes()
                    .flatten()
                    .find(|attribute| attribute.key.local_name().as_ref() == b"name")
                    .and_then(|attribute| {
                        attribute
                            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                            .ok()
                    })
                {
                    columns.push(name.to_string());
                }
            }
            Event::Text(event) if current_cell.is_some() => {
                let decoded = event
                    .decode()
                    .map_err(|error| format!("VOTable 文本解析失败：{error}"))?;
                if let Some(cell) = current_cell.as_mut() {
                    cell.push_str(&decoded);
                }
            }
            Event::End(event) => match event.local_name().as_ref() {
                b"TD" if in_table_data => {
                    if let (Some(row), Some(cell)) = (current_row.as_mut(), current_cell.take()) {
                        row.push(Value::String(cell));
                    }
                }
                b"TR" if in_table_data => {
                    if let Some(row) = current_row.take() {
                        rows.push(row);
                    }
                }
                b"TABLEDATA" => in_table_data = false,
                _ => {}
            },
            _ => {}
        }
    }
    if columns.is_empty() {
        return Err("VOTable 中没有 FIELD 列定义".to_string());
    }
    Ok((columns, rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gaia_archive_csv() {
        let text = "source_id,ra,dec,pmra,pmdec,phot_g_mean_mag\n123,10.0,-20.0,1.0,2.0,15.2\n";
        let (columns, rows) = parse_file(text).unwrap();
        assert_eq!(columns[0], "source_id");
        let (sources, skipped) = parse_gaia_rows(&columns, &rows, 2016.0, true).unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(skipped, 0);
        assert_eq!(sources[0].source_id, "123");
    }

    #[test]
    fn parses_vizier_tsv_with_units() {
        let text = "Source\tRA_ICRS\tDE_ICRS\tGmag\n---\tdeg\tdeg\tmag\n123\t10\t20\t15\n";
        let (columns, rows) = parse_file(text).unwrap();
        let (sources, _) = parse_gaia_rows(&columns, &rows, 2016.0, true).unwrap();
        assert_eq!(sources.len(), 1);
    }

    #[test]
    fn parses_votable_rows() {
        let text = r#"<VOTABLE><RESOURCE><TABLE>
          <FIELD name="source_id"/><FIELD name="ra"/><FIELD name="dec"/><FIELD name="phot_g_mean_mag"/>
          <DATA><TABLEDATA><TR><TD>123</TD><TD>10</TD><TD>20</TD><TD>15</TD></TR></TABLEDATA></DATA>
        </TABLE></RESOURCE></VOTABLE>"#;
        let (columns, rows) = parse_file(text).unwrap();
        assert_eq!(columns, vec!["source_id", "ra", "dec", "phot_g_mean_mag"]);
        let (sources, _) = parse_gaia_rows(&columns, &rows, 2016.0, true).unwrap();
        assert_eq!(sources.len(), 1);
    }

    #[test]
    fn imports_and_queries_a_local_catalog() {
        let root = std::env::temp_dir().join(format!("skyeye-gaia-{}", uuid::Uuid::new_v4()));
        let input = root.join("gaia.csv");
        fs::create_dir_all(&root).unwrap();
        fs::write(
            &input,
            "source_id,ra,dec,phot_g_mean_mag\n1,10.0,-20.0,15.0\n2,180.0,0.0,14.0\n",
        )
        .unwrap();
        let catalog = import_catalog(&root, &input).unwrap();
        assert_eq!(catalog.source_count, 2);
        let result = query_local(
            &root,
            &GaiaQuery {
                ra_deg: 10.0,
                dec_deg: -20.0,
                radius_deg: 0.1,
                observation_jd: None,
                max_rows: Some(10),
            },
            2016.0,
        )
        .unwrap();
        assert_eq!(result.sources.len(), 1);
        assert_eq!(result.sources[0].source_id, "1");
        remove_catalog(&root, &catalog.id).unwrap();
        fs::remove_dir_all(&root).unwrap();
    }
}
