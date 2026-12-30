use super::local_gaia::{import_catalog_named, GaiaLocalCatalog};
use super::vizier::{build_esa_adql, GaiaQuery};
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::{header::LOCATION, redirect::Policy, Client, Url};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

const ESA_TAP_BASE: &str = "https://gea.esac.esa.int/tap-server/tap";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const JOB_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
const INITIAL_POLL: Duration = Duration::from_secs(1);
const MAX_POLL: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Serialize)]
pub struct GaiaDownloadProgress {
    pub stage: &'static str,
    pub message: String,
    pub downloaded_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
}

pub async fn download_esa_catalog<F>(
    data_dir: &Path,
    query: &GaiaQuery,
    cancellation: &CancellationToken,
    progress: F,
) -> Result<GaiaLocalCatalog, String>
where
    F: Fn(GaiaDownloadProgress),
{
    download_esa_catalog_from(ESA_TAP_BASE, data_dir, query, cancellation, progress).await
}

async fn download_esa_catalog_from<F>(
    base_url: &str,
    data_dir: &Path,
    query: &GaiaQuery,
    cancellation: &CancellationToken,
    progress: F,
) -> Result<GaiaLocalCatalog, String>
where
    F: Fn(GaiaDownloadProgress),
{
    query.validate().map_err(|error| error.to_string())?;
    let max_rows = query.max_rows.unwrap_or(20_000);
    let adql = build_esa_adql(query, max_rows);
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .redirect(Policy::none())
        .user_agent(format!("SkyEye/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| format!("无法创建 ESA TAP 客户端：{error}"))?;
    let base = Url::parse(base_url).map_err(|error| format!("无效的 ESA TAP 地址：{error}"))?;
    let submit_url = format!("{}/async", base_url.trim_end_matches('/'));

    emit(
        &progress,
        "submitting",
        "正在向 ESA TAP 提交 Gaia 查询…",
        None,
        None,
    );
    let request = client
        .post(&submit_url)
        .form(&[
            ("REQUEST", "doQuery"),
            ("LANG", "ADQL"),
            ("FORMAT", "csv"),
            ("PHASE", "run"),
            ("JOBNAME", "SkyEye Gaia DR3 download"),
            (
                "JOBDESCRIPTION",
                "Gaia DR3 reference catalogue for offline reduction",
            ),
            ("QUERY", adql.as_str()),
        ])
        .send();
    let response = tokio::select! {
        _ = cancellation.cancelled() => return Err("下载已取消".to_string()),
        response = tokio::time::timeout(REQUEST_TIMEOUT, request) => {
            response
                .map_err(|_| "提交 ESA TAP 任务超时".to_string())?
                .map_err(|error| format!("提交 ESA TAP 任务失败：{error}"))?
        }
    };
    let status = response.status();
    if !status.is_redirection() {
        let preview = response.text().await.unwrap_or_default();
        return Err(format!(
            "ESA TAP 未创建任务（HTTP {}）：{}",
            status.as_u16(),
            preview_preview(&preview)
        ));
    }
    let location = response
        .headers()
        .get(LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "ESA TAP 响应缺少任务地址".to_string())?;
    let job_url = base
        .join(location)
        .map_err(|error| format!("ESA TAP 返回了无效的任务地址：{error}"))?;
    let async_job_prefix = format!("{}/async/", base.path().trim_end_matches('/'));
    if job_url.scheme() != base.scheme()
        || job_url.host_str() != base.host_str()
        || !job_url.path().starts_with(&async_job_prefix)
        || job_url.path().ends_with("/async/")
    {
        return Err(format!("ESA TAP 返回了意外的任务地址：{job_url}"));
    }

    let outcome = run_job(&client, &job_url, data_dir, query, cancellation, &progress).await;
    cleanup_job(&client, &job_url).await;
    outcome
}

async fn run_job<F>(
    client: &Client,
    job_url: &Url,
    data_dir: &Path,
    query: &GaiaQuery,
    cancellation: &CancellationToken,
    progress: &F,
) -> Result<GaiaLocalCatalog, String>
where
    F: Fn(GaiaDownloadProgress),
{
    let deadline = Instant::now() + JOB_TIMEOUT;
    let mut poll_delay = INITIAL_POLL;
    let mut last_phase = String::new();
    loop {
        if cancellation.is_cancelled() {
            return Err("下载已取消".to_string());
        }
        if Instant::now() >= deadline {
            return Err("ESA TAP 任务等待超过 10 分钟，请缩小下载区域后重试".to_string());
        }
        let request = client.get(job_url.clone()).timeout(REQUEST_TIMEOUT).send();
        let response = tokio::select! {
            _ = cancellation.cancelled() => return Err("下载已取消".to_string()),
            response = request => response.map_err(|error| format!("读取 ESA TAP 任务状态失败：{error}"))?,
        };
        let status = response.status();
        let body = tokio::select! {
            _ = cancellation.cancelled() => return Err("下载已取消".to_string()),
            body = response.text() => body.map_err(|error| format!("读取 ESA TAP 任务状态失败：{error}"))?,
        };
        if !status.is_success() {
            return Err(format!(
                "ESA TAP 任务状态请求失败（HTTP {}）：{}",
                status.as_u16(),
                preview_preview(&body)
            ));
        }
        let (phase, message) = parse_job_status(&body)?;
        let phase = phase.to_ascii_uppercase();
        if phase != last_phase {
            let (stage, text) = match phase.as_str() {
                "PENDING" | "QUEUED" | "HELD" => ("queued", "计算任务正在排队…"),
                "EXECUTING" | "RUNNING" => ("running", "ESA 正在查询 Gaia DR3…"),
                _ => ("running", "ESA 正在处理 Gaia 查询…"),
            };
            emit(progress, stage, text, None, None);
            last_phase = phase.clone();
        }
        match phase.as_str() {
            "COMPLETED" => break,
            "ERROR" | "FAILED" => {
                return Err(format!(
                    "ESA TAP 查询失败：{}",
                    message.unwrap_or_else(|| "服务未返回错误详情".to_string())
                ));
            }
            "ABORTED" | "CANCELLED" => return Err("ESA TAP 任务已被服务端中止".to_string()),
            _ => {}
        }
        tokio::select! {
            _ = cancellation.cancelled() => return Err("下载已取消".to_string()),
            _ = tokio::time::sleep(poll_delay) => {}
        }
        poll_delay = (poll_delay * 2).min(MAX_POLL);
    }

    emit(
        progress,
        "downloading",
        "ESA TAP 查询完成，正在下载 CSV…",
        Some(0),
        None,
    );
    let result_url = format!(
        "{}/results/result?FORMAT=csv",
        job_url.as_str().trim_end_matches('/')
    );
    let request = client.get(result_url).send();
    let mut response = tokio::select! {
        _ = cancellation.cancelled() => return Err("下载已取消".to_string()),
        response = tokio::time::timeout(REQUEST_TIMEOUT, request) => {
            response
                .map_err(|_| "下载 ESA 查询结果超时".to_string())?
                .map_err(|error| format!("下载 ESA 查询结果失败：{error}"))?
        }
    };
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(format!(
            "下载 ESA 查询结果失败（HTTP {}）：{}",
            status.as_u16(),
            preview_preview(&body)
        ));
    }
    let total_bytes = response.content_length();
    let download_dir = data_dir.join("gaia-downloads");
    tokio::fs::create_dir_all(&download_dir)
        .await
        .map_err(|error| format!("无法创建 Gaia 下载目录：{error}"))?;
    let temporary_path = download_dir.join(format!("{}.csv", uuid::Uuid::new_v4()));
    let write_result = write_response(
        &mut response,
        &temporary_path,
        total_bytes,
        cancellation,
        progress,
    )
    .await;
    if let Err(error) = write_result {
        let _ = tokio::fs::remove_file(&temporary_path).await;
        return Err(error);
    }
    if cancellation.is_cancelled() {
        let _ = tokio::fs::remove_file(&temporary_path).await;
        return Err("下载已取消".to_string());
    }

    emit(
        progress,
        "importing",
        "下载完成，正在校验并保存到本地星表…",
        None,
        None,
    );
    let import_path = temporary_path.clone();
    let import_root = PathBuf::from(data_dir);
    let display_name = format!(
        "ESA Gaia DR3 · RA {:.3}° Dec {:+.3}° · r {:.2}°",
        query.ra_deg, query.dec_deg, query.radius_deg
    );
    let imported = tokio::task::spawn_blocking(move || {
        import_catalog_named(&import_root, &import_path, Some(&display_name))
    })
    .await;
    let _ = tokio::fs::remove_file(&temporary_path).await;
    imported.map_err(|error| format!("离线星表导入任务失败：{error}"))?
}

async fn write_response<F>(
    response: &mut reqwest::Response,
    path: &Path,
    total_bytes: Option<u64>,
    cancellation: &CancellationToken,
    progress: &F,
) -> Result<(), String>
where
    F: Fn(GaiaDownloadProgress),
{
    let mut file = tokio::fs::File::create(path)
        .await
        .map_err(|error| format!("无法创建临时星表文件：{error}"))?;
    let mut downloaded = 0_u64;
    loop {
        let chunk = tokio::select! {
            _ = cancellation.cancelled() => return Err("下载已取消".to_string()),
            chunk = response.chunk() => chunk.map_err(|error| format!("下载 Gaia CSV 中断：{error}"))?,
        };
        let Some(chunk) = chunk else {
            break;
        };
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_DOWNLOAD_BYTES {
            return Err("下载的 Gaia 数据超过 512 MB；请缩小天区或行数".to_string());
        }
        file.write_all(&chunk)
            .await
            .map_err(|error| format!("写入临时星表文件失败：{error}"))?;
        emit(
            progress,
            "downloading",
            "正在下载 Gaia CSV…",
            Some(downloaded),
            total_bytes,
        );
    }
    file.flush()
        .await
        .map_err(|error| format!("保存临时星表文件失败：{error}"))
}

fn emit<F>(
    progress: &F,
    stage: &'static str,
    message: &str,
    downloaded_bytes: Option<u64>,
    total_bytes: Option<u64>,
) where
    F: Fn(GaiaDownloadProgress),
{
    progress(GaiaDownloadProgress {
        stage,
        message: message.to_string(),
        downloaded_bytes,
        total_bytes,
    });
}

fn parse_job_status(xml: &str) -> Result<(String, Option<String>), String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut phase = None;
    let mut message = None;
    let mut capture: Option<Vec<u8>> = None;
    let mut text = String::new();
    loop {
        match reader
            .read_event()
            .map_err(|error| format!("无法解析 ESA TAP 任务状态：{error}"))?
        {
            Event::Eof => break,
            Event::Start(event) => {
                let name = event.local_name().as_ref().to_vec();
                if matches!(name.as_slice(), b"phase" | b"message") {
                    capture = Some(name);
                    text.clear();
                }
            }
            Event::Text(event) if capture.is_some() => {
                text.push_str(
                    &event
                        .decode()
                        .map_err(|error| format!("无法解析 ESA TAP 状态文本：{error}"))?,
                );
            }
            Event::CData(event) if capture.is_some() => {
                text.push_str(&String::from_utf8_lossy(event.as_ref()));
            }
            Event::End(event) if capture.is_some() => {
                let name = event.local_name().as_ref().to_vec();
                if capture.as_deref() == Some(name.as_slice()) {
                    let value = text.trim().to_string();
                    if name == b"phase" {
                        phase = Some(value);
                    } else if name == b"message" && message.is_none() && !value.is_empty() {
                        message = Some(value);
                    }
                    capture = None;
                    text.clear();
                }
            }
            _ => {}
        }
    }
    let phase = phase.ok_or_else(|| "ESA TAP 任务状态缺少 phase".to_string())?;
    Ok((phase, message))
}

async fn cleanup_job(client: &Client, job_url: &Url) {
    let _ = tokio::time::timeout(
        Duration::from_secs(5),
        client.delete(job_url.clone()).send(),
    )
    .await;
}

fn preview_preview(body: &str) -> String {
    let mut text: String = body.trim().chars().take(300).collect();
    if body.chars().count() > 300 {
        text.push('…');
    }
    if text.is_empty() {
        "响应为空".to_string()
    } else {
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        sync::{Arc, Mutex},
        thread,
    };

    #[test]
    fn parses_uws_job_status_and_error_message() {
        let xml = r#"<?xml version="1.0"?>
<uws:job>
  <uws:phase>ERROR</uws:phase>
  <uws:errorSummary><uws:message>bad query</uws:message></uws:errorSummary>
</uws:job>"#;
        let (phase, message) = parse_job_status(xml).unwrap();
        assert_eq!(phase, "ERROR");
        assert_eq!(message.as_deref(), Some("bad query"));
    }

    #[test]
    fn rejects_unexpected_job_urls() {
        let base = Url::parse("https://gea.esac.esa.int/tap-server/tap").unwrap();
        let good = base
            .join("https://gea.esac.esa.int/tap-server/tap/async/job-1")
            .unwrap();
        assert_eq!(good.host_str(), base.host_str());
        assert!(good.path().starts_with("/tap-server/tap/async/"));
        let bad = base
            .join("https://example.org/tap-server/tap/async/job-1")
            .unwrap();
        assert_ne!(bad.host_str(), base.host_str());
    }

    #[tokio::test]
    async fn downloads_and_imports_an_esa_job() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            for _ in 0..4 {
                let (stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut request_line = String::new();
                reader.read_line(&mut request_line).unwrap();
                let method = request_line.split_whitespace().next().unwrap_or("");
                let target = request_line.split_whitespace().nth(1).unwrap_or("");
                let mut content_length = 0_usize;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        content_length = value.trim().parse().unwrap_or(0);
                    }
                }
                if content_length > 0 {
                    let mut body = vec![0_u8; content_length];
                    reader.read_exact(&mut body).unwrap();
                }
                let (status, content_type, body) = if method == "POST" && target == "/tap/async" {
                    (
                        "303 See Other",
                        "text/plain",
                        format!(
                            "Location: http://{address}/tap/async/job-1\r\nContent-Length: 0\r\n\r\n"
                        ),
                    )
                } else if method == "GET" && target == "/tap/async/job-1" {
                    let body = "<uws:job><uws:phase>COMPLETED</uws:phase></uws:job>";
                    (
                        "200 OK",
                        "application/xml",
                        format!("Content-Length: {}\r\n\r\n{body}", body.len()),
                    )
                } else if target.starts_with("/tap/async/job-1/results/result") {
                    let body = "source_id,ra,dec,phot_g_mean_mag\n42,10.0,-20.0,15.0\n";
                    (
                        "200 OK",
                        "text/csv",
                        format!("Content-Length: {}\r\n\r\n{body}", body.len()),
                    )
                } else if method == "DELETE" {
                    (
                        "200 OK",
                        "text/plain",
                        "Content-Length: 0\r\n\r\n".to_string(),
                    )
                } else {
                    (
                        "404 Not Found",
                        "text/plain",
                        "Content-Length: 0\r\n\r\n".to_string(),
                    )
                };
                let mut stream = stream;
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nConnection: close\r\n{body}"
                )
                .unwrap();
                stream.flush().unwrap();
            }
        });

        let root = std::env::temp_dir().join(format!("skyeye-download-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let progress = Arc::new(Mutex::new(Vec::new()));
        let stages = progress.clone();
        let catalog = download_esa_catalog_from(
            &format!("http://{address}/tap"),
            &root,
            &GaiaQuery {
                ra_deg: 10.0,
                dec_deg: -20.0,
                radius_deg: 0.1,
                observation_jd: None,
                max_rows: Some(100),
            },
            &CancellationToken::new(),
            move |event| stages.lock().unwrap().push(event.stage),
        )
        .await
        .unwrap();
        assert_eq!(catalog.source_count, 1);
        assert!(progress.lock().unwrap().contains(&"downloading"));
        assert!(progress.lock().unwrap().contains(&"importing"));
        server.join().unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
}
